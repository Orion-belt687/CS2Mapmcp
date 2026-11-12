import path from 'node:path';
import { stat } from 'node:fs/promises';
import { z } from 'zod';
import { query } from './adapter.js';
import { graphOutput, analysisProfile } from './binding-schemas.js';
import { project, type Config } from './config.js';
import { hashFile, noLinks } from './patches.js';
import { AppError, guid, snapshot } from './schemas.js';
import { key, within } from './script-project-fs.js';
import { analyzeBindingSources } from './script-projects.js';

const assetName = z.string().max(1024).regex(/^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.vjs$/);
export const assetOperation = z.object({ type: z.literal('set_script_asset'), entityId: guid,
  oldAsset: z.union([z.literal(''), assetName]), newAsset: assetName }).strict();
export const assetPreview = z.object({ schemaVersion: z.literal(2), snapshotId: snapshot,
  operation: assetOperation, targetName: z.string(), propertiesId: guid });
const fileIdentity = z.object({ file: z.string(), sha256: snapshot });
export const scriptResource = z.object({ profileId: z.string(), asset: assetName, content: fileIdentity, compiled: fileIdentity.nullable() });
export const registration = z.object({ name: z.string(), file: z.string(), line: z.number().int().positive(), column: z.number().int().positive() });
const incoming = z.object({ connectionId: guid, sourceEntityId: guid, output: z.string().nullable(),
  input: z.string().nullable(), parameter: z.string().nullable(),
  registration: z.enum(['matched', 'ambiguous', 'not_found_in_scope', 'not_script_input']) });
export const assetEvidence = z.object({ oldResource: scriptResource.nullable(), newResource: scriptResource,
  scriptInputSnapshotId: snapshot, registrations: z.array(registration), unresolvedRegistrations: z.number().int().nonnegative(),
  incoming: z.array(incoming), unresolvedTargetCount: z.number().int().nonnegative() });

type Profile = z.infer<typeof analysisProfile>;
async function identity(file: string) {
  await noLinks(file);
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new AppError('RESOURCE_NOT_SUPPORTED', '脚本资源须为 16 MiB 以内的普通文件。');
    return { file, sha256: await hashFile(file) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function captureResource(root: string, profile: Profile) {
  const asset = assetName.parse(profile.scriptAsset);
  const contentRoot = path.resolve(root, profile.resourceRoot);
  if (!within(root, contentRoot)) throw new AppError('PATH_NOT_ALLOWED', '资源目录越过项目根。');
  const vjs = path.join(contentRoot, asset);
  const sources = (await Promise.all([identity(vjs), identity(vjs.slice(0, -4) + '.js')])).filter(s => s !== null);
  if (sources.length !== 1) throw new AppError('SCRIPT_RESOURCE_INVALID', '登记资源需要唯一存在的 .vjs 或同名 .js 内容文件：' + asset);
  const compiled = profile.scriptArtifactRoot ? await identity(path.join(profile.scriptArtifactRoot, asset + '_c')) : null;
  return { profileId: profile.profileId, asset, content: sources[0], compiled };
}

export async function inspectScriptChange(config: Config, input: { projectId: string; mapId: string; profileId: string },
  edit: z.infer<typeof assetPreview>, map: string) {
  const p = project(config, input.projectId);
  const profiles = p.analysisProfiles.filter(profile => profile.mapId === input.mapId && profile.scriptEntityName === edit.targetName);
  const next = profiles.find(profile => profile.profileId === input.profileId && profile.scriptAsset === edit.operation.newAsset);
  if (!next) throw new AppError('SCRIPT_MAPPING_MISMATCH', '目标资源、实体和地图必须与新脚本分析配置一致。');
  const previous = profiles.filter(profile => profile.scriptAsset === edit.operation.oldAsset);
  if (edit.operation.oldAsset && previous.length !== 1) throw new AppError('SCRIPT_MAPPING_MISMATCH', '旧资源缺少唯一的登记配置。');
  const oldResource = previous.length ? await captureResource(p.rootPath, previous[0]) : null;
  const {newResource, report, callbacks, registrations} = await inspectRegisteredScript(config, p, next);
  const counts = new Map<string, number>();
  for (const r of registrations) counts.set(r.name, (counts.get(r.name) ?? 0) + 1);
  const graph = await query('connections', map, { snapshotId: edit.snapshotId }, graphOutput);
  const edges = graph.connections.filter(c => c.targetEntityIds.includes(edit.operation.entityId));
  return assetEvidence.parse({ oldResource, newResource, scriptInputSnapshotId: report.inputSnapshotId, registrations,
    unresolvedRegistrations: callbacks.length - registrations.length,
    incoming: edges.map(c => {
      const count = counts.get(c.parameter ?? '') ?? 0;
      return { connectionId: c.connectionId, sourceEntityId: c.sourceEntityId, input: c.input, output: c.output, parameter: c.parameter,
        registration: c.input !== 'RunScriptInput' ? 'not_script_input' : count === 1 ? 'matched' : count > 1 ? 'ambiguous' : 'not_found_in_scope' };
    }),
    unresolvedTargetCount: graph.connections.filter(c => c.resolution === 'unresolved').length });
}

export async function inspectRegisteredScript(config: Config, p: ReturnType<typeof project>, next: Profile) {
  const newResource = await captureResource(p.rootPath, next);
  const { report, calls } = await analyzeBindingSources(config, p.projectId, next.scriptProjectId);
  if (report.coverage.status !== 'complete') throw new AppError('SCRIPT_COVERAGE_INCOMPLETE', '新脚本依赖未完整解析。');
  // For a plain JS resource the attached file itself must be the checked entry.
  // Bundled VJS files use the source mapping explicitly registered on the profile.
  if (newResource.content.file.endsWith('.js') && (key(report.entry) !== key(newResource.content.file)
      || !report.inputs.some(f => key(f.file) === key(newResource.content.file) && f.sha256 === newResource.content.sha256)))
    throw new AppError('SCRIPT_MAPPING_MISMATCH', 'JS 资源与检查入口或捕获的内容不符。');
  const callbacks = calls.filter(c => c.method === 'OnScriptInput');
  const registrations = callbacks.filter(c => c.confirmedApi && c.callback && typeof c.name === 'string')
    .map(c => registration.parse({ name: c.name, ...c.evidence }));
  return {newResource, report, callbacks, registrations};
}
