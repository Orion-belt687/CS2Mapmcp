import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { Config, mapPath, workspace } from './config.js';
import { runProcess } from './adapter.js';
import { AppError, applyInput, candidateOutput, planInput, previewOutput } from './schemas.js';

export const patchRoot = path.join(workspace, '.local/p2');
const root = patchRoot;
export const planSchema = previewOutput.extend({ projectId: z.string(), mapId: z.string(), sourcePath: z.string(), planId: z.string().uuid(), status: z.literal('planned') }).strict();
export const reportSchema = candidateOutput.extend({ projectId: z.string(), mapId: z.string(), planId: z.string().uuid(), candidatePath: z.string(), baselinePath: z.string() }).strict();
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT';
export async function hashFile(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex').toUpperCase();
}
export async function noLinks(file: string) {
  for (let current = path.resolve(file);;) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new AppError('PATH_NOT_ALLOWED', '操作路径不能包含链接。'); }
    catch (e) { if (!missing(e)) throw e; }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}
async function exists(file: string) {
  try { await lstat(file); return true; } catch (e) { if (missing(e)) return false; throw e; }
}
async function invoke<T>(action: string, source: string, directory: string, input: unknown, schema: z.ZodType<T>) {
  const parsed = schema.safeParse(await runProcess([action, '--map', source, '--directory', directory, '--query', JSON.stringify(input)]));
  if (!parsed.success) throw new AppError('ADAPTER_INVALID_OUTPUT', '修改结果不符合接口约定。');
  return parsed.data;
}
export async function planPatch(config: Config, input: z.infer<typeof planInput>) {
  const sourcePath = await mapPath(config, input.projectId, input.mapId);
  const planId = randomUUID();
  const directory = path.join(root, planId);
  await noLinks(directory);
  await mkdir(root, { recursive: true });
  await mkdir(directory);
  try {
    const preview = await invoke('patch-plan', sourcePath, directory, input, previewOutput);
    const plan = planSchema.parse({ ...preview, projectId: input.projectId, mapId: input.mapId, sourcePath, planId, status: 'planned' });
    await writeFile(path.join(directory, 'plan.json'), JSON.stringify(plan, null, 2), { flag: 'wx' });
    const { sourcePath: _, ...result } = plan;
    return { ...result, limitations: ['仅修改 root.world 的直接 CT 子实体的局部 origin。', '应用只生成候选，不覆盖源图。'] };
  } catch (e) {
    await writeFile(path.join(directory, 'failure.json'), JSON.stringify({ status: 'failed', message: e instanceof Error ? e.message : String(e) }), { flag: 'wx' });
    throw e;
  }
}
export async function applyPatch(config: Config, input: z.infer<typeof applyInput>) {
  const source = await mapPath(config, input.projectId, input.mapId);
  const directory = path.join(root, input.planId);
  const planPath = path.join(directory, 'plan.json');
  const baselinePath = path.join(directory, 'baseline.vmap');
  const candidatePath = path.join(directory, 'candidate.vmap');
  const reportPath = path.join(directory, 'report.json');
  const lockPath = path.join(directory, 'apply.lock');
  const failurePath = path.join(directory, 'failure.json');
  for (const file of [planPath, baselinePath, candidatePath, reportPath, lockPath, failurePath, path.join(directory, 'report.tmp')]) await noLinks(file);
  if (!await exists(planPath)) throw new AppError('PLAN_NOT_FOUND', '计划不存在或未生成完成。');
  let plan: z.infer<typeof planSchema>;
  try { plan = planSchema.parse(JSON.parse(await readFile(planPath, 'utf8'))); }
  catch { throw new AppError('PLAN_INVALID', '计划文件无效。'); }
  if (plan.planId !== input.planId || plan.projectId !== input.projectId || plan.mapId !== input.mapId || plan.sourcePath !== source)
    throw new AppError('PLAN_INVALID', '计划与项目、地图或源路径不匹配。');
  let lock;
  try { lock = await open(lockPath, 'wx'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('PLAN_BUSY', '计划正在执行或上次执行中断，请使用新计划。'); throw e; }
  try {
    if (await exists(reportPath)) {
      const report = reportSchema.parse(JSON.parse(await readFile(reportPath, 'utf8')));
      if (report.planId !== plan.planId || report.projectId !== plan.projectId || report.mapId !== plan.mapId
          || report.sourceSnapshotId !== plan.snapshotId || report.entityId !== plan.entityId
          || report.candidatePath !== candidatePath || report.baselinePath !== baselinePath)
        throw new AppError('PLAN_INVALID', '结果记录与计划不符。');
      if (!await exists(candidatePath) || await hashFile(candidatePath) !== report.candidateSnapshotId)
        throw new AppError('CANDIDATE_CHANGED', '已生成的候选丢失或被修改。');
      // A completed operation is historical: retry returns its original result without reapplying.
      return report;
    }
    if (await exists(candidatePath) || await exists(failurePath)) throw new AppError('PLAN_INCOMPLETE', '上次执行未完成，请重新生成计划。');
    if (!await exists(baselinePath) || await hashFile(baselinePath) !== plan.snapshotId) throw new AppError('BASELINE_CHANGED', '基准副本与计划不符。');
    if (await hashFile(source) !== plan.snapshotId) throw new AppError('MAP_CHANGED', '源图已变化，请重新生成计划。');
    try {
      const candidate = await invoke('patch-apply', source, directory, plan, candidateOutput);
      const report = reportSchema.parse({ ...candidate, projectId: plan.projectId, mapId: plan.mapId, planId: plan.planId, baselinePath, candidatePath });
      const temp = path.join(directory, 'report.tmp');
      await writeFile(temp, JSON.stringify(report, null, 2), { flag: 'wx' });
      await rename(temp, reportPath);
      return report;
    } catch (e) {
      await writeFile(failurePath, JSON.stringify({ status: 'failed', message: e instanceof Error ? e.message : String(e) }), { flag: 'wx' });
      throw e;
    }
  } finally { await lock.close(); await unlink(lockPath); }
}
