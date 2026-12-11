import path from 'node:path';
import { mkdir, open, readdir, lstat, writeFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { type Config, project, workspace } from './config.js';
import { AppError } from './schemas.js';
import { buildStartInput, buildStatusInput } from './build-schemas.js';
import { buildRoot, buildDir, safeChild, stableBytes, fileIdentity, makeDirectory, projectRoot, saveRecord, loadBuild, checkInputBytes, type BuildRecord } from './build-storage.js';
import { digest, within, key } from './script-project-fs.js';


import { analyzeLogText, redactLog } from './log-analysis.js';
import { readCandidate, loadBatch } from './candidate-workflows.js';
import { publishedEdit } from './map-edit-input.js';
import { readPlaytest } from './playtest-storage.js';

export async function startBuild(config: Config, input: z.infer<typeof buildStartInput>) {
  if (input.candidatePlanId && input.candidateBatchId) throw new AppError('BUILD_CANDIDATE_INVALID', '单文件候选与批次不能同时指定。');
  const p = project(config, input.projectId), task = p.buildTasks.find(v => v.taskId === input.taskId);
  if (!task) throw new AppError('BUILD_TASK_NOT_FOUND', '固定构建任务未登记。');
  if (!task.enabled) throw new AppError('BUILD_DISABLED', '任务未启用；请先审查固定构建代码、参数及依赖。');
  const sourceRoot = await projectRoot(p.rootPath), executable = task.executable === 'node' ? process.execPath : task.executable;
  if (process.platform === 'win32' && !/\.exe$/i.test(executable)) throw new AppError('BUILD_EXECUTABLE_NOT_ALLOWED', 'Windows 构建只接受直接 .exe；npm/rollup 请使用 node.exe 加登记 CLI 脚本，不经过 shell。');
  if (/\{[^}]*\}/.test(executable) || task.args.some(v => /\{(?!work\}|output\})[^}]*\}/.test(v)))
    throw new AppError('BUILD_TEMPLATE_INVALID', '只支持固定参数中的 {work}/{output} 占位符。');
  const selection = input.mapCandidate;
  if (selection && (task.kind !== 'valve_map' || task.mapId !== selection.mapId))
    throw new AppError('BUILD_MAP_TASK_MISMATCH', `任务 ${task.taskId} 的地图为 ${task.mapId ?? '未登记'}，请求地图为 ${selection.mapId}，计划为 ${selection.planId}。`);
  const map = selection && await publishedEdit(config, { projectId: input.projectId, ...selection });
  const mapEntry = map && path.relative(sourceRoot, map.source).replaceAll('\\', '/');
  if (mapEntry && !task.args.some(arg => [mapEntry, `{work}/${mapEntry}`].includes(arg.replaceAll('\\', '/'))))
    throw new AppError('BUILD_MAP_INPUT_MISMATCH', `固定任务参数须引用登记的地图输入 ${mapEntry}。`);
  const tool = await fileIdentity(executable);
  const outputKey = path.resolve(sourceRoot, task.outputDirectory);
  const lockKey = digest(process.platform === 'win32' ? outputKey.toLowerCase() : outputKey), buildId = randomUUID(), directory = buildDir(buildId);
  const lockDirectory = path.join(buildRoot, 'locks'); await makeDirectory(lockDirectory);
  const lock = path.join(lockDirectory, `${lockKey}.lock`);
  let held;
  try { held = await open(lock, 'wx'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('BUILD_BUSY', '同一输出目标正在构建或留有中断锁；不会自动清除锁。'); throw e; }
  let dispatched = false;
  try {
    await held.writeFile(JSON.stringify({ buildId, projectId: input.projectId })); await held.close();
    await makeDirectory(directory); const work = path.join(directory, 'work'); await makeDirectory(work);
    const record: BuildRecord = { schemaVersion: 1, projectId: input.projectId, taskId: input.taskId, buildId, task,
      ...(task.kind === 'valve_map' && p.deploymentTargets?.some(target => target.mapId === task.mapId && target.mapTaskId === task.taskId) ? { playtest: true } : {}),
      state: 'preparing', createdAtUtc: new Date().toISOString(), finishedAtUtc: null, workerPid: null,
      sourceRoot, lockKey, inputs: [], inputsSha256: '', configSha256: digest(JSON.stringify(task)), executable,
      executableSha256: tool.sha256, toolVersion: null, dependencyVersions: [], candidate: null,
      mapCandidate: null, candidateBatch: null, exitCode: null, failureCode: null, log: null, artifacts: [], terminationConfirmed: true,
      validation: { build: 'not_run', deployment: 'not_run', gameplay: 'not_run', runtimeIdentity: 'unknown' } };
    await saveRecord(directory, record);
    try {
      let total = 0; const seen = new Set<string>(); const originals = new Map<string, string>();
      const output = path.resolve(sourceRoot, task.outputDirectory);
      async function copy(relative: string) {
        const from = await safeChild(sourceRoot, relative), key = process.platform === 'win32' ? from.toLowerCase() : from;
        if (seen.has(key)) return; seen.add(key);
        if (seen.size > 20000) throw new AppError('BUILD_INPUT_LIMIT', '输入目录项超过 20000。');
        if (within(output, from)) return; // Existing outputs never enter a fresh build.
        const info = await lstat(from);
        if (info.isDirectory()) {
          await makeDirectory(await safeChild(work, relative));
          for (const name of (await readdir(from)).sort()) {
            if (['.git', '.local'].includes(name.toLowerCase())) continue;
            await copy(path.join(relative, name));
          }
          return;
        }
        if (!info.isFile()) throw new AppError('BUILD_PATH_NOT_ALLOWED', '输入必须是普通文件或目录。');
        if (record.inputs.length >= 10000) throw new AppError('BUILD_INPUT_LIMIT', '输入超过 10000 文件。');
        const b = await stableBytes(from); total += b.bytes.length;
        checkInputBytes(total);
        const to = await safeChild(work, relative); await makeDirectory(path.dirname(to)); await writeFile(to, b.bytes, { flag: 'wx' });
        const portable = path.relative(sourceRoot, from).replaceAll('\\', '/');
        record.inputs.push({ path: portable, sha256: b.sha256, bytes: b.bytes.length }); originals.set(portable, b.sha256);
        if (path.basename(from) === 'package.json' && record.dependencyVersions.length < 1000) {
          try { const pkg = JSON.parse(b.bytes.toString('utf8')); if (typeof pkg.name === 'string' && typeof pkg.version === 'string')
            record.dependencyVersions.push({ path: portable, name: pkg.name.slice(0, 256), version: pkg.version.slice(0, 128) }); } catch { /* Hash remains in manifest. */ }
        }
      }
      const planIds = input.candidatePlanId ? [input.candidatePlanId] : [];
      let batchMembers: { planId: string; sourceSnapshotId: string; candidateSnapshotId: string }[] = [];
      if (input.candidateBatchId) {
        const batch = await loadBatch(config, input.projectId, input.candidateBatchId);
        planIds.push(...batch.manifest.members.map(m => m.planId));
        batchMembers = batch.manifest.members;
        record.candidateBatch = { batchId: input.candidateBatchId, batchSnapshotId: batch.batchSnapshotId, planIds };
      }
      const candidates = await Promise.all(planIds.map(planId => readCandidate(config,input.projectId,planId,false)));
      const newPaths = new Set(candidates.filter(c => c.plan.sourceSnapshotId === 'absent').map(c => key(c.source)));
      for (const relative of task.inputs) {
        if (newPaths.has(key(path.resolve(sourceRoot, relative)))) continue;
        await copy(relative);
      }
      if (!record.inputs.length && !newPaths.size) throw new AppError('BUILD_INPUT_MISSING', '任务没有有效输入，或输入与输出重叠。');
      for (const { plan, source, bytes } of candidates) {
        const planId = plan.planId;
        const member = batchMembers.find(v => v.planId === planId);
        if (input.candidateBatchId && (!member || member.sourceSnapshotId !== plan.sourceSnapshotId || member.candidateSnapshotId !== plan.candidateSnapshotId))
          throw new AppError('BUILD_CANDIDATE_CHANGED', '批次与候选快照不符。');
        const relative = path.relative(sourceRoot, source).replaceAll('\\', '/'), entry = record.inputs.find(v => v.path === relative);

        if ((entry?.sha256 ?? 'absent') !== plan.sourceSnapshotId)
          throw new AppError('BUILD_CANDIDATE_CHANGED', '候选、原始快照或登记输入不符。');
        if (!entry) {
          if (within(output, source) || !task.inputs.some(dir => within(path.resolve(sourceRoot,dir),source)))
            throw new AppError('BUILD_CANDIDATE_INVALID', '新增文件须位于登记构建输入内。');
          await readCandidate(config,input.projectId,planId);
          if (record.inputs.length >= 10000) throw new AppError('BUILD_INPUT_LIMIT','新增候选超过构建文件数量上限。');
          await makeDirectory(path.dirname(await safeChild(work,relative)));
          await writeFile(await safeChild(work,relative),bytes,{flag:'wx'});
          record.inputs.push({path:relative,sha256:plan.candidateSnapshotId,bytes:bytes.length});
        } else {
          await writeFile(await safeChild(work, relative), bytes);
          entry.sha256 = plan.candidateSnapshotId; entry.bytes = bytes.length;
        }
        if (!input.candidateBatchId) record.candidate = { planId: plan.planId, fileId: plan.fileId, sourceSnapshotId: plan.sourceSnapshotId, candidateSnapshotId: plan.candidateSnapshotId };
      }
      if (map && mapEntry && selection) {
        const entry = record.inputs.find(v => key(path.resolve(sourceRoot, v.path)) === key(map.source));
        if (!entry || entry.sha256 !== map.rootSourceSnapshotId)
          throw new AppError('BUILD_MAP_INPUT_MISMATCH', '隔离输入缺少登记源图或源图快照已变化。');
        const candidate = await stableBytes(map.candidatePath);
        if (candidate.sha256 !== map.candidateSnapshotId)
          throw new AppError('CANDIDATE_CHANGED', '地图候选内容与复读报告不符。');
        await writeFile(await safeChild(work, entry.path), candidate.bytes);
        entry.sha256 = candidate.sha256;
        entry.bytes = candidate.bytes.length;
        record.mapCandidate = { ...selection, inputPath: entry.path, sourceSnapshotId: map.rootSourceSnapshotId,
          candidateSnapshotId: candidate.sha256, ...(map.baseCandidate ? { baseCandidate: map.baseCandidate } : {}) };
      }
      checkInputBytes(record.inputs.reduce((sum, file) => sum + file.bytes, 0));
      for (const [relative, hash] of originals) if ((await fileIdentity(await safeChild(sourceRoot, relative), 16 * 1024 * 1024)).sha256 !== hash)
        throw new AppError('BUILD_INPUT_CHANGED', '准备副本期间源输入变化；请重新构建。');
      record.inputs.sort((a, b) => a.path.localeCompare(b.path)); record.inputsSha256 = digest(JSON.stringify(record.inputs));
      await makeDirectory(await safeChild(work, task.outputDirectory));
      const cwd = await safeChild(work, task.workingDirectory);
      if (!(await lstat(cwd)).isDirectory()) throw new AppError('BUILD_WORKDIR_MISSING', '工作目录不存在于隔离输入中。');
      record.state = 'queued'; await saveRecord(directory, record);
      const worker = spawn(process.execPath, [fileURLToPath(new URL('./build-worker.js', import.meta.url)), buildId],
        { cwd: workspace, shell: false, detached: true, windowsHide: true, stdio: 'ignore' });
      await new Promise<void>((resolve, reject) => { worker.once('spawn', resolve); worker.once('error', reject); });
      worker.unref(); dispatched = true;
      return { projectId: input.projectId, taskId: input.taskId, buildId, state: 'queued', inputsSha256: record.inputsSha256,
        mapCandidate: record.mapCandidate, candidate: record.candidate, candidateBatch: record.candidateBatch, nextAction: '使用 build_status 查询；不自动部署或启动游戏。' };
    } catch (e) {
      record.state = 'failed'; record.failureCode = e instanceof AppError ? e.code : (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'BUILD_INPUT_MISSING' : 'BUILD_PREPARE_FAILED';
      const missingPath = (e as NodeJS.ErrnoException).path;
      record.failureMessage = e instanceof AppError ? redactLog(e.message).slice(0, 512)
        : typeof missingPath === 'string' && within(sourceRoot, missingPath)
          ? '无法读取构建输入：' + path.relative(sourceRoot, missingPath).slice(0, 450)
          : '无法准备构建副本，请检查登记的输入和工作目录。';
      record.finishedAtUtc = new Date().toISOString(); record.validation.build = 'failed'; await saveRecord(directory, record);
      return { projectId: input.projectId, taskId: input.taskId, buildId, state: record.state, failureCode: record.failureCode, failureMessage: record.failureMessage };
    }
  } finally { if (!dispatched) { await held.close().catch(() => {}); await unlink(lock); } }
}

export async function statusBuild(config: Config, input: z.infer<typeof buildStatusInput>) {
  project(config, input.projectId); const { directory, record } = await loadBuild(input.buildId);
  if (record.projectId !== input.projectId) throw new AppError('BUILD_PROJECT_MISMATCH', '构建记录不属于请求项目。');
  const playtest = record.playtest && record.task.mapId ? await readPlaytest(record.projectId, record.task.mapId) : null;
  const packageRetired = Boolean(playtest && record.state === 'succeeded' && playtest.latest &&
    playtest.installing?.buildId !== record.buildId && (playtest.latest !== record.buildId || !playtest.staged));
  for (const artifact of record.artifacts) {
    if (packageRetired && /\.vpk$/i.test(artifact.path)) continue;
    const actual = await fileIdentity(await safeChild(path.join(directory, 'work', record.task.outputDirectory), artifact.path));
    if (actual.sha256 !== artifact.sha256 || actual.bytes !== artifact.bytes) throw new AppError('BUILD_ARTIFACT_CHANGED', '构建产物已变化，不能沿用成功记录。');
  }
  let diagnostics = null;
  if (record.log) {
    const log = await stableBytes(await safeChild(directory, record.log.path), 8 * 1024 * 1024);
    if (log.sha256 !== record.log.sha256) throw new AppError('BUILD_LOG_CHANGED', '构建日志已变化。');
    try { diagnostics = analyzeLogText(log.bytes, 'build'); }
    catch (e) { diagnostics = { status: 'unavailable', code: e instanceof AppError ? e.code : 'LOG_INVALID' }; }
  }
  let workerState = 'not_recorded';
  if (record.workerPid) { try { process.kill(record.workerPid, 0); workerState = 'pid_exists_identity_not_verified'; } catch { workerState = 'not_observed_or_not_queryable'; } }
  const result = { projectId: input.projectId, taskId: record.taskId, buildId: input.buildId, kind: record.task.kind,
    state: record.state, createdAtUtc: record.createdAtUtc, finishedAtUtc: record.finishedAtUtc, workerState,
    inputCount: record.inputs.length, inputsSha256: record.inputsSha256, configSha256: record.configSha256,
    tool: { executableSha256: record.executableSha256,
      version: record.task.executable === 'node' && record.task.versionArgs.length === 1 && record.task.versionArgs[0] === '--version' ? record.toolVersion : null,
      versionProbeOutput: record.toolVersion ? redactLog(record.toolVersion).slice(0, 2048) : null },
    dependencies: record.dependencyVersions.slice(0, 20).map(v => ({ ...v, path: redactLog(v.path), name: redactLog(v.name), version: redactLog(v.version) })),
    dependencyCount: record.dependencyVersions.length, mapCandidate: record.mapCandidate, candidate: record.candidate, candidateBatch: record.candidateBatch, exitCode: record.exitCode, failureCode: record.failureCode, failureMessage: record.failureMessage,
    artifacts: record.artifacts.slice(0, 32).map(v => ({ ...v, path: redactLog(v.path) })), artifactCount: record.artifacts.length,
    ...(playtest ? { playtestPackage: packageRetired ? 'retired' : record.state === 'succeeded' ? 'available' : 'unavailable' } : {}),
    metadataTruncated: record.artifacts.length > 32 || record.dependencyVersions.length > 20, log: record.log,
    terminationConfirmed: record.terminationConfirmed, validation: record.validation, diagnostics,
    evidenceBoundary: 'isolated_build_only_no_deployment_or_runtime_load_proof' };
  while (Buffer.byteLength(JSON.stringify(result)) > 64 * 1024 && diagnostics && 'events' in diagnostics && diagnostics.events.length) { diagnostics.events.pop(); diagnostics.truncated = true; }
  if (Buffer.byteLength(JSON.stringify(result)) > 64 * 1024) throw new AppError('BUILD_OUTPUT_LIMIT', '构建状态元数据超过 64 KiB。');
  return result;
}
