import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { query, runProcess } from './adapter.js';
import { workspace, type Config } from './config.js';
import { newMapId, missing } from './map-registry.js';
import { hashFile, noLinks } from './patches.js';
import { AppError, snapshot, summaryOutput } from './schemas.js';
import { buildTask } from './build-schemas.js';
import { createStarter } from './starter-map.js';

const addonId = newMapId.refine(value => !['addon_template', 'workshop_items', 'vpks'].includes(value) &&
  !value.startsWith('mcp_build_'), '保留的 addon 名称');
export const addonInput = z.strictObject({ addonId, mapId: newMapId.optional(), editorClosed: z.literal(true) });
const receipt = z.strictObject({ version: z.literal(1), addonId, mapId: newMapId, initialSnapshotId: snapshot });
type Receipt = z.infer<typeof receipt>;
type Project = Config['projects'][number];
const registrations = new WeakMap<Project, Receipt>();
const marker = '.mcp-addon.json';
const addonInfo = '<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:generic:version{7412167c-06e9-4698-aff2-e63eb59037e7} -->\n{\n}\n';

function roots(config: Config) {
  if (!config.addonCreation) throw new AppError('ADDON_CREATION_DISABLED', '请先在本机配置中登记 addonCreation.gameRoot。');
  const game = path.resolve(config.addonCreation.gameRoot);
  return { game, contentAddons: path.resolve(game, '../content/csgo_addons'), gameAddons: path.join(game, 'csgo_addons') };
}
async function present(file: string) {
  await noLinks(file);
  try { return await lstat(file); }
  catch (error) { if (missing(error)) return null; throw error; }
}
async function readReceipt(folder: string, name: string) {
  const file = path.join(folder, marker);
  const info = await present(file);
  if (!info) return null;
  try {
    if (!info.isFile()) throw new Error();
    const saved = receipt.parse(JSON.parse(await readFile(file, 'utf8')));
    if (saved.addonId !== name) throw new Error();
    return saved;
  } catch {
    throw new AppError('ADDON_REGISTRATION_INVALID', 'addon 登记无效：' + file);
  }
}
function generatedProject(config: Config, saved: Receipt): Project {
  const { game, contentAddons, gameAddons } = roots(config);
  const rootPath = path.join(contentAddons, saved.addonId), gameAddonRoot = path.join(gameAddons, saved.addonId);
  const relative = 'maps/' + saved.mapId + '.vmap', artifact = relative.replace(/\.vmap$/, '.vpk');
  const script = path.join(workspace, 'scripts/compile-valve-staged.mjs');
  const task = buildTask.parse({
    taskId: saved.mapId + '.map', mapId: saved.mapId, kind: 'valve_map', executable: 'node', enabled: true,
    args: [script, '--allow-sdk-stage', '--game-root', game, '--source', '{work}', '--entry', '{work}/' + relative, '--output', '{output}'],
    versionArgs: [script, '--version'], inputs: ['.'], outputDirectory: 'mcp_build_output', artifacts: [artifact], timeoutMs: 600000,
  });
  const p: Project = {
    projectId: saved.addonId, rootPath, sourceWritesEnabled: true, textWritesEnabled: false,
    maps: [{ mapId: saved.mapId, path: relative }], buildTasks: [task],
    deploymentTargets: [{ mapId: saved.mapId, gameAddonRoot, mapTaskId: task.taskId }],
    assetSources: [
      { kind: 'addon', contentAddonRoot: rootPath, gameAddonRoot },
      ...['csgo', 'core'].map(folder => ({ kind: 'vpk' as const, directory: path.join(game, folder, 'pak01_dir.vpk') })),
    ],
    soundToolsGameRoot: game, textFiles: [], analysisProfiles: [], logProfiles: [],
  };
  registrations.set(p, saved);
  return p;
}
export function initialAddonSnapshot(p: Project, mapId: string) {
  const saved = registrations.get(p);
  return saved?.mapId === mapId ? saved.initialSnapshotId : undefined;
}
export async function hydrateAddons(config: Config) {
  if (!config.addonCreation) return;
  const { contentAddons, gameAddons } = roots(config);
  await noLinks(contentAddons);
  await noLinks(gameAddons);
  if (!(await present(contentAddons))?.isDirectory() || !(await present(gameAddons))?.isDirectory())
    throw new AppError('ADDON_ROOT_INVALID', '请核对 CS2 Workshop Tools 的 content/game csgo_addons 目录。');
  for (const entry of await readdir(contentAddons, { withFileTypes: true })) {
    if (!entry.isDirectory() || !addonId.safeParse(entry.name).success) continue;
    const folder = path.join(contentAddons, entry.name);
    const saved = await readReceipt(folder, entry.name);
    if (!saved) continue;
    // A content-only registration remains unpublished until its game folder exists.
    if (!(await present(path.join(gameAddons, entry.name, 'addoninfo.txt')))?.isFile()) continue;
    const p = generatedProject(config, saved);
    const existing = config.projects.find(item => item.projectId.toLowerCase() === p.projectId.toLowerCase());
    if (existing) {
      if (path.resolve(existing.rootPath).toLowerCase() !== p.rootPath.toLowerCase())
        throw new AppError('ADDON_REGISTRATION_CONFLICT', 'addon ID 与已有项目冲突：' + saved.addonId);
      continue;
    }
    config.projects.push(p);
  }
}

