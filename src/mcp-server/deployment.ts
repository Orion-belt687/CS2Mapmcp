import path from 'node:path';
import fs from 'node:fs/promises';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Config, project, projectMaps, workspace } from './config.js';
import { AppError, guid, id, mapInput, snapshot } from './schemas.js';
import { fileIdentity, loadBuild, makeDirectory, projectRoot, safeChild, saveRecord, stableBytes } from './build-storage.js';
import { digest, key } from './script-project-fs.js';
import { noLinks } from './patches.js';
import { runProcess } from './adapter.js';
import { prunePlaytestBuilds, withPlaytest, type PlaytestState } from './playtest-storage.js';

export const previewInput = mapInput.extend({ mapBuildId: guid, scriptBuildId: guid.optional(),
  extraBuilds: z.array(z.strictObject({ taskId: id, buildId: guid })).min(1).max(31).optional() });
export const deploymentInput = z.strictObject({ deploymentId: guid });
const root = path.join(workspace, '.local/p8/deployments');
const itemSchema = z.strictObject({
  taskId: z.string(), buildId: guid, artifact: z.string(), sha256: snapshot, bytes: z.int().nonnegative(),
  original: snapshot.nullable(), action: z.enum(['create', 'replace', 'reuse']),
  phase: z.enum(['pending', 'writing', 'installed', 'restored'])
});
const manifest = z.strictObject({
  version: z.literal(1), deploymentId: guid, projectId: z.string(), mapId: z.string(), gameAddonRoot: z.string(),
  state: z.enum(['preview', 'applying', 'installed', 'restoring', 'restored']),
  items: z.array(itemSchema).min(1).max(32)
});
type Record = z.infer<typeof manifest>;
type Item = z.infer<typeof itemSchema>;

function conflict(message: string): never { throw new AppError('DEPLOY_CONFLICT', message); }
async function requireEditorClosed() {
  if (process.platform !== 'win32') return;
  const response = await runProcess(['check-editor-closed']);
  if (!z.object({ editorClosed: z.literal(true) }).safeParse(response).success)
    throw new AppError('ADAPTER_INVALID_OUTPUT', '未能确认 CS2/Hammer 已关闭。');
}

