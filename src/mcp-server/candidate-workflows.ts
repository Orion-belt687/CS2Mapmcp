import path from 'node:path';
import { mkdir, open, writeFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Config, project, workspace } from './config.js';
import { guid, id, snapshot, AppError } from './schemas.js';
import { textCandidateInput, textSnapshot, textPlan } from './text-schemas.js';
import { createTextCandidate, optionalBytes } from './text-candidates.js';
import { textPath, readTextBytes, decodeText } from './text-files.js';
import { digest, within } from './script-project-fs.js';
import { noLinks } from './patches.js';
import { runProcess } from './adapter.js';
import { compilerWorker } from './script-projects.js';
import { scriptProjectOutput } from './script-project-schemas.js';
import { loadBuild, fileIdentity, safeChild } from './build-storage.js';

export const batchCreateInput = z.object({ projectId: id, files: z.array(textCandidateInput.omit({ projectId: true })).min(2).max(16) }).strict();
export const batchWriteInput = z.object({ projectId: id, batchId: guid, batchSnapshotId: snapshot, editorClosed: z.literal(true) }).strict();
export const candidateCheckInput = z.object({ projectId: id, scriptProjectId: id, planIds: z.array(guid).min(1).max(16), buildId: guid.optional() }).strict();
const batchSchema = z.object({ schemaVersion: z.literal(1), projectId: id, batchId: guid, createdAtUtc: z.string(),
  membershipRequired: z.boolean().default(false),
  members: z.array(z.object({ fileId: id, planId: guid, sourcePath: z.string(), sourceSnapshotId: textSnapshot, candidateSnapshotId: snapshot, diffSha256: snapshot.optional() }).strict()).min(2).max(16) }).strict();
const batchRoot = path.join(workspace, '.local/p2/text-batches');

