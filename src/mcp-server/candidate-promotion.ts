import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { runProcess } from './adapter.js';
import { type Config, mapPath, project } from './config.js';
import { checkEditResources } from './connection-edits.js';
import { loadEditPlan, readEditReport, verifyEditCandidate } from './map-edit-records.js';
import { hashFile, noLinks, patchRoot } from './patches.js';
import { checkedImportPaths } from './selection-import.js';
import { AppError, applyInput, guid, mapInput, snapshot } from './schemas.js';
import { initialAddonSnapshot } from './addon-creation.js';

const maximumChainLength = 128;
export const promotionInput = mapInput.extend({ candidatePlanId: guid.describe('最终 map_apply_edit 候选的计划 UUID。预览将返回独立的写回 planId。') });
export const promotionDirectory = (planId: string) => path.join(patchRoot, 'promotions', guid.parse(planId));
const chainItem = z.strictObject({ planId: guid, schemaVersion: z.int().min(1).max(10),
  sourceSnapshotId: snapshot, candidateSnapshotId: snapshot, planHash: snapshot, reportHash: snapshot,
  operations: z.array(z.string()).min(1).max(32) });
const difference = z.strictObject({ schemaVersion: z.literal(1), sourceSnapshotId: snapshot, candidateSnapshotId: snapshot,
  changeCount: z.int().positive(), beforeSha256: snapshot, afterSha256: snapshot,
  addedElements: z.int().nonnegative(), removedElements: z.int().nonnegative(),
  sample: z.array(z.strictObject({ path: z.string(), before: z.string().nullable(), after: z.string().nullable(), valueTruncated: z.boolean() })).max(20),
  truncated: z.boolean(), artifactPath: z.string(), artifactSha256: snapshot });
const promotionRecord = z.strictObject({ kind: z.literal('candidate_promotion'), schemaVersion: z.literal(1),
  ...mapInput.shape, planId: guid, candidatePlanId: guid, sourcePath: z.string(),
  sourceSnapshotId: snapshot, candidateSnapshotId: snapshot,
  chain: z.array(chainItem).min(1).max(maximumChainLength), difference });

async function exists(file: string) {
  await noLinks(file);
  try { await lstat(file); return true; }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
}

async function inspectChain(config: Config, input: z.infer<typeof promotionInput>, source: string) {
  const chain: z.infer<typeof chainItem>[] = [], seen = new Set<string>();
  let planId = input.candidatePlanId, expectedCandidate: string | undefined;
  let rootSnapshot: string | undefined, rootBaseline = '', finalCandidate = '', finalSnapshot = '';
  for (;;) {
    if (seen.has(planId.toLowerCase())) throw new AppError('PLAN_INVALID', '候选链存在循环。');
    if (chain.length >= maximumChainLength) throw new AppError('CANDIDATE_CHAIN_LIMIT', '候选提升最多支持 128 轮，请先提升当前链。');
    seen.add(planId.toLowerCase());
    const record = await loadEditPlan({ ...input, planId }, source);
    const { plan, directory, candidatePath } = record;
    const report = await readEditReport(record);
    if (!report) throw new AppError('CANDIDATE_NOT_READY', '候选链含未发布的计划：' + planId);
    await verifyEditCandidate(candidatePath, report.candidateSnapshotId);
    if (expectedCandidate && report.candidateSnapshotId !== expectedCandidate)
      throw new AppError('CANDIDATE_CHANGED', '候选链中的父快照与子计划不符。');
    const declaredRoot = plan.baseCandidate?.rootSourceSnapshotId ?? plan.snapshotId;
    if (rootSnapshot && declaredRoot !== rootSnapshot) throw new AppError('PLAN_INVALID', '候选链的根源图快照不一致。');
    rootSnapshot = declaredRoot;
    const baseline = path.join(directory, 'baseline.vmap');
    await noLinks(baseline);
    if (await hashFile(baseline) !== plan.snapshotId) throw new AppError('BASELINE_CHANGED', '候选链基准副本已变化：' + planId);
    await checkEditResources(config, plan, baseline);
    if (plan.schemaVersion === 10) await checkedImportPaths(config, plan, source, plan.operation);
    const operations = plan.operation.type === 'compose' ? plan.operation.steps.map(step =>
      'operation' in step ? step.operation.type : step.type) : [plan.operation.type];
    chain.push(chainItem.parse({ planId, schemaVersion: plan.schemaVersion, sourceSnapshotId: plan.snapshotId,
      candidateSnapshotId: report.candidateSnapshotId, planHash: record.planHash,
      reportHash: await hashFile(path.join(directory, 'report.json')), operations }));
    if (chain.length === 1) { finalCandidate = candidatePath; finalSnapshot = report.candidateSnapshotId; }
    rootBaseline = baseline;
    if (!plan.baseCandidate) break;
    planId = plan.baseCandidate.planId;
    expectedCandidate = plan.baseCandidate.snapshotId;
  }
  chain.reverse();
  return { chain, rootSnapshot: rootSnapshot!, rootBaseline, finalCandidate, finalSnapshot };
}