async function writeGameTarget(target: string, write: () => Promise<void>) {
  await requireEditorClosed();
  try {
    await write();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw error;
    let editorRunning = false;
    try { await requireEditorClosed(); }
    catch (checkError) { editorRunning = checkError instanceof AppError && checkError.code === 'EDITOR_RUNNING'; }
    const hint = editorRunning ? '检测到 CS2/Hammer 正在运行，请关闭后使用同一个部署 ID 重试。'
      : code === 'EBUSY' ? '目标文件正被占用，请关闭使用它的程序后，使用同一个部署 ID 重试。'
      : '请检查目录写入权限，以及文件是否被 CS2/Hammer 或其他程序占用，再使用同一个部署 ID 重试。';
    throw new AppError('DEPLOY_TARGET_WRITE_FAILED', `无法更新游戏文件 ${target}（${code}）。${hint}`);
  }
}
async function hashOrAbsent(file: string) {
  try { return (await fileIdentity(file)).sha256; }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
}
async function installTarget(item: Item, target: string) {
  const current = await hashOrAbsent(target);
  const originalAllowed = item.phase !== 'installed' && current === item.original;
  const installedAllowed = item.phase !== 'pending' && current === item.sha256;
  if (!originalAllowed && !installedAllowed) conflict(`游戏目标已变化：${item.artifact}`);
  return current;
}
async function mapping(config: Config, projectId: string, mapId: string) {
  const p = project(config, projectId), target = p.deploymentTargets?.find(t => t.mapId === mapId);
  const map = (await projectMaps(p)).find(m => m.mapId === mapId);
  if (!target || !map) throw new AppError('DEPLOY_TARGET_MISSING', '地图或 game addon 部署映射未登记。');
  const relative = map.path.replaceAll('\\', '/');
  if (!/^maps\/(?:[\w-]+\/)*[\w-]+\.vmap$/i.test(relative)) throw new AppError('DEPLOY_PATH_INVALID', '地图需要登记 maps/ 下的 VMAP 资源路径。');
  const gameAddonRoot = await projectRoot(target.gameAddonRoot);
  if (!(await fs.stat(gameAddonRoot)).isDirectory()) throw new AppError('DEPLOY_PATH_INVALID', 'game addon 根目录无效。');
  const slots = [
    { taskId: target.mapTaskId, kind: 'valve_map', artifact: relative.replace(/\.vmap$/i, '.vpk') },
    ...(target.scriptTaskId && target.scriptArtifact ? [{ taskId: target.scriptTaskId, kind: 'valve_resource', artifact: target.scriptArtifact }] : []),
    ...(target.extraArtifacts ?? []).map(item => {
      const task = p.buildTasks.find(task => task.taskId === item.taskId);
      if (!task || !task.artifacts.includes(item.artifact) || task.mapId !== undefined && task.mapId !== mapId)
        throw new AppError('DEPLOY_TARGET_MISSING', '额外产物需要匹配的已登记构建任务与产物：' + item.artifact);
      return { ...item, kind: task.kind };
    }),
  ];
  const paths = slots.map(slot => slot.artifact.toLowerCase());
  if (slots.length > 32 || paths.some((value,n) => paths.some((other,m) => m !== n && (value === other || value.startsWith(other + '/')))))
    throw new AppError('DEPLOY_PATH_INVALID', '部署目标重复或存在父子路径冲突，或超过 32 项。');
  return { gameAddonRoot, slots, mapTaskId: target.mapTaskId, scriptTaskId: target.scriptTaskId };
}
async function buildArtifact(projectId: string, mapId: string, buildId: string, slot: {taskId: string; artifact: string; kind: string}) {
  const { directory, record } = await loadBuild(buildId);
  if (record.projectId !== projectId || record.taskId !== slot.taskId || record.task.kind !== slot.kind ||
      record.state !== 'succeeded' || record.validation.build !== 'passed' ||
      ((slot.kind === 'valve_map' || record.task.mapId !== undefined) && record.task.mapId !== mapId))
    throw new AppError('DEPLOY_BUILD_MISMATCH', `构建 ${buildId} 与 ${projectId}/${mapId}/${slot.taskId} 不符或尚未成功。`);
  const entry = record.artifacts.find(a => a.path === slot.artifact);
  if (!entry) throw new AppError('DEPLOY_ARTIFACT_MISSING', `构建缺少 ${slot.artifact}。`);
  const out = await safeChild(path.join(directory, 'work'), record.task.outputDirectory);
  const file = await safeChild(out, slot.artifact), actual = await fileIdentity(file);
  if (actual.sha256 !== entry.sha256 || actual.bytes !== entry.bytes) conflict(`构建产物已变化：${slot.artifact}`);
  return { file, ...actual };
}
function result(r: Record, errors: string[] = []) {
  const soundEventBanks = r.items.filter(i => /\.vsndevts_c$/i.test(i.artifact)).map(i => i.artifact.slice(0,-2));
  return { ...r, items: r.items.map(i => ({ ...i, target: path.join(r.gameAddonRoot, i.artifact) })),
    readyToLoad: r.state === 'installed' && !errors.length, errors,
    runtime: { status: 'not_verified', automaticReloadPerformed: false, soundEventBanks,
      manualSteps: soundEventBanks.length ? [
        `文件安装完成后，通过 Workshop Tools 打开本次部署的 addon（${path.basename(r.gameAddonRoot)}）及试玩地图。`,
        '确认声音库源码与引用的录音在该 addon 的 content 中；在 Asset Browser 搜索 soundEventBanks 列出的库，执行 Recompile / Full，再执行 Reload。',
        '重新打开 Sound Event Picker，确认预期事件可找到并试听，再 Run 进游戏验证播放和警告。',
        '新开工具或更新事件库后再次检查；手动刷新不保证跨进程保留。readyToLoad 仅表示文件安装就绪，未证明事件注册或声音播放。',
      ] : [] },
    recovery: errors.length ? { tool: 'deploy_restore', arguments: { deploymentId: r.deploymentId } } : null };
}
export async function previewDeploy(config: Config, input: z.infer<typeof previewInput>) {
  return withPlaytest(input.projectId, input.mapId, async state => {
    requireLatestBuild(state, input.mapBuildId);
    return previewDeployment(config, input);
  });
}

