import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { runProcess } from './adapter.js';
import { Config, mapPath, project } from './config.js';
import { hashFile, noLinks, patchRoot } from './patches.js';
import { AppError, applyInput, candidateOutput, guid, id, mapInput, snapshot } from './schemas.js';
import { analyzeBindingSources } from './script-projects.js';
import { assetEvidence, assetOperation, assetPreview, inspectScriptChange } from './script-asset-edits.js';
import { digest } from './script-project-fs.js';

const root = path.join(patchRoot, 'edits');
const param = z.string().min(1).max(256).regex(/^[^\x00-\x1F\x7F]+$/);
const operation = z.object({ type: z.literal('update_connection'), sourceEntityId: guid, connectionId: guid,
  oldParam: param, newParam: param }).strict();
export const editInput = mapInput.extend({ snapshotId: snapshot, profileId: id,
  operation: z.discriminatedUnion('type', [operation, assetOperation]) });
const preview = z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, operation, sourceName: z.string().nullable(),
  output: z.literal('OnPressed'), targetEntityId: guid, targetName: z.string(), scriptAsset: z.string(), input: z.literal('RunScriptInput') });
const location = z.object({ file: z.string(), line: z.number().int().positive(), column: z.number().int().positive() });
const planIdentity = { planId: z.string().uuid(), projectId: id, mapId: id, profileId: id, sourcePath: z.string() };
const connectionPlan = preview.extend({ ...planIdentity,
  scriptInputSnapshotId: snapshot, oldRegistration: location, newRegistration: location }).strict();
const assetPlan = assetPreview.extend({ ...planIdentity, assets: assetEvidence }).strict();
const planRecord = z.discriminatedUnion('schemaVersion', [connectionPlan, assetPlan]);
const resultBase = candidateOutput.omit({ origin: true, entityId: true });
const candidate = z.discriminatedUnion('schemaVersion', [resultBase.extend({ operation }),
  resultBase.extend({ schemaVersion: z.literal(2), operation: assetOperation })]);
const reportRecord = z.intersection(candidate, z.object({ planHash: snapshot, planId: z.string().uuid(), candidatePath: z.string() }));

async function registrationEvidence(config: Config, input: { projectId: string; profileId: string; mapId: string }, target: z.infer<typeof preview>) {
  const profile = project(config, input.projectId).analysisProfiles.find(p => p.profileId === input.profileId);
  if (!profile || profile.mapId !== input.mapId || profile.scriptEntityName !== target.targetName || profile.scriptAsset !== target.scriptAsset)
    throw new AppError('SCRIPT_MAPPING_MISMATCH', '分析配置与地图、目标名称或 cs_script 不符。');
  const { report, calls } = await analyzeBindingSources(config, input.projectId, profile.scriptProjectId);
  if (report.coverage.status !== 'complete') throw new AppError('SCRIPT_COVERAGE_INCOMPLETE', '登记源码依赖未完整解析。');
  const registrations = calls.filter(c => c.method === 'OnScriptInput' && c.confirmedApi && c.callback);
  function unique(name: string) {
    const matches = registrations.filter(c => c.name === name);
    if (matches.length !== 1) throw new AppError('SCRIPT_REGISTRATION_UNRESOLVED', '回调 ' + name + ' 缺少唯一的直接字面量注册。');
    return location.parse(matches[0].evidence);
  }
  return { scriptInputSnapshotId: report.inputSnapshotId, oldRegistration: unique(target.operation.oldParam), newRegistration: unique(target.operation.newParam) };
}