async function editorClosed() {
  const result = await runProcess(['check-editor-closed']);
  if (!z.object({ editorClosed: z.literal(true) }).safeParse(result).success)
    throw new AppError('ADAPTER_INVALID_OUTPUT', '未能确认 CS2/Hammer 已关闭。');
}
const conflict = () => new AppError('ADDON_EXISTS', 'addon 名称已被项目或 Steam 内容/游戏目录使用。');
export async function createAddon(config: Config, input: z.infer<typeof addonInput>) {
  const { contentAddons, gameAddons } = roots(config);
  const mapId = input.mapId ?? input.addonId;
  const content = path.join(contentAddons, input.addonId), gameAddon = path.join(gameAddons, input.addonId);
  const sourcePath = path.join(content, 'maps', mapId + '.vmap');
  if (config.projects.some(p => p.projectId.toLowerCase() === input.addonId ||
    path.resolve(p.rootPath).toLowerCase() === content.toLowerCase())) throw conflict();
  if (await present(gameAddon)) throw conflict();
  if (!(await present(contentAddons))?.isDirectory() || !(await present(gameAddons))?.isDirectory())
    throw new AppError('ADDON_ROOT_INVALID', '请核对 CS2 Workshop Tools 的 content/game csgo_addons 目录。');
  await editorClosed();

  // If the first directory was published and creation stopped before the game directory,
  // the exact original registration and map allow a retry without replacing anything.
  let saved: Receipt;
  if (await present(content)) {
    const partial = await readReceipt(content, input.addonId);
    if (!partial || partial.mapId !== mapId || !(await present(sourcePath))?.isFile() ||
      await hashFile(sourcePath) !== partial.initialSnapshotId) throw conflict();
    saved = partial;
  } else {
    const template = path.resolve(config.addonCreation!.templatePath ??
      path.join(contentAddons, 'cs_script_demo/maps/cs_script_demo.vmap'));
    if (!(await present(template))?.isFile())
      throw new AppError('ADDON_TEMPLATE_NOT_FOUND', '未找到新图模板。请安装 Workshop Tools 或登记 binary 9 / vmap 40 的 templatePath。');
    const templateHash = await hashFile(template);
    await query('summary', template, { snapshotId: templateHash, validateForCreation: true }, summaryOutput);
    const planId = randomUUID(), directory = path.join(workspace, '.local/p7/creation', planId);
    await noLinks(directory);
    await mkdir(directory, { recursive: true });
    const p = generatedProject(config, { version: 1, addonId: input.addonId, mapId, initialSnapshotId: templateHash });
    const starter = await createStarter({ ...config, projects: [...config.projects, p] }, input.addonId, { starter: {
      kind: 'outdoor_day', skyMaterial: 'materials/editor/toolscene_lighting_sky_dust.vmat',
      boundaryMaterial: 'materials/tools/toolsskybox.vmat', groundMaterial: 'materials/dev/reflectivity_30.vmat',
      size: [1024, 1024, 512], fog: 'light',
    } }, mapId, planId, template, directory, templateHash, false);
    const candidate = path.join(directory, 'candidate.vmap');
    await query('summary', candidate, { snapshotId: starter.candidateSnapshotId, validateForCreation: true }, summaryOutput);
    saved = { version: 1, addonId: input.addonId, mapId, initialSnapshotId: starter.candidateSnapshotId };
    const stage = await mkdtemp(path.join(contentAddons, '.mcp-addon-pending-'));
    await mkdir(path.join(stage, 'maps'));
    const stagedMap = path.join(stage, 'maps', mapId + '.vmap');
    await copyFile(candidate, stagedMap, constants.COPYFILE_EXCL);
    if (await hashFile(stagedMap) !== saved.initialSnapshotId) throw new AppError('CANDIDATE_CHANGED', '新图候选已变化。');
    await writeFile(path.join(stage, marker), JSON.stringify(saved), { flag: 'wx' });
    await editorClosed();
    if (await present(content) || await present(gameAddon)) throw conflict();
    await rename(stage, content);
  }
  let gameStage: string | undefined;
  try {
    gameStage = await mkdtemp(path.join(gameAddons, '.mcp-addon-pending-'));
    await writeFile(path.join(gameStage, 'addoninfo.txt'), addonInfo, { flag: 'wx' });
    await editorClosed();
    if (await present(gameAddon)) throw conflict();
    await rename(gameStage, gameAddon);
  } catch (error) {
    throw new AppError('ADDON_CREATION_INCOMPLETE', `源目录已创建于 ${content}；game 目录尚未发布。核对冲突或关闭编辑器后可用同一参数重试。${error instanceof Error ? error.message : String(error)}${gameStage ? '；暂存目录：' + gameStage : ''}`);
  }
  const p = generatedProject(config, saved);
  config.projects.push(p);
  return { status: 'created', projectId: p.projectId, addonId: saved.addonId, mapId, sourcePath,
    snapshotId: saved.initialSnapshotId, contentAddonRoot: content, gameAddonRoot: gameAddon,
    mapBuildTaskId: p.buildTasks[0].taskId, launchMap: mapId,
    validation: { structure: 'passed', hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' } };
}
