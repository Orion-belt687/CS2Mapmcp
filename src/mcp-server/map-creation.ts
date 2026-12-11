import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { query } from './adapter.js';
import { mapPath, project, projectMaps, workspace, type Config } from './config.js';
import { creationRoot, marker, missing, newMapId, receipt, sourceRelative } from './map-registry.js';
import { noLinks, hashFile } from './patches.js';
import { AppError, id, summaryOutput } from './schemas.js';
import { selectedPreset, presetHash, presetScriptPaths, activatePreset } from './map-presets.js';
import { createStarter } from './starter-map.js';
import { environmentResourceHash } from './model-assets.js';

export const creationInput = z.strictObject({ projectId: id, templateId: id.optional(), presetId: id.optional(), mapId: newMapId,
  script: z.boolean().optional(), fog: z.enum(['off', 'light']).optional() })
  .refine(value => Boolean(value.templateId || value.presetId), '需要 templateId 或 presetId')
  .refine(value => Boolean(value.presetId) || value.script === undefined && value.fog === undefined, 'script/fog 需要 presetId');
export const publishInput = z.strictObject({ projectId: id, mapId: newMapId, planId: z.string().uuid() });
const plans = path.join(workspace, '.local/p7/creation');
const creationPlan = receipt.extend({ root: z.string(), resources: z.record(z.string(), z.string()).optional(),
  starter: z.record(z.string(), z.unknown()).optional() });
const conflict = () => new AppError('MAP_EXISTS', '目标地图 ID 或目录已占用。');
function destinations(root: string, mapId: string, planId: string) {
  const relative = sourceRelative(mapId);
  const addon = path.basename(root);
  const buildOutputRoot = path.join(plans,planId,'build');
  const packageResource = relative.replace(/\.vmap$/,'.vpk');
  return { addon, relative, sourcePath: path.resolve(root,relative),
    buildOutputRoot, packageResource, expectedPackage: path.join(buildOutputRoot,'csgo_addons',addon,packageResource),
    gameResource: relative.replace(/\.vmap$/,'.vmap_c'),
    launchMap: relative.slice('maps/'.length,-'.vmap'.length) };
}
async function vacant(config: Config, projectId: string, mapId: string, target: string) {
  const p = project(config,projectId);
  if ([...p.maps, ...await projectMaps(p)].some(m => m.mapId.toLowerCase() === mapId || path.resolve(p.rootPath,m.path).toLowerCase() === target.toLowerCase())) throw conflict();
  try { await lstat(path.dirname(target)); throw conflict(); } catch (err) { if (!missing(err)) throw err; }
}

export async function planCreation(config: Config, input: z.infer<typeof creationInput>) {
  const p = project(config,input.projectId);
  const preset = input.presetId ? selectedPreset(p, input.presetId) : undefined;
  if (preset && input.templateId && input.templateId !== preset.templateId) throw new AppError('INVALID_ARGUMENT', 'templateId 与预设模板不符。');
  const templateId = preset?.templateId ?? input.templateId!;
  const template = p.mapTemplates?.find(t => t.templateId === templateId);
  if (!template) throw new AppError('TEMPLATE_NOT_FOUND', '工程未配置此模板。');
  const source = await mapPath(config,p.projectId,template.mapId);
  const planId = randomUUID();
  const target = destinations(p.rootPath,input.mapId,planId);
  await noLinks(target.sourcePath);
  await vacant(config,p.projectId,input.mapId,target.sourcePath);
  const directory = path.join(plans,planId);
  await noLinks(directory);
  await mkdir(directory,{ recursive:true });
  const candidate = path.join(directory,'candidate.vmap');
  let starter;
  if (preset?.starter) starter = await createStarter(config, p.projectId, preset, input.mapId, planId, source, directory,
    template.snapshotId, input.script ?? false, input.fog);
  else {
    if (input.script || input.fog) throw new AppError('INVALID_ARGUMENT', '内容选项需要 starter 预设。');
    await copyFile(source,candidate,constants.COPYFILE_EXCL);
  }
  const summary = await query('summary',candidate,{ snapshotId:starter?.candidateSnapshotId ?? template.snapshotId, validateForCreation:true },summaryOutput);
  const extraFiles = [];
  if (input.script) {
    const script = presetScriptPaths(input.mapId);
    const contents = new Map([
      [script.entry.slice(script.folder.length + 1), '// Generated map entry. Add CS2 point_script logic here.\nexport {};\n'],
      [script.tsconfig.slice(script.folder.length + 1), JSON.stringify({ compilerOptions: { strict: true, target: 'es2022', checkJs: true, noEmit: true } }, null, 2) + '\n'],
    ]);
    for (const [relative, content] of contents) {
      const file = path.join(directory, 'files', relative);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content, { flag: 'wx' });
      extraFiles.push({ path: relative, sha256: await hashFile(file) });
    }
  }
  const record = receipt.parse({ version:1, projectId: input.projectId, mapId: input.mapId, templateId, planId,
    templateSnapshotId: template.snapshotId, ...(preset ? { preset: { presetId: preset.presetId, snapshotId: presetHash(preset), script: input.script ?? false },
      candidateSnapshotId: summary.snapshotId } : {}), ...(extraFiles.length ? { extraFiles } : {}) });
  const provisioning = activatePreset(p, record, false);
  await writeFile(path.join(directory,'plan.json'),JSON.stringify({ ...record, root:path.resolve(p.rootPath),
    ...(starter ? { resources: starter.resources, starter } : {}) }),{ flag:'wx' });
  return { ...record, status:'planned', templateSource:source, description:template.description, candidate, ...target,
    inheritedEntities:summary.entityClasses, header:summary.header, ...(preset ? { provisioning, starter: starter ?? null } : {}) };
}

