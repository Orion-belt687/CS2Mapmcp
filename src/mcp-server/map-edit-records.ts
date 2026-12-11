import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { hashFile, noLinks, patchRoot } from './patches.js';
import { AppError, candidateBase, candidateOutput, guid, id, mapInput, patchVector, snapshot } from './schemas.js';
import { assetEvidence, assetOperation, assetPreview } from './script-asset-edits.js';
import { digest } from './script-project-fs.js';
import { createEntity, placeModel, updateEntity } from './point-entities.js';
import { createBox, defaultButton } from './extended-points.js';
import { geometryFields, geometryOperation } from './world-geometry.js';
import { wiringOperation, wiringDetails, wiringEvidence } from './wiring-edits.js';
import { batchOperation, batchFields, batchPreview, batchResources } from './batch-edits.js';

export const editDirectory = (planId: string) => path.join(patchRoot, 'edits', guid.parse(planId));
const param = z.string().min(1).max(256).regex(/^[^\x00-\x1F\x7F]+$/);
const operation = z.object({ type: z.literal('update_connection'), sourceEntityId: guid, connectionId: guid,
  oldParam: param, newParam: param }).strict();
const pointOperation = z.object({ type: z.literal('create_point_entity'), className: z.literal('point_script'),
  targetName: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/), coordinateSpace: z.literal('local'), origin: patchVector }).strict();
const pointIds = z.object({ entity: guid, properties: guid, plugs: guid, pin: guid }).strict();
const pointFields = { schemaVersion: z.literal(3), operation: pointOperation, ids: pointIds, worldId: guid,
  nodeId: z.number().int().positive(), referenceId: z.string().regex(/^[1-9][0-9]{0,19}$/) };
export const pointPreview = z.object({ ...pointFields, snapshotId: snapshot, randomSeed: z.number().int().nonnegative() });
const createFields = { ...pointFields, schemaVersion: z.literal(4), operation: createEntity };
export const createPreview = pointPreview.extend(createFields);
const propFields = { ...pointFields, schemaVersion: z.literal(6), operation: placeModel };
export const propPreview = pointPreview.extend(propFields);
const boxFields = { ...pointFields, schemaVersion: z.literal(7), operation: createBox,
  mesh: z.strictObject({ ids: z.array(guid).length(20), nodeId: z.int().positive(), referenceId: pointFields.referenceId }) };
export const boxPreview = pointPreview.extend(boxFields);
const updateFields = { schemaVersion: z.literal(5), operation: updateEntity,
  changes: z.array(candidateOutput.shape.changes.element).min(1) };
export const updatePreview = z.object({ ...updateFields, snapshotId: snapshot });
const editEnvelope = mapInput.extend({ snapshotId: snapshot, profileId: id.optional(),
  baseCandidatePlanId: guid.optional().describe('基于该已发布父候选继续编辑。snapshotId 须为父候选快照。'),
  selectedMaterials: z.array(z.string().regex(/^materials\/(?:[\w-]+\/)*[\w-]+\.vmat$/).max(256)).max(32).optional() });
export const editInput = editEnvelope.extend({
  operation: z.union([operation, assetOperation, pointOperation, createEntity, updateEntity, placeModel, createBox, defaultButton, geometryOperation, wiringOperation, batchOperation]) });

// The SDK parses the public shape before the handler. Retain operation-specific fields for editInput.
export const mapPlanEditInput = editEnvelope.extend({
  operation: z.looseObject({
    type: z.string().describe('操作名和完整参数见 map_edit_catalog 的 operationType 查询。'),
    steps: z.array(z.looseObject({})).optional().describe('compose 使用。通用批量步骤为 {operation, alias?}，固定接线步骤的外形见 compose 目录。'),
  }),
});
export const preview = z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, operation, sourceName: z.string().nullable(),
  output: z.literal('OnPressed'), targetEntityId: guid, targetName: z.string(), scriptAsset: z.string(), input: z.literal('RunScriptInput') });
