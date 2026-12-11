import { z } from 'zod';
import { AppError, guid, patchVector, snapshot } from './schemas.js';
import { project, type Config } from './config.js';
import { inspectRegisteredScript, assetOperation, scriptResource, registration } from './script-asset-edits.js';

const name = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const connection = { sourceEntityId: guid, parameter: z.string().min(1).max(256).regex(/^[^\x00-\x1F\x7F]+$/) };
const existing = { ...connection, connectionId: guid, oldTargetName: name };
const add = z.strictObject({ type: z.literal('add_connection'), ...connection, targetEntityId: guid });
const remove = z.strictObject({ type: z.literal('remove_connection'), ...existing });
const retarget = z.strictObject({ type: z.literal('retarget_connection'), ...existing, targetEntityId: guid });
const create = z.strictObject({ type: z.literal('create_point_entity'), alias: name, targetName: name, origin: patchVector });
const mount = z.strictObject({ type: z.literal('set_script_asset'), entityAlias: name, newAsset: assetOperation.shape.newAsset });
const composedEdge = z.union([add.omit({ targetEntityId: true }).extend({ targetAlias: name }),
  retarget.omit({ targetEntityId: true }).extend({ targetAlias: name })]);
const steps = z.array(z.union([create, mount, composedEdge])).length(3)
  .refine(value => create.safeParse(value[0]).success && mount.safeParse(value[1]).success
    && composedEdge.safeParse(value[2]).success, 'steps 必须依次为创建节点、挂载脚本、新增或改接连接')
  .describe('Exactly three ordered steps: create_point_entity, set_script_asset, then add_connection or retarget_connection.');
const compose = z.strictObject({ type: z.literal('compose'), steps });
export const wiringOperation = z.discriminatedUnion('type', [add, remove, retarget, compose]);
export const wiringDetails = z.object({ sourceEntityId: guid, connectionId: guid, oldTargetId: guid.nullable(), oldTargetName: name.nullable(),
  targetEntityId: guid.nullable(), targetName: name.nullable(), scriptAsset: assetOperation.shape.newAsset.nullable(),
  parameter: connection.parameter, outgoingBefore: z.int().nonnegative(), outgoingAfter: z.int().nonnegative(), existingIncoming: z.array(guid) });

export const wiringEvidence = scriptResource.extend({ scriptInputSnapshotId: snapshot, registration });
export async function checkWiringScript(config: Config, input: { projectId: string; mapId: string; profileId?: string },
  details: z.infer<typeof wiringDetails>) {
  if (!details.targetEntityId) return null;
  const p = project(config, input.projectId);
  const profiles = p.analysisProfiles.filter(v => v.mapId === input.mapId && v.scriptAsset === details.scriptAsset
    && (!input.profileId || v.profileId === input.profileId));
  if (profiles.length !== 1) throw new AppError('SCRIPT_MAPPING_MISMATCH', '目标挂载资源须匹配当前地图唯一的登记配置，可用 profileId 指定。');
  const { newResource, report, registrations } = await inspectRegisteredScript(config, p, profiles[0]);
  const matches = registrations.filter(r => r.name === details.parameter);
  if (matches.length !== 1) throw new AppError('SCRIPT_REGISTRATION_UNRESOLVED', '目标脚本中没有唯一的直接字面量注册：' + details.parameter);
  return wiringEvidence.parse({ ...newResource, scriptInputSnapshotId: report.inputSnapshotId, registration: matches[0] });
}