export async function previewCommit(config: Config, input: z.infer<typeof promotionInput>) {
  const source = await mapPath(config, input.projectId, input.mapId);
  const inspected = await inspectChain(config, input, source);
  if (await hashFile(source) !== inspected.rootSnapshot) throw new AppError('MAP_CHANGED', '源图与候选链根快照不一致，不能整体提升。');
  const planId = randomUUID(), directory = promotionDirectory(planId);
  await noLinks(directory);
  await mkdir(directory, { recursive: true });
  const baselinePath = path.join(directory, 'baseline.vmap'), candidatePath = path.join(directory, 'candidate.vmap');
  await copyFile(inspected.rootBaseline, baselinePath, constants.COPYFILE_EXCL);
  await copyFile(inspected.finalCandidate, candidatePath, constants.COPYFILE_EXCL);
  const diff = difference.parse(await runProcess(['commit-preview', '--map', source, '--directory', directory, '--query', JSON.stringify({
    planId, sourceSnapshotId: inspected.rootSnapshot, candidateSnapshotId: inspected.finalSnapshot,
  })], 120000));
  if (diff.sourceSnapshotId !== inspected.rootSnapshot || diff.candidateSnapshotId !== inspected.finalSnapshot ||
      diff.artifactPath !== path.join(directory, 'semantic-diff.json'))
    throw new AppError('ADAPTER_INVALID_OUTPUT', '提升差异报告与请求身份不符。');
  const verified = await inspectChain(config, input, source);
  if (JSON.stringify(verified.chain) !== JSON.stringify(inspected.chain)) throw new AppError('CANDIDATE_CHANGED', '预览期间候选链已变化。');
  if (await hashFile(source) !== inspected.rootSnapshot) throw new AppError('MAP_CHANGED', '预览期间源图已变化。');
  const record = promotionRecord.parse({ kind: 'candidate_promotion', schemaVersion: 1, ...input, planId, sourcePath: source,
    sourceSnapshotId: inspected.rootSnapshot, candidateSnapshotId: inspected.finalSnapshot, chain: inspected.chain, difference: diff });
  await writeFile(path.join(directory, 'plan.tmp'), JSON.stringify(record, null, 2), { flag: 'wx' });
  await rename(path.join(directory, 'plan.tmp'), path.join(directory, 'plan.json'));
  const reuseBaseline = initialAddonSnapshot(project(config, input.projectId), input.mapId) === inspected.rootSnapshot;
  return { ...record, status: 'commit_ready', candidatePath, baselinePath,
    backupPath: reuseBaseline ? baselinePath : path.join(directory, 'commit-backup.vmap'),
    backupMode: reuseBaseline ? 'existing_baseline' : 'new_backup',
    sourceWritesEnabled: project(config, input.projectId).sourceWritesEnabled,
    validation: { structure: 'passed', hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' },
    commitArguments: { projectId: input.projectId, mapId: input.mapId, planId,
      expectedSourceSnapshotId: inspected.rootSnapshot, candidateSnapshotId: inspected.finalSnapshot },
    hint: '审阅整条链及语义差异，取得用户写回授权并确认 Hammer/CS2 已关闭后，在 commitArguments 中补 editorClosed:true 调用 map_commit_candidate。' };
}

export async function readPromotionRecord(input: z.infer<typeof applyInput>, source: string) {
  const directory = promotionDirectory(input.planId), file = path.join(directory, 'plan.json');
  await noLinks(file);
  let record: z.infer<typeof promotionRecord>;
  try { record = promotionRecord.parse(JSON.parse(await readFile(file, 'utf8'))); }
  catch { throw new AppError('PLAN_INVALID', '缺少有效的候选提升预览。'); }
  if (record.planId !== input.planId || record.projectId !== input.projectId || record.mapId !== input.mapId || record.sourcePath !== source ||
      record.chain[0].sourceSnapshotId !== record.sourceSnapshotId || record.chain.at(-1)!.planId !== record.candidatePlanId ||
      record.chain.at(-1)!.candidateSnapshotId !== record.candidateSnapshotId ||
      record.difference.sourceSnapshotId !== record.sourceSnapshotId || record.difference.candidateSnapshotId !== record.candidateSnapshotId ||
      record.difference.artifactPath !== path.join(directory, 'semantic-diff.json'))
    throw new AppError('PLAN_INVALID', '提升预览与当前工程、地图或快照不符。');
  return record;
}

export async function promotionWriteRecord(config: Config, input: z.infer<typeof applyInput>, source: string, committing: boolean) {
  const directory = promotionDirectory(input.planId);
  const record = await readPromotionRecord(input, source);
  // Recovery and successful commit retries depend on the transaction and backup,
  // not on resources or historical candidates that may have changed afterwards.
  if (committing && !await exists(path.join(directory, 'commit.json'))) {
    const inspected = await inspectChain(config, { ...input, candidatePlanId: record.candidatePlanId }, source);
    if (JSON.stringify(inspected.chain) !== JSON.stringify(record.chain)) throw new AppError('CANDIDATE_CHANGED', '候选链在提升预览后发生变化，请重新预览。');
    for (const [name, expected, code] of [
      ['baseline.vmap', record.sourceSnapshotId, 'BASELINE_CHANGED'],
      ['candidate.vmap', record.candidateSnapshotId, 'CANDIDATE_CHANGED'],
      ['semantic-diff.json', record.difference.artifactSha256, 'PLAN_INVALID'],
    ]) {
      const artifact = path.join(directory, name);
      await noLinks(artifact);
      if (await hashFile(artifact) !== expected) throw new AppError(code, '提升预览产物已变化：' + name);
    }
  }
  return { schemaVersion: 1, snapshotId: record.sourceSnapshotId, candidateSnapshotId: record.candidateSnapshotId };
}
