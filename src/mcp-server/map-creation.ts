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

export const creationInput = z.strictObject({ projectId: id, templateId: id, mapId: newMapId });
export const publishInput = z.strictObject({ projectId: id, mapId: newMapId, planId: z.string().uuid() });
const plans = path.join(workspace, '.local/p7/creation');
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
  const template = p.mapTemplates?.find(t => t.templateId === input.templateId);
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
  await copyFile(source,candidate,constants.COPYFILE_EXCL);
  const summary = await query('summary',candidate,{ snapshotId:template.snapshotId, validateForCreation:true },summaryOutput);
  const record = receipt.parse({ version:1, ...input, planId, templateSnapshotId:summary.snapshotId });
  await writeFile(path.join(directory,'plan.json'),JSON.stringify({ ...record, root:path.resolve(p.rootPath) }),{ flag:'wx' });
  return { ...record, status:'planned', templateSource:source, description:template.description, candidate, ...target,
    inheritedEntities:summary.entityClasses, header:summary.header };
}

export async function createMap(config: Config, input: z.infer<typeof publishInput>) {
  const p = project(config,input.projectId);
  if (!p.sourceWritesEnabled) throw new AppError('SOURCE_WRITES_DISABLED','新建源图需要启用工程写入。');
  const directory = path.join(plans,input.planId);
  await noLinks(directory);
  const saved = receipt.extend({ root:z.string() }).parse(JSON.parse(await readFile(path.join(directory,'plan.json'),'utf8')));
  if (saved.root !== path.resolve(p.rootPath) || saved.projectId !== p.projectId || saved.mapId !== input.mapId || saved.planId !== input.planId)
    throw new AppError('PLAN_INVALID','计划与目标工程或地图不符。');
  const { root: _root, ...record } = saved;
  const target = destinations(p.rootPath,input.mapId,input.planId);
  const result = { ...record, ...target, status:'created' };
  const folder = path.dirname(target.sourcePath);
  await noLinks(target.sourcePath);
  async function alreadyPublished() {
    try {
      const published = receipt.parse(JSON.parse(await readFile(path.join(folder,marker),'utf8')));
      return published.planId === record.planId && published.mapId === record.mapId && published.projectId === record.projectId
        && (await lstat(target.sourcePath)).isFile();
    } catch (err) { if (missing(err)) return false; throw err; }
  }
  if (await alreadyPublished()) return result;
  await vacant(config,p.projectId,input.mapId,target.sourcePath);
  if (!p.mapTemplates?.some(t => t.templateId === record.templateId && t.snapshotId === record.templateSnapshotId))
    throw new AppError('TEMPLATE_CHANGED','模板配置已变更，请重新规划。');
  const parent = path.join(p.rootPath,creationRoot);
  await mkdir(parent,{recursive:true});
  // A sibling directory keeps publication on one volume. Interrupted staging folders are invisible to discovery.
  const stage = await mkdtemp(path.join(parent,'.pending-'));
  const stagedMap = path.join(stage,input.mapId + '.vmap');
  try {
    await copyFile(path.join(directory,'candidate.vmap'),stagedMap,constants.COPYFILE_EXCL);
    if (await hashFile(stagedMap) !== record.templateSnapshotId) throw new AppError('CANDIDATE_CHANGED','模板候选内容有变化。');
    await writeFile(path.join(stage,marker),JSON.stringify(record),{flag:'wx'});
    try { await rename(stage,folder); }
    catch (err) {
      if (await alreadyPublished()) return result;
      if (await lstat(folder).catch(e => { if (missing(e)) return null; throw e; })) throw conflict();
      throw err;
    }
    return result;
  } finally {
    for (const file of [stagedMap,path.join(stage,marker)])
      await unlink(file).catch(err => { if (!missing(err)) throw err; });
    await rmdir(stage).catch(err => { if (!missing(err)) throw err; });
  }
}
