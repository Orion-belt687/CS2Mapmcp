import { z } from 'zod';
import { query } from './adapter.js';
import { type Config, mapPath } from './config.js';
import { loadEditPlan, readEditReport, verifyEditCandidate } from './map-edit-records.js';
import { AppError } from './schemas.js';

type MapSelection = { projectId: string; mapId: string };

export async function publishedEdit(config: Config, input: MapSelection & { planId: string }, registeredSource?: string) {
  const source = registeredSource ?? await mapPath(config, input.projectId, input.mapId);
  const record = await loadEditPlan(input, source);
  const report = await readEditReport(record);
  if (!report) throw new AppError('CANDIDATE_NOT_READY', '计划尚未发布候选，请先成功调用 map_apply_edit。');
  return {
    source, candidatePath: record.candidatePath, candidateSnapshotId: report.candidateSnapshotId,
    rootSourceSnapshotId: record.plan.baseCandidate?.rootSourceSnapshotId ?? record.plan.snapshotId,
    baseCandidate: record.plan.baseCandidate,
  };
}

export async function resolveCandidate(config: Config, input: MapSelection & { planId: string }, registeredSource?: string) {
  const map = await publishedEdit(config, input, registeredSource);
  await verifyEditCandidate(map.candidatePath, map.candidateSnapshotId);
  return map;
}

export async function queryMap<T extends { snapshotId: string }>(
  config: Config, action: string, selection: MapSelection & { candidatePlanId?: string },
  input: Record<string, unknown>, schema: z.ZodType<T>,
) {
  const { candidatePlanId, projectId, mapId } = selection;
  if (!candidatePlanId) return query(action, await mapPath(config, projectId, mapId), input, schema);
  const map = await resolveCandidate(config, { projectId, mapId, planId: candidatePlanId });
  if (input.snapshotId !== undefined && input.snapshotId !== map.candidateSnapshotId)
    throw new AppError('MAP_CHANGED', 'snapshotId 与指定候选不符，请重新查询该候选。');
  const result = await query(action, map.candidatePath, { ...input, snapshotId: map.candidateSnapshotId }, schema);
  if (result.snapshotId !== map.candidateSnapshotId)
    throw new AppError('CANDIDATE_CHANGED', '查询期间候选内容变化。');
  return { ...result, candidatePlanId };
}
