import { z } from 'zod';

export class AppError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
export const id = z.string().min(1).max(128);
export const guid = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
export const snapshot = z.string().regex(/^[A-F0-9]{64}$/);
export const mapInput = z.object({ projectId: id, mapId: id }).strict();
export const candidateQuery = { candidatePlanId: guid.optional().describe('已发布的 map_apply_edit 候选计划 UUID；省略时查询登记源图。') };
export const mapQueryInput = mapInput.extend(candidateQuery);
export const candidateBase = z.strictObject({ planId: guid, snapshotId: snapshot, rootSourceSnapshotId: snapshot });
export const findInput = mapInput.extend({ className: z.string().max(256).optional(), targetName: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).default(20), cursor: z.string().max(8192).optional() });
export const getInput = mapInput.extend({ entityId: guid, snapshotId: snapshot });
const vector = z.tuple([z.number(), z.number(), z.number()]).nullable();
export const entity = z.object({ entityId: guid, className: z.string().nullable(), targetName: z.string().nullable(),
  origin: vector, angles: vector, coordinateSpace: z.literal('local'), parentIds: z.array(guid) });
const base = z.object({ schemaVersion: z.literal(1), snapshotId: snapshot });
export const summaryOutput = base.extend({ header: z.object({ encoding: z.string(), encodingVersion: z.number().int(), format: z.literal('vmap'), formatVersion: z.number().int() }),
  bytes: z.number().int().nonnegative(), elements: z.number().int().nonnegative(), entityCount: z.number().int().nonnegative(),
  entityClasses: z.record(z.string(), z.number().int().nonnegative()), limitations: z.array(z.string()) });
export const findOutput = base.extend({ total: z.number().int().nonnegative(), entities: z.array(entity).max(50), nextCursor: z.string().nullable() });
const attribute = z.object({ type: z.string(), value: z.unknown(), overrideType: z.string().nullable() });
export const getOutput = base.extend({ entity, attributes: z.record(z.string(), attribute), properties: z.record(z.string(), attribute), limitations: z.array(z.string()) });
export const errorOutput = z.object({ status: z.literal('error'), code: z.string(), message: z.string() });

// Homogeneous fixed-length arrays avoid tuple schemas with array-valued "items" in tools/list.
export const patchVector = z.array(z.number()).length(3).refine(v => v.every(n => Number.isFinite(Math.fround(n))), '位置超出 float32 范围');
export const planInput = getInput.extend({ coordinateSpace: z.literal('local'), newOrigin: patchVector });
export const applyInput = mapInput.extend({ planId: z.string().uuid() });
export const previewOutput = z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, entityId: guid,
  className: z.literal('info_player_counterterrorist'), coordinateSpace: z.literal('local'), parentIds: z.array(guid), oldOrigin: patchVector, newOrigin: patchVector });
export const candidateOutput = z.object({ schemaVersion: z.literal(1), status: z.literal('candidate_ready'),
  sourceSnapshotId: snapshot, candidateSnapshotId: snapshot, entityId: guid, origin: patchVector, sourceUnchanged: z.literal(true),
  changes: z.array(z.object({ path: z.string(), before: z.string().nullable(), after: z.string().nullable() })).length(1),
  hammer: z.literal('not_run'), compile: z.literal('not_run'), gameplay: z.literal('not_run') });

export const restoreInput = applyInput.extend({ expectedSourceSnapshotId: snapshot,
  editorClosed: z.literal(true).describe('确认编辑器已关闭，不会有未保存编辑覆盖本次操作。') });
export const commitInput = restoreInput.extend({ candidateSnapshotId: snapshot.describe('待提交候选的当前哈希，必须与生成记录一致。') });
export const sourceWriteOutput = z.object({ schemaVersion: z.literal(1), status: z.enum(['committed', 'restored']),
  planId: guid, sourcePath: z.string(), beforeSnapshotId: snapshot, afterSnapshotId: snapshot,
  backupPath: z.string(), backupSnapshotId: snapshot, editorCheck: z.literal('no_cs2_or_hammer_process'),
  completedAtUtc: z.string() });