function requireLatestBuild(state: PlaytestState, buildId: string) {
  if (state.latest && (buildId !== state.latest || !state.staged))
    throw new AppError('PLAYTEST_BUILD_RETIRED', state.staged
      ? `旧试玩包已过期，请使用新构建 ${state.latest} 重新预览。`
      : '该试玩包已经安装或被替换，请重新构建后预览。');
}

async function previewDeployment(config: Config, input: z.infer<typeof previewInput>) {
  const { projectId, mapId } = input, { gameAddonRoot, slots, mapTaskId, scriptTaskId } = await mapping(config, projectId, mapId);
  if (Boolean(input.scriptBuildId) !== Boolean(scriptTaskId))
    throw new AppError('DEPLOY_BUILD_MISMATCH', scriptTaskId ? '该地图需要 scriptBuildId。' : '该地图未登记外置脚本，不接受 scriptBuildId。');
  const builds = new Map<string,string>([[mapTaskId, input.mapBuildId]]);
  if (scriptTaskId) {
    if (builds.has(scriptTaskId)) throw new AppError('DEPLOY_BUILD_MISMATCH', '地图与外置脚本需要不同的构建任务。');
    builds.set(scriptTaskId, input.scriptBuildId!);
  }
  const required = new Set(slots.map(slot => slot.taskId).filter(taskId => !builds.has(taskId)));
  for (const item of input.extraBuilds ?? []) {
    if (!required.has(item.taskId) || builds.has(item.taskId))
      throw new AppError('DEPLOY_BUILD_MISMATCH', '额外构建任务未登记、重复或覆盖地图/脚本构建：' + item.taskId);
    builds.set(item.taskId, item.buildId);
  }
  for (const taskId of required) if (!builds.has(taskId))
    throw new AppError('DEPLOY_BUILD_MISMATCH', '缺少额外任务的构建 ID：' + taskId);
  const deploymentId = randomUUID(), items: Item[] = [];
  for (const slot of slots) {
    const buildId = builds.get(slot.taskId)!;
    const { sha256, bytes } = await buildArtifact(projectId, mapId, buildId, slot);
    const original = await hashOrAbsent(await safeChild(gameAddonRoot, slot.artifact));
    items.push({ taskId: slot.taskId, buildId, artifact: slot.artifact, bytes, sha256, original,
      action: original === null ? 'create' : original === sha256 ? 'reuse' : 'replace', phase: 'pending' });
  }
  const r: Record = { version: 1, deploymentId, projectId, mapId, gameAddonRoot, state: 'preview', items };
  const dir = path.join(root, deploymentId); await makeDirectory(dir); await saveRecord(dir, r);
  return result(r);
}

// Prepare a complete sibling before publishing. A new file may never overwrite a racing creator.
async function publish(source: string, target: string, before: string | null, after: string, gameTarget = false) {
  await makeDirectory(path.dirname(target));
  const temp = await safeChild(path.dirname(target), `.mcp-deploy-${randomUUID()}.tmp`);
  await noLinks(source);
  await fs.copyFile(source, temp, fs.constants.COPYFILE_EXCL);
  try {
    if (await hashOrAbsent(temp) !== after || await hashOrAbsent(target) !== before) conflict(`发布前文件已变化：${target}`);
    const write = () => before === null ? fs.link(temp, target) : fs.rename(temp, target);
    if (gameTarget) await writeGameTarget(target, write);
    else await write();
  } finally { await fs.rm(temp, { force: true }); }
}
async function readRecord(dir: string, deploymentId: string) {
  const r = manifest.parse(JSON.parse((await stableBytes(await safeChild(dir, 'record.json'), 65536)).bytes.toString('utf8')));
  if (r.deploymentId !== deploymentId) conflict('部署记录 ID 不匹配。');
  return r;
}