function invoke(action: 'edit-plan' | 'edit-apply', source: string, directory: string, input: unknown) {
  return runProcess([action, '--map', source, '--directory', directory, '--query', JSON.stringify(input)]);
}
export async function planEdit(config: Config, input: z.infer<typeof editInput>) {
  const sourcePath = await mapPath(config, input.projectId, input.mapId);
  const planId = randomUUID(), directory = path.join(root, planId);
  await noLinks(directory);
  await mkdir(root, { recursive: true });
  await mkdir(directory);
  const raw = await invoke('edit-plan', sourcePath, directory, input);
  const identity = { projectId: input.projectId, mapId: input.mapId, profileId: input.profileId, sourcePath, planId };
  let plan: z.infer<typeof planRecord>;
  if (input.operation.type === 'set_script_asset') {
    const edit = assetPreview.parse(raw);
    const assets = await inspectScriptChange(config, input, edit, path.join(directory, 'baseline.vmap'));
    plan = assetPlan.parse({ ...edit, ...identity, assets });
  } else {
    const edit = preview.parse(raw);
    const evidence = await registrationEvidence(config, input, edit);
    plan = connectionPlan.parse({ ...edit, ...identity, ...evidence });
  }
  await writeFile(path.join(directory, 'plan.json'), JSON.stringify(plan, null, 2), { flag: 'wx' });
  const { sourcePath: _, ...visible } = plan;
  return { ...visible, status: 'planned', allowedField: plan.schemaVersion === 2 ? 'cs_script' : 'overrideParam' };
}

async function readOptional(file: string) {
  await noLinks(file);
  try { return await readFile(file, 'utf8'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
}
export async function applyEdit(config: Config, input: z.infer<typeof applyInput>) {
  const source = await mapPath(config, input.projectId, input.mapId);
  const directory = path.join(root, input.planId), candidatePath = path.join(directory, 'candidate.vmap');
  const reportPath = path.join(directory, 'report.json');
  const raw = await readOptional(path.join(directory, 'plan.json'));
  if (!raw) throw new AppError('PLAN_NOT_FOUND', '未找到已完成的连接编辑计划。');
  const plan = planRecord.parse(JSON.parse(raw)), planHash = digest(raw);
  if (plan.projectId !== input.projectId || plan.mapId !== input.mapId || plan.planId !== input.planId || plan.sourcePath !== source)
    throw new AppError('PLAN_INVALID', '计划与项目、地图或源路径不匹配。');
  if (await hashFile(source) !== plan.snapshotId) throw new AppError('MAP_CHANGED', '源图已变化，请重新生成计划。');
  const previous = await readOptional(reportPath);
  if (previous !== null) {
    const report = reportRecord.parse(JSON.parse(previous));
    await noLinks(candidatePath);
    if (report.planHash !== planHash || report.planId !== plan.planId || report.candidatePath !== candidatePath
        || report.sourceSnapshotId !== plan.snapshotId || JSON.stringify(report.operation) !== JSON.stringify(plan.operation))
      throw new AppError('PLAN_INVALID', '候选报告与计划不符。');
    if (await hashFile(candidatePath) !== report.candidateSnapshotId) throw new AppError('CANDIDATE_CHANGED', '候选内容已变化。');
    return report;
  }
  if (plan.schemaVersion === 2) {
    const evidence = await inspectScriptChange(config, plan, plan, source);
    if (JSON.stringify(evidence) !== JSON.stringify(plan.assets))
      throw new AppError('SCRIPT_CHANGED', '脚本资源、产物或源码注册与计划不符。');
  } else {
    const evidence = await registrationEvidence(config, plan, plan);
    if (evidence.scriptInputSnapshotId !== plan.scriptInputSnapshotId)
      throw new AppError('SCRIPT_CHANGED', '登记源码快照已变化，请重新生成计划。');
  }
  // Exclusive claim stays on disk. A crash never causes a partial candidate to be reused.
  try { await mkdir(path.join(directory, 'apply.lock')); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('PLAN_BUSY', '计划正在生成候选或已中断。请稍后重试或重新生成计划。'); throw e; }
  const result = candidate.parse(await invoke('edit-apply', source, directory, plan));
  if (result.schemaVersion !== plan.schemaVersion || JSON.stringify(result.operation) !== JSON.stringify(plan.operation))
    throw new AppError('PLAN_INVALID', '候选操作与计划不符。');
  const report = reportRecord.parse({ ...result, planId: plan.planId, planHash, candidatePath });
  const temporary = path.join(directory, 'report.tmp');
  await writeFile(temporary, JSON.stringify(report, null, 2), { flag: 'wx' });
  await rename(temporary, reportPath);
  return report;
}