export async function readCandidate(config: Config, projectId: string, planId: string, requireSource = true) {
  guid.parse(planId); const directory = path.join(workspace, '.local/p2/text', planId);
  const plan = textPlan.parse(JSON.parse((await readTextBytes(path.join(directory, 'plan.json'))).toString('utf8')));
  if (plan.projectId !== projectId || plan.planId !== planId) throw new AppError('CANDIDATE_PROJECT_MISMATCH', '候选不属于请求项目。');
  const source = await textPath(config, projectId, plan.fileId, plan.sourceSnapshotId === 'absent');
  if (source !== plan.sourcePath) throw new AppError('TEXT_PLAN_INVALID', '候选源路径与登记不符。');
  const bytes = await readTextBytes(path.join(directory, `candidate${path.extname(source)}`)); decodeText(bytes);
  if (digest(bytes) !== plan.candidateSnapshotId || plan.sourceSnapshotId !== 'absent' && digest(await readTextBytes(path.join(directory, `baseline${path.extname(source)}`))) !== plan.sourceSnapshotId ||
      digest(await readTextBytes(path.join(directory, 'changes.patch'))) !== plan.diffSha256)
    throw new AppError('CANDIDATE_CHANGED', '候选、原始副本或审阅差异已变化。');
  const current = requireSource ? await optionalBytes(source) : null;
  if (requireSource && (current === null ? 'absent' : digest(current)) !== plan.sourceSnapshotId) throw new AppError('TEXT_CHANGED', '源文件变化，拒绝验证或写入旧候选。');
  return { plan, source, bytes };
}
export async function loadBatch(config: Config, projectId: string, batchId: string, expectedHash?: string, checkMembership = true) {
  project(config, projectId); const directory = path.join(batchRoot, guid.parse(batchId));
  const bytes = await readTextBytes(path.join(directory, 'manifest.json'));
  if (expectedHash && digest(bytes) !== expectedHash) throw new AppError('BATCH_CHANGED', '批次清单哈希已变化。');
  const manifest = batchSchema.parse(JSON.parse(bytes.toString('utf8')));
  if (manifest.projectId !== projectId || manifest.batchId !== batchId) throw new AppError('CANDIDATE_PROJECT_MISMATCH', '批次归属不符。');
  if (new Set(manifest.members.map(m => m.fileId)).size !== manifest.members.length || new Set(manifest.members.map(m => m.planId)).size !== manifest.members.length)
    throw new AppError('BATCH_INVALID', '批次文件或计划重复。');
  for (const member of manifest.members) if (await textPath(config, projectId, member.fileId, member.sourceSnapshotId === 'absent') !== member.sourcePath)
    throw new AppError('BATCH_INVALID', '批次源路径与登记不符。');
  if (manifest.membershipRequired && checkMembership) for (const member of manifest.members) {
    const membership = JSON.parse((await readTextBytes(path.join(workspace, '.local/p2/text', member.planId, 'batch-membership.json'))).toString('utf8'));
    if (membership.batchId !== batchId || membership.batchSnapshotId !== digest(bytes)) throw new AppError('BATCH_CHANGED', '批次成员归属标记变化。');
  }
  return { directory, manifest, batchSnapshotId: digest(bytes) };
}
export async function createBatch(config: Config, input: z.infer<typeof batchCreateInput>) {
  if (new Set(input.files.map(f => f.fileId)).size !== input.files.length) throw new AppError('BATCH_INVALID', '一个批次不能重复修改同一文件。');
  const members = [], reviews = []; let reviewBytes = 0;
  for (const file of input.files) {
    const result = await createTextCandidate(config, { projectId: input.projectId, ...file });
    reviewBytes += Buffer.byteLength(result.diff);
    if (reviewBytes > 128 * 1024) throw new AppError('BATCH_DIFF_LIMIT', '批次审阅差异总量超过 128 KiB。');
    reviews.push({ fileId: file.fileId, planId: result.planId, diff: result.diff, diffSha256: result.diffSha256, diffFormat: result.diffFormat });
    members.push({ fileId: file.fileId, planId: result.planId, sourcePath: result.sourcePath, sourceSnapshotId: result.sourceSnapshotId, candidateSnapshotId: result.candidateSnapshotId, diffSha256: result.diffSha256 });
  }
  for (const member of members) await readCandidate(config, input.projectId, member.planId);
  if (new Set(members.map(m => path.resolve(m.sourcePath).toLowerCase())).size !== members.length)
    throw new AppError('BATCH_INVALID', '批次成员指向重复源文件。');
  const batchId = randomUUID(), directory = path.join(batchRoot, batchId); await noLinks(directory); await mkdir(directory, { recursive: true });
  const manifest = batchSchema.parse({ schemaVersion: 1, projectId: input.projectId, batchId, createdAtUtc: new Date().toISOString(), members, membershipRequired: true });
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2));
  for (const member of members) await writeFile(path.join(workspace, '.local/p2/text', member.planId, 'batch-membership.json'), JSON.stringify({ batchId, batchSnapshotId: digest(bytes) }), { flag: 'wx' });
  await writeFile(path.join(directory, 'manifest.json'), bytes, { flag: 'wx' });
  return { ...manifest, reviews, batchSnapshotId: digest(bytes), status: 'candidate_ready', sourceUnchanged: true, validation: { static: 'not_run', build: 'not_run', gameplay: 'not_run' } };
}
export async function writeBatch(config: Config, action: 'commit' | 'restore' | 'recover', input: z.infer<typeof batchWriteInput>) {
  if (!project(config, input.projectId).textWritesEnabled) throw new AppError('TEXT_WRITES_DISABLED', '项目未开启文本写入。');
  const batch = await loadBatch(config, input.projectId, input.batchId, input.batchSnapshotId, action === 'commit');
  // Commit checks candidate bytes; restore/recover remain possible even if candidate files are later removed.
  if (action === 'commit') for (const m of batch.manifest.members) {
    const { plan } = await readCandidate(config, input.projectId, m.planId, false);
    if (plan.sourceSnapshotId !== m.sourceSnapshotId || plan.candidateSnapshotId !== m.candidateSnapshotId || plan.fileId !== m.fileId || (m.diffSha256 && m.diffSha256 !== plan.diffSha256))
      throw new AppError('BATCH_CHANGED', '批次与成员计划不符。');
  }
  const lockDirectory = path.join(workspace, '.local/p2/text/source-locks'); await noLinks(lockDirectory); await mkdir(lockDirectory, { recursive: true });
  const locks = [path.join(batch.directory, 'operation.lock'), ...batch.manifest.members.flatMap(m => [
    path.join(lockDirectory, `${digest(process.platform === 'win32' ? m.sourcePath.toLowerCase() : m.sourcePath)}.lock`),
    ...(action === 'commit' ? [path.join(workspace, '.local/p2/text', m.planId, 'operation.lock')] : [])])].sort();
  const held = [];
  try {
    for (const file of locks) { await noLinks(file); try { held.push({ file, handle: await open(file, 'wx') }); }
      catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('SOURCE_BUSY', '批次或成员正被操作，或有中断锁；请人工核对。'); throw e; } }
    return z.object({ schemaVersion: z.literal(1), status: z.string(), batchId: guid, files: z.number().int(), reused: z.boolean() }).passthrough()
      .parse(await runProcess([`text-batch-${action}`, '--directory', batch.directory, '--query', JSON.stringify(input)], 30000));
  } finally { for (const { file, handle } of held.reverse()) { await handle.close(); await unlink(file); } }
}
export async function checkCandidates(config: Config, input: z.infer<typeof candidateCheckInput>) {
  const p = project(config, input.projectId), settings = p.scripts?.projects.find(s => s.scriptProjectId === input.scriptProjectId);
  if (!settings) throw new AppError('SCRIPT_PROJECT_NOT_FOUND', '静态检查工程未登记。');
  if (new Set(input.planIds).size !== input.planIds.length) throw new AppError('BATCH_INVALID', '候选计划重复。');
  const candidates = await Promise.all(input.planIds.map(planId => readCandidate(config, input.projectId, planId)));
  if (new Set(candidates.map(v => v.source)).size !== candidates.length) throw new AppError('BATCH_INVALID', '同一源文件有多个候选。');
  const sourceRoot = path.resolve(p.rootPath, settings.sourceRoot);
  for (const c of candidates) if (!within(sourceRoot, c.source) || !/\.(ts|js)$/i.test(c.source) || settings.replacedApiDeclarations.some(v => path.resolve(p.rootPath, v) === c.source))
    throw new AppError('CANDIDATE_CHECK_UNSUPPORTED', '仅检查登记源码根内的 TS/JS 候选，不能替换 API 声明。');
  const overlays = candidates.map(c => ({ file: c.source, text: decodeText(c.bytes).text, sha256: digest(c.bytes), bytes: c.bytes.length, baseline: c.plan.sourceSnapshotId }));
  const report = scriptProjectOutput.parse(await compilerWorker({ config: { configVersion: 1, projects: [p] }, input: { projectId: input.projectId, scriptProjectId: input.scriptProjectId }, overlays }));
  for (const c of candidates) if (!report.coverage.files.some(v => path.resolve(v).toLowerCase() === path.resolve(c.source).toLowerCase())) {
    report.verdict = 'incomplete'; report.coverage.status = 'partial';
    report.coverage.reasons.push({ code: 'CANDIDATE_OUTSIDE_CLOSURE', file: c.source, detail: '候选未进入登记入口依赖闭包，不能报告已检查。' });
  }
  for (const c of candidates) await readCandidate(config, input.projectId, c.plan.planId);
  let build: object | string = 'not_run';
  if (input.buildId) {
    const { directory, record } = await loadBuild(input.buildId);
    const actualPlans = record.candidateBatch?.planIds ?? (record.candidate ? [record.candidate.planId] : []);
    if (record.projectId !== input.projectId || JSON.stringify([...actualPlans].sort()) !== JSON.stringify([...input.planIds].sort()))
      throw new AppError('VALIDATION_BUILD_MISMATCH', '构建不属于当前项目或候选集合。');
    for (const captured of report.inputs) {
      if (!within(p.rootPath, captured.file)) continue;
      const relative = path.relative(p.rootPath, captured.file).replaceAll('\\', '/');
      if (!record.inputs.some(v => v.path.toLowerCase() === relative.toLowerCase() && v.sha256 === captured.sha256))
        throw new AppError('VALIDATION_BUILD_MISMATCH', '静态检查输入与构建快照不同，不能合并验证结论。');
    }
    for (const artifact of record.artifacts) if ((await fileIdentity(await safeChild(path.join(directory, 'work', record.task.outputDirectory), artifact.path))).sha256 !== artifact.sha256)
      throw new AppError('BUILD_ARTIFACT_CHANGED', '合并验证前构建产物发生变化。');
    build = { buildId: input.buildId, state: record.state, verdict: record.validation.build, inputsMatched: true,
      artifactCount: record.artifacts.length, toolSha256: record.executableSha256,
      boundary: 'same_captured_project_inputs_static_checker_and_build_tool_are_distinct' };
  }
  return { projectId: input.projectId, planIds: input.planIds, validation: { static: report, build, gameplay: 'not_run' }, sourceUnchanged: true };
}