export async function createMap(config: Config, input: z.infer<typeof publishInput>) {
  const p = project(config,input.projectId);
  if (!p.sourceWritesEnabled) throw new AppError('SOURCE_WRITES_DISABLED','新建源图需要启用工程写入。');
  const directory = path.join(plans,input.planId);
  await noLinks(directory);
  const saved = creationPlan.parse(JSON.parse(await readFile(path.join(directory,'plan.json'),'utf8')));
  if (saved.root !== path.resolve(p.rootPath) || saved.projectId !== p.projectId || saved.mapId !== input.mapId || saved.planId !== input.planId)
    throw new AppError('PLAN_INVALID','计划与目标工程或地图不符。');
  const record = receipt.parse(Object.fromEntries(Object.entries(saved).filter(([key]) => !['root', 'resources', 'starter'].includes(key))));
  const provisioning = activatePreset(p, record, false);
  const target = destinations(p.rootPath,input.mapId,input.planId);
  const result = { ...record, ...target, status:'created', ...(provisioning ? { provisioning } : {}) };
  const folder = path.dirname(target.sourcePath);
  await noLinks(target.sourcePath);
  async function alreadyPublished() {
    try {
      const published = receipt.parse(JSON.parse(await readFile(path.join(folder,marker),'utf8')));
      return published.planId === record.planId && published.mapId === record.mapId && published.projectId === record.projectId
        && (await lstat(target.sourcePath)).isFile();
    } catch (err) { if (missing(err)) return false; throw err; }
  }
  if (await alreadyPublished()) { activatePreset(p, record); return result; }
  await vacant(config,p.projectId,input.mapId,target.sourcePath);
  if (!p.mapTemplates?.some(t => t.templateId === record.templateId && t.snapshotId === record.templateSnapshotId))
    throw new AppError('TEMPLATE_CHANGED','模板配置已变更，请重新规划。');
  const templateMap = p.mapTemplates!.find(item => item.templateId === record.templateId)!;
  if (await hashFile(await mapPath(config, p.projectId, templateMap.mapId)) !== record.templateSnapshotId)
    throw new AppError('TEMPLATE_CHANGED', '模板文件在规划后变化，请重新规划。');
  for (const [name, expected] of Object.entries(saved.resources ?? {}))
    if (await environmentResourceHash(config, p.projectId, name) !== expected) throw new AppError('RESOURCE_CHANGED', '预设资源在规划后变化：' + name);
  const parent = path.join(p.rootPath,creationRoot);
  await mkdir(parent,{recursive:true});
  // A sibling directory keeps publication on one volume. Interrupted staging folders are invisible to discovery.
  const stage = await mkdtemp(path.join(parent,'.pending-'));
  const stagedMap = path.join(stage,input.mapId + '.vmap');
  try {
    await copyFile(path.join(directory,'candidate.vmap'),stagedMap,constants.COPYFILE_EXCL);
    if (await hashFile(stagedMap) !== (record.candidateSnapshotId ?? record.templateSnapshotId)) throw new AppError('CANDIDATE_CHANGED','模板候选内容有变化。');
    for (const extra of record.extraFiles ?? []) {
      const from = path.resolve(directory, 'files', extra.path), to = path.resolve(stage, extra.path);
      if (!to.startsWith(stage + path.sep) || to === stagedMap || to === path.join(stage, marker)) throw new AppError('PLAN_INVALID', '新图附带文件路径不符。');
      await noLinks(from);
      await mkdir(path.dirname(to), { recursive: true });
      await copyFile(from, to, constants.COPYFILE_EXCL);
      if (await hashFile(to) !== extra.sha256) throw new AppError('CANDIDATE_CHANGED', '新图附带文件已变化。');
    }
    await writeFile(path.join(stage,marker),JSON.stringify(record),{flag:'wx'});
    try { await rename(stage,folder); }
    catch (err) {
      if (await alreadyPublished()) { activatePreset(p, record); return result; }
      if (await lstat(folder).catch(e => { if (missing(e)) return null; throw e; })) throw conflict();
      throw err;
    }
    activatePreset(p, record);
    return result;
  } finally {
    for (const file of [stagedMap,path.join(stage,marker)])
      await unlink(file).catch(err => { if (!missing(err)) throw err; });
    // A failed staging tree is retained for inspection; never recursively remove
    // a user-visible published directory. Successful rename leaves no stage.
    await rmdir(stage).catch(err => { if (!missing(err) && (err as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw err; });
  }
}
