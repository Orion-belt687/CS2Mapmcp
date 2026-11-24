import { z } from 'zod';
import { mapPath, project, type Config } from './config.js';
import { AppError, guid, id, patchVector, snapshot } from './schemas.js';
import { hashFile } from './patches.js';
import { discoveredHash, modelHash } from './model-assets.js';
import { propClass } from './model-schemas.js';
import { inspectRegisteredScript, scriptResource } from './script-asset-edits.js';
import { soundBankNames } from './sound-assets.js';

const scriptPath = z.string().max(256).regex(/^maps\/scripts\/(?:[\w-]+\/)*[\w-]+\.vjs$/);
const entityName = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const importSelection = z.strictObject({
  type: z.literal('import_selection'), sourceMapId: id, sourceSnapshotId: snapshot,
  objectIds: z.array(guid).min(1).max(32).refine(ids => new Set(ids.map(id => id.toLowerCase())).size === ids.length),
  coordinateSpace: z.literal('world'), translation: patchVector,
  nameSuffix: z.string().regex(/^[A-Za-z0-9_-]{1,48}$/).optional(),
  scriptEntityNames: z.record(scriptPath, z.array(entityName).max(32)).optional()
    .describe('从脚本源码审阅得到的实体查找名称，含可选依赖。使用脚本时保持原名。'),
  reviewedScriptHashes: z.record(scriptPath, snapshot).optional().describe('已审阅的脚本源码文件 SHA-256。'),
  soundEventBanks: z.array(z.strictObject({
    bank: z.string().max(256).regex(/^soundevents\/(?:[\w-]+\/)*[\w-]+\.vsndevts$/),
    sourceKind: z.enum(['addon', 'vpk']).optional(),
  })).max(8).optional(),
});

type Selection = z.infer<typeof importSelection>;
type MapIdentity = { projectId: string; mapId: string };
type Operation = { steps: { operation: { type: string } }[] };

export async function checkedImportPaths(config: Config, input: MapIdentity, targetPath: string, batch: Operation) {
  const paths = new Map<string, string>();
  for (const { operation } of batch.steps) {
    if (operation.type !== 'import_selection') continue;
    const op = importSelection.parse(operation);
    const source = paths.get(op.sourceMapId) ?? await mapPath(config, input.projectId, op.sourceMapId);
    if (source.toLowerCase() === targetPath.toLowerCase())
      throw new AppError('IMPORT_SOURCE_INVALID', '跨图导入需要不同源图。');
    if (await hashFile(source) !== op.sourceSnapshotId)
      throw new AppError('IMPORT_SOURCE_CHANGED', '源图快照已变化：' + op.sourceMapId);
    paths.set(op.sourceMapId, source);
  }
  return Object.fromEntries(paths);
}

const dependency = z.object({
  materials: z.array(z.string()),
  models: z.array(z.object({ entityClass: propClass, model: z.string() })),
  scripts: z.record(scriptPath, z.array(entityName)),
  links: z.array(z.object({ before: entityName, input: z.string().nullable(), parameter: z.string().nullable() })),
  soundEvents: z.array(z.string()),
});
export const importResources = z.object({
  materials: z.record(z.string(), snapshot), models: z.record(z.string(), snapshot),
  scripts: z.array(scriptResource.extend({ bindings: z.array(entityName), inputSnapshotId: snapshot, handling: z.literal('reuse_asset_path') })),
  soundBanks: z.array(z.object({ bank: z.string(), sha256: snapshot, events: z.array(z.string()), handling: z.literal('reuse_asset_path') })),
});

export async function inspectImport(config: Config, projectId: string, op: Selection, raw: unknown) {
  const dependencies = dependency.parse(raw);
  const p = project(config, projectId);
  const materials = Object.fromEntries(await Promise.all(dependencies.materials.map(async name =>
    [name, await discoveredHash(config, projectId, name)])));
  const models = Object.fromEntries(await Promise.all(dependencies.models.map(async ({ entityClass, model }) =>
    [model, await modelHash(config, projectId, entityClass, model)])));
  const scripts = [];
  for (const [asset, entityNames] of Object.entries(dependencies.scripts)) {
    const profiles = p.analysisProfiles.filter(profile => profile.mapId === op.sourceMapId && profile.scriptAsset === asset);
    if (profiles.length !== 1) throw new AppError('SCRIPT_MAPPING_MISMATCH', '源图脚本需要唯一登记：' + asset);
    const { report, registrations, newResource } = await inspectRegisteredScript(config, p, profiles[0]);
    if (op.reviewedScriptHashes?.[asset] !== newResource.content.sha256)
      throw new AppError('IMPORT_SCRIPT_REVIEW_REQUIRED', '脚本源码与审阅的哈希不符：' + asset);
    for (const link of dependencies.links.filter(link =>
      link.input === 'RunScriptInput' && link.before.toLowerCase() === profiles[0].scriptEntityName.toLowerCase()))
      if (registrations.filter(r => r.name === link.parameter).length !== 1)
        throw new AppError('SCRIPT_REGISTRATION_UNRESOLVED', '导入的回调缺少唯一注册：' + link.parameter);
    scripts.push({ ...newResource, bindings: entityNames, inputSnapshotId: report.inputSnapshotId, handling: 'reuse_asset_path' });
  }
  const banks = await Promise.all((op.soundEventBanks ?? []).map(({ bank, sourceKind }) => soundBankNames(config, projectId, bank, sourceKind)));
  for (const event of dependencies.soundEvents)
    if (banks.filter(bank => bank.names.includes(event)).length !== 1)
      throw new AppError('IMPORT_DEPENDENCY', '声音事件缺少唯一登记库：' + event);
  const soundBanks = banks.map(({ bank, sha256, names }) => ({
    bank, sha256, events: dependencies.soundEvents.filter(name => names.includes(name)), handling: 'reuse_asset_path',
  }));
  return importResources.parse({ materials, models, scripts, soundBanks });
}
