import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { Config, mapPath, project } from './config.js';
import { noLinks, patchRoot, planSchema, reportSchema } from './patches.js';
import { AppError, commitInput, restoreInput, sourceWriteOutput } from './schemas.js';
import { runProcess } from './adapter.js';

import { editWriteRecord } from './connection-edits.js';
import { promotionDirectory, promotionWriteRecord, readPromotionRecord } from './candidate-promotion.js';
import { loadEditPlan, readEditReport } from './map-edit-records.js';
import { initialAddonSnapshot } from './addon-creation.js';

async function patchWriteRecord(input: z.infer<typeof restoreInput>, source: string, directory: string) {
  const planPath = path.join(directory, 'plan.json');
  const reportPath = path.join(directory, 'report.json');
  for (const file of [source, planPath, reportPath]) await noLinks(file);
  let plan: z.infer<typeof planSchema>, report: z.infer<typeof reportSchema>;
  try {
    plan = planSchema.parse(JSON.parse(await readFile(planPath, 'utf8')));
    report = reportSchema.parse(JSON.parse(await readFile(reportPath, 'utf8')));
  } catch { throw new AppError('PLAN_INVALID', '缺少有效计划或候选报告。'); }
  const candidatePath = path.join(directory, 'candidate.vmap');
  const baselinePath = path.join(directory, 'baseline.vmap');
  if (plan.planId !== input.planId || plan.projectId !== input.projectId || plan.mapId !== input.mapId || plan.sourcePath !== source
      || report.planId !== plan.planId || report.projectId !== plan.projectId || report.mapId !== plan.mapId
      || report.sourceSnapshotId !== plan.snapshotId || report.entityId !== plan.entityId
      || report.candidatePath !== candidatePath || report.baselinePath !== baselinePath)
    throw new AppError('PLAN_INVALID', '计划、报告与当前地图身份不一致。');
  return { schemaVersion: 1, snapshotId: plan.snapshotId, candidateSnapshotId: report.candidateSnapshotId };
}

async function resolveWritePlan(input: z.infer<typeof restoreInput>, source: string) {
  const patch = path.join(patchRoot, input.planId);
  const edit = path.join(patchRoot, 'edits', input.planId);
  const promotion = promotionDirectory(input.planId);
  const locations = [
    { kind: 'patch', directory: patch, validate: () => patchWriteRecord(input, source, patch) },
    { kind: 'edit', directory: edit, validate: async () => {
      if (!await readEditReport(await loadEditPlan(input, source)))
        throw new AppError('PLAN_INVALID', '候选报告缺失。');
    } },
    { kind: 'promotion', directory: promotion, validate: () => readPromotionRecord(input, source) },
  ] as const;
  const matches: typeof locations[number][] = [];
  let invalid: AppError | undefined;
  for (const location of locations) {
    try { await lstat(location.directory); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
    await noLinks(location.directory);
    try { await location.validate(); matches.push(location); }
    catch (error) {
      if (!(error instanceof AppError) || !['PLAN_INVALID', 'PLAN_NOT_FOUND'].includes(error.code)) throw error;
      invalid ??= error;
    }
  }
  if (matches.length > 1) throw new AppError('PLAN_CONFLICT', '同一 ID 对应多份有效写回记录，请重新生成计划。');
  if (!matches.length) throw invalid ?? new AppError('PLAN_NOT_FOUND', '未找到已保存的地图编辑计划。');
  return matches[0];
}

// One lock per canonical source, not per plan: two plans cannot replace the same map together.
export async function writeSource(config: Config, action: 'commit' | 'restore', input: z.infer<typeof restoreInput> & { candidateSnapshotId?: string }) {
  (action === 'commit' ? commitInput : restoreInput).parse(input);
  if (!project(config, input.projectId).sourceWritesEnabled)
    throw new AppError('SOURCE_WRITES_DISABLED', '该项目未启用 sourceWritesEnabled，仍可生成候选。');
  const source = await mapPath(config, input.projectId, input.mapId);
  await noLinks(source);
  const { directory, kind } = await resolveWritePlan(input, source);
  const edit = kind === 'edit', promotion = kind === 'promotion';
  const record = promotion ? await promotionWriteRecord(config, input, source, action === 'commit')
    : edit ? await editWriteRecord(config, input, source, action === 'commit')
    : await patchWriteRecord(input, source, directory);
  if (action === 'commit' && input.candidateSnapshotId !== record.candidateSnapshotId)
    throw new AppError('CANDIDATE_CHANGED', '提交的候选哈希与报告不一致。');
  const reuseBaseline = initialAddonSnapshot(project(config, input.projectId), input.mapId) === record.snapshotId;
  const locks = path.join(patchRoot, 'source-locks');
  await noLinks(locks);
  await mkdir(locks, { recursive: true });
  const key = createHash('sha256').update(process.platform === 'win32' ? source.toLowerCase() : source).digest('hex');
  const sourceLock = path.join(locks, `${key}.lock`);
  const planLock = path.join(directory, edit || promotion ? 'source.lock' : 'apply.lock');
  const held: { file: string; handle: Awaited<ReturnType<typeof open>> }[] = [];
  try {
    for (const file of [sourceLock, planLock]) {
      await noLinks(file);
      try { held.push({ file, handle: await open(file, 'wx') }); }
      catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('SOURCE_BUSY', '源图或计划正在操作，或上次执行中断；请检查操作记录。');
        throw e;
      }
    }
    const result = sourceWriteOutput.safeParse(await runProcess([`source-${action}`, '--map', source, '--directory', directory, '--query', JSON.stringify({
      planId: input.planId, editSchemaVersion: edit ? record.schemaVersion : undefined, promotion: promotion || undefined,
      expectedSourceSnapshotId: input.expectedSourceSnapshotId,
      sourceSnapshotId: record.snapshotId, candidateSnapshotId: record.candidateSnapshotId, editorClosed: input.editorClosed,
      reuseBaseline
    })]));
    if (!result.success) throw new AppError('ADAPTER_INVALID_OUTPUT', '写入结果无效；请先检查操作记录，勿盲目重复写入。');
    return { ...result.data, projectId: input.projectId, mapId: input.mapId };
  } finally {
    for (const { file, handle } of held.reverse()) { await handle.close(); await unlink(file); }
  }
}