async function prunePlaytestBackups(r: Record, state: PlaytestState) {
  const remaining: string[] = [];
  for (const deploymentId of state.retiredBackups) {
    try {
      const dir = await safeChild(root, deploymentId), retired = await readRecord(dir, deploymentId);
      if (retired.projectId !== r.projectId || retired.mapId !== r.mapId) continue;
      const original = retired.items[0].original;
      if (!original) continue;
      const file = await safeChild(dir, 'before-0.bin');
      if (await hashOrAbsent(file) === original) await fs.unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') remaining.push(deploymentId);
    }
  }
  state.retiredBackups = remaining;
}
async function acquireDeploymentLock(gameAddonRoot: string, deploymentId: string) {
  const identity = digest(key(gameAddonRoot)), file = await safeChild(root, identity + '.lock');
  // Serialize stale-owner recovery as well as writes. The kernel releases the endpoint on exit.
  const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\cs2-map-deploy-' + identity : '\0cs2-map-deploy-' + identity;
  const guard = createServer(socket => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    guard.once('error', (error: NodeJS.ErrnoException) => reject(error.code === 'EADDRINUSE'
      ? new AppError('DEPLOY_BUSY', '该 addon 正在部署或恢复。') : error));
    guard.listen(endpoint, resolve);
  });
  const close = () => new Promise<void>(resolve => guard.close(() => resolve()));
  try {
    // Old workers also honor this file. Publish the PID atomically so a crash cannot leave an empty lock.
    const pending = await safeChild(root, randomUUID() + '.pending-lock');
    await fs.writeFile(pending, JSON.stringify({ deploymentId, pid: process.pid, guard: identity }), { flag: 'wx' });
    try {
      try { await fs.link(pending, file); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const busy = new AppError('DEPLOY_BUSY', '请核对已有部署锁：' + file);
        let owner;
        try { owner = z.object({ pid: z.int().positive(), guard: z.string().optional() })
          .parse(JSON.parse((await stableBytes(file, 1024)).bytes.toString('utf8'))); } catch { throw busy; }
        if (owner.guard !== identity) {
          try { process.kill(owner.pid, 0); throw busy; }
          catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw busy; }
        }
        await fs.unlink(file);
        await fs.link(pending, file);
      }
    } finally { await fs.unlink(pending); }
    return async () => { try { await fs.unlink(file); } finally { await close(); } };
  } catch (error) { await close(); throw error; }
}
export async function changeDeploy(config: Config, mode: 'apply' | 'restore', { deploymentId }: z.infer<typeof deploymentInput>) {
  const dir = await safeChild(root, guid.parse(deploymentId)), initial = await readRecord(dir, deploymentId);
  const { gameAddonRoot, slots } = await mapping(config, initial.projectId, initial.mapId);
  const release = await acquireDeploymentLock(gameAddonRoot, deploymentId);
  try {
    return await withPlaytest(initial.projectId, initial.mapId, (playtest, savePlaytest) =>
      changeDeployment(mode, dir, deploymentId, gameAddonRoot, slots, playtest, savePlaytest));
  } finally { await release(); }
}