export const location = z.object({ file: z.string(), line: z.number().int().positive(), column: z.number().int().positive() });
const planIdentity = { planId: z.string().uuid(), projectId: id, mapId: id, profileId: id, sourcePath: z.string(), baseCandidate: candidateBase.optional() };
export const connectionPlan = preview.extend({ ...planIdentity,
  scriptInputSnapshotId: snapshot, oldRegistration: location, newRegistration: location }).strict();
export const assetPlan = assetPreview.extend({ ...planIdentity, assets: assetEvidence }).strict();
const pointIdentity = { ...mapInput.shape, planId: planIdentity.planId, sourcePath: planIdentity.sourcePath,
  environmentResources: z.record(z.string(), snapshot).optional(), baseCandidate: candidateBase.optional() };
export const pointPlan = pointPreview.extend(pointIdentity).strict();
export const createPlan = createPreview.extend(pointIdentity).strict();
export const updatePlan = updatePreview.extend(pointIdentity).strict();
export const propPlan = propPreview.extend({ ...pointIdentity, modelSha256: snapshot }).strict();
export const boxPlan = boxPreview.extend(pointIdentity).strict();
export const geometryPreview = z.object({ ...geometryFields, snapshotId: snapshot });
const materialEvidence = z.record(z.string(), snapshot).optional();
export const geometryPlan = geometryPreview.extend({ ...pointIdentity, materialHashes: materialEvidence }).strict();
const wiringFields = { schemaVersion: z.literal(9), operation: wiringOperation, details: wiringDetails.extend({point: pointPreview.nullable()}) };
export const wiringPreview = z.object({ ...wiringFields, snapshotId: snapshot });
export const wiringPlan = wiringPreview.extend({ ...pointIdentity, profileId: id.optional(), script: wiringEvidence.nullable() }).strict();
export const batchPlan = batchPreview.extend({ ...pointIdentity, profileId: id.optional(), resources: batchResources, materialHashes: materialEvidence }).strict();
export const planRecord = z.discriminatedUnion('schemaVersion', [connectionPlan, assetPlan, pointPlan, createPlan, updatePlan, propPlan, boxPlan, geometryPlan, wiringPlan, batchPlan]);
const resultBase = candidateOutput.omit({ origin: true, entityId: true });
export const candidate = z.discriminatedUnion('schemaVersion', [resultBase.extend({ operation }),
  resultBase.extend({ schemaVersion: z.literal(2), operation: assetOperation }),
  resultBase.omit({ changes: true }).extend({ ...pointFields, changeCount: z.number().int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...createFields, changeCount: z.number().int().positive() }),
  resultBase.extend(updateFields),
  resultBase.omit({ changes: true }).extend({ ...propFields, changeCount: z.number().int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...boxFields, changeCount: z.number().int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...geometryFields, changeCount: z.int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...wiringFields, changeCount: z.int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...batchFields, changeCount: z.int().positive() })]);
export const reportRecord = z.intersection(candidate, z.object({ planHash: snapshot, planId: z.string().uuid(), candidatePath: z.string(), baseCandidate: candidateBase.optional() }));


export type EditPlan = z.infer<typeof planRecord>;
type MapPlanIdentity = { projectId: string; mapId: string; planId: string };