async function changeDeployment(mode: 'apply' | 'restore', dir: string, deploymentId: string, gameAddonRoot: string,
  slots: Awaited<ReturnType<typeof mapping>>['slots'], playtest: PlaytestState, savePlaytest: () => Promise<void>) {
    const r = await readRecord(dir, deploymentId);
    if (key(r.gameAddonRoot) !== key(gameAddonRoot) || r.items.length !== slots.length || r.items.some((i,n) => i.taskId !== slots[n].taskId || i.artifact !== slots[n].artifact ||
        i.action !== (i.original === null ? 'create' : i.original === i.sha256 ? 'reuse' : 'replace'))) conflict('部署记录与登记目标不符。');
    await requireEditorClosed();
    const save = () => saveRecord(dir, r);
    // Item paths matched the registered slots above. Check links when touching each file so
    // a conflict on one target cannot prevent restoration of the remaining targets.
    const targets = r.items.map(i => path.join(gameAddonRoot, i.artifact));
    const backups = r.items.map((_,n) => path.join(dir, `before-${n}.bin`));
    const errors: string[] = [];
    if (playtest.installing && playtest.installing.deploymentId !== deploymentId)
      throw new AppError('PLAYTEST_BUSY', `请先完成或恢复部署 ${playtest.installing.deploymentId}。`);
    const resuming = playtest.installing?.deploymentId === deploymentId;
    const managed = resuming || playtest.latest !== null;
    if (mode === 'apply') {
      if (resuming && playtest.installing?.mode === 'restore') conflict('该部署已在恢复，请继续恢复。');
      if (r.state === 'installed' && !resuming) {
        for (const [n,i] of r.items.entries()) if (await hashOrAbsent(targets[n]) !== i.sha256) conflict(`已安装版本已变化：${i.artifact}`);
        return result(r);
      }
      if (r.state === 'restored' || r.state === 'restoring') conflict('该部署已进入恢复流程，重新安装需生成新预览。');
      if (managed && !resuming) {
        requireLatestBuild(playtest, r.items[0].buildId);
        playtest.installing = { deploymentId, buildId: r.items[0].buildId, mode: 'apply' };
        await savePlaytest();
      }
      r.state = 'applying'; await save();
      try {
        const sources: string[] = [];
        for (const [n,i] of r.items.entries()) {
          const built = await buildArtifact(r.projectId, r.mapId, i.buildId, slots[n]);
          if (built.sha256 !== i.sha256 || built.bytes !== i.bytes) conflict(`预览后产物已变化：${i.artifact}`);
          sources.push(built.file);
          await installTarget(i, targets[n]);
          if (i.action === 'replace') {
            if (await hashOrAbsent(backups[n]) === null) await publish(targets[n], backups[n], null, i.original!);
            if (await hashOrAbsent(backups[n]) !== i.original) conflict(`备份校验失败：${i.artifact}`);
          }
        }
        await requireEditorClosed();
        for (const [n,i] of r.items.entries()) {
          const current = await installTarget(i, targets[n]);
          if (current !== i.sha256) {
            i.phase = 'writing'; await save();
            await publish(sources[n], targets[n], i.original, i.sha256, true);
          }
          i.phase = 'installed'; await save();
        }
        for (const [n,i] of r.items.entries()) if (await hashOrAbsent(targets[n]) !== i.sha256) conflict(`安装复核失败：${i.artifact}`);
        r.state = 'installed';
      } catch (e) { errors.push(e instanceof Error ? e.message : String(e)); }
    } else {
      if (r.state === 'restored' && !resuming) return result(r);
      if (playtest.activated && !resuming && playtest.rollback !== deploymentId)
        throw new AppError('PLAYTEST_ROLLBACK_EXPIRED', '该部署的回退已过期，普通试玩只保留一次回退。');
      if (managed && (resuming || playtest.rollback === deploymentId)) {
        playtest.installing = { deploymentId, buildId: r.items[0].buildId, mode: 'restore' };
        await savePlaytest();
      }
      r.state = 'restoring'; await save();
      for (const [n,i] of r.items.entries()) {
        try {
          if (i.phase === 'installed' && i.action === 'reuse' && await hashOrAbsent(targets[n]) !== i.original)
            conflict(`保留后续修改：${i.artifact}`);
          if (i.phase !== 'pending' && i.phase !== 'restored' && i.action !== 'reuse') {
            const current = await hashOrAbsent(targets[n]);
            if (current !== i.original) {
              if (current !== i.sha256) conflict(`保留后续修改：${i.artifact}`);
              if (i.original === null) await writeGameTarget(targets[n], () => fs.unlink(targets[n]));
              else await publish(backups[n], targets[n], i.sha256, i.original, true);
            }
            if (await hashOrAbsent(targets[n]) !== i.original) conflict(`恢复复核失败：${i.artifact}`);
          }
          i.phase = 'restored'; await save();
        } catch (e) { errors.push(`${i.artifact}: ${e instanceof Error ? e.message : String(e)}`); }
      }
      if (!errors.length) r.state = 'restored';
    }
    await save();
    if (!errors.length && managed) {
      if (mode === 'apply') {
        if (playtest.latest === r.items[0].buildId) {
          playtest.staged = false;
          playtest.retiredBuilds.push(r.items[0].buildId);
        }
        if (r.items.some(item => item.action !== 'reuse')) {
          if (playtest.rollback && playtest.rollback !== deploymentId) playtest.retiredBackups.push(playtest.rollback);
          playtest.rollback = deploymentId;
        }
        playtest.activated = true;
      } else if (playtest.rollback === deploymentId) {
        playtest.rollback = null;
        playtest.retiredBackups.push(deploymentId);
      }
      playtest.installing = null;
      await savePlaytest();
      await prunePlaytestBuilds(r.projectId, r.mapId, playtest);
      await prunePlaytestBackups(r, playtest);
      await savePlaytest();
    }
    return result(r, errors);
}