async function readOptional(file: string) {
  await noLinks(file);
  try { return await readFile(file, 'utf8'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
}

function readRecord<T>(raw: string, schema: z.ZodType<T>, message: string): T {
  try { return schema.parse(JSON.parse(raw)); }
  catch { throw new AppError('PLAN_INVALID', message); }
}

export async function loadEditPlan(input: MapPlanIdentity, registeredSource: string) {
  const directory = editDirectory(input.planId);
  const raw = await readOptional(path.join(directory, 'plan.json'));
  if (raw === null) throw new AppError('PLAN_NOT_FOUND', '未找到已保存的地图编辑计划。');
  const plan = readRecord(raw, planRecord, '地图编辑计划格式或版本无效。');
  if (plan.planId !== input.planId || plan.projectId !== input.projectId || plan.mapId !== input.mapId || plan.sourcePath !== registeredSource)
    throw new AppError('PLAN_INVALID', `计划 ${input.planId} 登记于 ${plan.projectId}/${plan.mapId}，请求为 ${input.projectId}/${input.mapId}；请核对地图和源路径。`);
  if (plan.baseCandidate && (plan.baseCandidate.planId === plan.planId || plan.baseCandidate.snapshotId !== plan.snapshotId))
    throw new AppError('PLAN_INVALID', '计划的父候选身份或基准快照不符。');
  return { plan, planHash: digest(raw), directory, candidatePath: path.join(directory, 'candidate.vmap') };
}

export async function readEditReport(record: Awaited<ReturnType<typeof loadEditPlan>>) {
  const raw = await readOptional(path.join(record.directory, 'report.json'));
  if (raw === null) return null;
  const report = readRecord(raw, reportRecord, '候选报告格式或版本无效。');
  checkReport(record.plan, report, record.planHash, record.candidatePath);
  return report;
}

export async function verifyEditCandidate(candidatePath: string, expectedSnapshotId: string) {
  await noLinks(candidatePath);
  let current: string;
  try { current = await hashFile(candidatePath); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT')
      throw new AppError('CANDIDATE_CHANGED', '候选文件已缺失。');
    throw e;
  }
  if (current !== expectedSnapshotId) throw new AppError('CANDIDATE_CHANGED', '候选内容已变化。');
}

export function checkReport(plan: EditPlan, report: z.infer<typeof reportRecord>, planHash: string, candidatePath: string) {
  if (report.schemaVersion !== plan.schemaVersion || report.planHash !== planHash || report.planId !== plan.planId || report.candidatePath !== candidatePath
      || JSON.stringify(report.baseCandidate) !== JSON.stringify(plan.baseCandidate)
      || report.sourceSnapshotId !== plan.snapshotId || JSON.stringify(report.operation) !== JSON.stringify(plan.operation))
    throw new AppError('PLAN_INVALID', '候选报告与计划不符。');
  if ('worldId' in plan && (report.schemaVersion !== plan.schemaVersion || JSON.stringify(report.ids) !== JSON.stringify(plan.ids)
      || report.worldId !== plan.worldId || report.nodeId !== plan.nodeId || report.referenceId !== plan.referenceId))
    throw new AppError('PLAN_INVALID', '新增实体身份与报告不符。');
  if (plan.schemaVersion === 7 && (report.schemaVersion !== 7 || JSON.stringify(report.mesh) !== JSON.stringify(plan.mesh)))
    throw new AppError('PLAN_INVALID', '体积网格身份与报告不符。');
  if (plan.schemaVersion === 8 && (report.schemaVersion !== 8 || report.rootId !== plan.rootId
      || report.parentId !== plan.parentId || report.seed !== plan.seed || report.originalInstanceId !== plan.originalInstanceId || report.targetMemberCount !== plan.targetMemberCount
      || JSON.stringify(report.memberIds) !== JSON.stringify(plan.memberIds)
      || JSON.stringify(report.targetMemberIds) !== JSON.stringify(plan.targetMemberIds)
      || JSON.stringify(report.wedges) !== JSON.stringify(plan.wedges)
      || JSON.stringify(report.stairs) !== JSON.stringify(plan.stairs)
      || JSON.stringify(report.face) !== JSON.stringify(plan.face)))
    throw new AppError('PLAN_INVALID', '世界几何或组合件身份与报告不符。');
  if (plan.schemaVersion === 9 && (report.schemaVersion !== 9 || JSON.stringify(report.details) !== JSON.stringify(plan.details)))
    throw new AppError('PLAN_INVALID', '组合候选身份与计划不符。');
  if (plan.schemaVersion === 5 && (report.schemaVersion !== 5 || JSON.stringify(report.changes) !== JSON.stringify(plan.changes)))
    throw new AppError('PLAN_INVALID', '实体字段差异与报告不符。');
  if (plan.schemaVersion === 10 && (report.schemaVersion !== 10 || JSON.stringify(plan.steps) !== JSON.stringify(report.steps)
      || JSON.stringify(plan.aliases) !== JSON.stringify(report.aliases))) throw new AppError('PLAN_INVALID', '批量操作身份与报告不符。');
}
