import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, open, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { type Config, workspace, project } from './config.js';
import { AppError, sourceWriteOutput } from './schemas.js';
import { digest } from './script-project-fs.js';
import { noLinks } from './patches.js';
import { runProcess } from './adapter.js';
import { textCandidateInput, textCommitInput, textRestoreInput, textSnapshot, textPlan } from './text-schemas.js';
import { textPath, readTextBytes, decodeText, encodeText, normalizeLines } from './text-files.js';

const root = path.join(workspace, '.local/p2/text');
const absent = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';
export async function optionalBytes(file: string) { try { return await readTextBytes(file); } catch (e) { if (absent(e)) return null; throw e; } }
async function requireHash(file: string, expected: string, code: string, message: string) {
  const bytes = await optionalBytes(file);
  if (!bytes || digest(bytes) !== expected) throw new AppError(code, message);
  return bytes;
}
async function gitDiff(directory: string) {
  return new Promise<string>((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !k.toUpperCase().startsWith('GIT_'))) as Record<string, string>;
    const child = spawn('git', ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-ext-diff', '--no-textconv', '--text', '--no-color', '--no-prefix', '--', 'before.txt', 'after.txt'],
      { cwd: directory, shell: false, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = []; let bytes = 0, failure: AppError | undefined;
    const timer = setTimeout(() => { failure = new AppError('TEXT_DIFF_TIMEOUT', 'Git 差异生成超时。'); child.kill(); }, 10000);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (b: Buffer) => {
      bytes += b.length;
      if (bytes > 128 * 1024) { failure = new AppError('TEXT_DIFF_LIMIT', 'Git 差异超过 128 KiB，请缩小修改。'); child.kill(); }
      else if (stream === child.stdout) out.push(b);
    });
    child.once('error', () => { clearTimeout(timer); reject(new AppError('GIT_UNAVAILABLE', '无法启动 Git；候选未完成，不回退为隐藏的全文替换。')); });
    child.once('close', code => { clearTimeout(timer); if (failure) reject(failure);
      else if (code !== 0 && code !== 1) reject(new AppError('TEXT_DIFF_FAILED', `Git 差异生成失败，退出码 ${code}。`));
      else resolve(Buffer.concat(out).toString('utf8')); });
  });
}

export async function createTextCandidate(config: Config, input: z.infer<typeof textCandidateInput>) {
  const creating = input.snapshotId === 'absent';
  if ((input.content === undefined) === (input.edits === undefined) || creating && input.content === undefined)
    throw new AppError('INVALID_ARGUMENT', '新增文件使用 absent 与 content，修改已有文件使用快照与 edits。');
  const source = await textPath(config,input.projectId,input.fileId,creating);
  const original = await optionalBytes(source);
  if ((original === null ? 'absent' : digest(original)) !== input.snapshotId)
    throw new AppError('TEXT_CHANGED', '目标状态与候选前提不符。');
  const bytes = original ?? Buffer.alloc(0);
  const format = decodeText(bytes);
  if (!creating && input.content !== undefined && format.text.length !== 0)
    throw new AppError('INVALID_ARGUMENT', '已有非空文本使用 edits；content 仅用于新增或空文本。');
  const replacements: { start: number; end: number; text: string }[] = [];
  for (const edit of input.edits ?? []) {
    const old = normalizeLines(edit.oldText), next = normalizeLines(edit.newText);
    if (old === next) throw new AppError('TEXT_NO_CHANGE', '替换前后相同。');
    const start = format.normalized.indexOf(old);
    if (start < 0) throw new AppError('TEXT_MATCH_NOT_FOUND', 'oldText 未在原快照中找到，不生成近似匹配。');
    if (format.normalized.indexOf(old, start + 1) !== -1) throw new AppError('TEXT_MATCH_AMBIGUOUS', 'oldText 出现多次，请提供更完整的唯一上下文。');
    const end = start + old.length;
    if (replacements.some(r => start < r.end && end > r.start)) throw new AppError('TEXT_EDITS_OVERLAP', '替换范围重叠。所有位置均以原快照为准。');
    replacements.push({ start, end, text: next });
  }
  let next = input.content !== undefined ? normalizeLines(input.content) : format.normalized;
  for (const r of replacements.sort((a, b) => b.start - a.start)) next = next.slice(0, r.start) + r.text + next.slice(r.end);
  const candidate = encodeText(next, format);
  if (digest(candidate) === input.snapshotId) throw new AppError('TEXT_NO_CHANGE', '最终字节没有变化。');
  const planId = randomUUID(), directory = path.join(root, planId), ext = path.extname(source);
  await noLinks(directory); await mkdir(directory, { recursive: true });
  // Publish plan.json last: incomplete directories can never be submitted.
  if (!creating) await writeFile(path.join(directory, `baseline${ext}`), bytes, { flag: 'wx' });
  await writeFile(path.join(directory, `candidate${ext}`), candidate, { flag: 'wx' });
  await writeFile(path.join(directory, 'before.txt'), format.normalized, { flag: 'wx' });
  await writeFile(path.join(directory, 'after.txt'), next, { flag: 'wx' });
  const diff = await gitDiff(directory);
  const current = await optionalBytes(source);
  if ((current === null ? 'absent' : digest(current)) !== input.snapshotId) throw new AppError('TEXT_CHANGED', '生成差异期间源文件变化；请重新生成候选。');
  await writeFile(path.join(directory, 'changes.patch'), diff, { flag: 'wx' });
  const plan = textPlan.parse({ schemaVersion: 1, status: 'candidate_ready', projectId: input.projectId, fileId: input.fileId, planId,
    sourcePath: source, sourceSnapshotId: input.snapshotId, candidateSnapshotId: digest(candidate), encoding: format.encoding, newline: decodeText(candidate).newline,
    editCount: input.edits?.length ?? 1, diffSha256: digest(diff), createdAtUtc: new Date().toISOString(), validation: { syntax: 'not_run', build: 'not_run', gameplay: 'not_run' } });
  await writeFile(path.join(directory, 'plan.json'), JSON.stringify(plan, null, 2), { flag: 'wx' });
  return { ...plan, candidatePath: path.join(directory, `candidate${ext}`), diffPath: path.join(directory, 'changes.patch'),
    diff, diffFormat: 'git_no_index_utf8_lf_review', sourceUnchanged: true,
    limitations: ['Git diff 基于 UTF-8/LF 审阅副本；不是对原编码文件直接执行的部署命令。', '只生成单文件候选，不自动检查、构建或修改 Git 索引。'] };
}

export async function writeTextSource(config: Config, action: 'commit' | 'restore', input: z.infer<typeof textRestoreInput> & { candidateSnapshotId?: string }) {
  (action === 'commit' ? textCommitInput : textRestoreInput).parse(input);
  if (!project(config, input.projectId).textWritesEnabled) throw new AppError('TEXT_WRITES_DISABLED', '项目未启用 textWritesEnabled；仍可读取并生成候选。');
  const source = await textPath(config, input.projectId, input.fileId, true), directory = path.join(root, input.planId), ext = path.extname(source);
  if (await optionalBytes(path.join(directory, 'batch-membership.json'))) throw new AppError('TEXT_BATCH_MEMBER', '该候选属于多文件批次，请使用批次提交/恢复接口。');
  let plan: z.infer<typeof textPlan>;
  try { plan = textPlan.parse(JSON.parse((await readTextBytes(path.join(directory, 'plan.json'))).toString('utf8'))); }
  catch (e) { if (e instanceof AppError && e.code === 'PATH_NOT_ALLOWED') throw e; throw new AppError('TEXT_PLAN_INVALID', '计划不存在、未完成或格式无效。'); }
  if (plan.projectId !== input.projectId || plan.fileId !== input.fileId || plan.planId !== input.planId || plan.sourcePath !== source)
    throw new AppError('TEXT_PLAN_INVALID', '候选计划与登记文件身份不一致。');
  if (action === 'commit' && input.candidateSnapshotId !== plan.candidateSnapshotId) throw new AppError('CANDIDATE_CHANGED', '候选哈希与请求不符。');
  const locks = path.join(root, 'source-locks'); await noLinks(locks); await mkdir(locks, { recursive: true });
  const sourceKey = digest(process.platform === 'win32' ? source.toLowerCase() : source);
  const held: { file: string; handle: Awaited<ReturnType<typeof open>> }[] = [];
  try {
    for (const file of [path.join(locks, `${sourceKey}.lock`), path.join(directory, 'operation.lock')]) {
      await noLinks(file);
      try { held.push({ file, handle: await open(file, 'wx') }); }
      catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('SOURCE_BUSY', '文件或计划正在操作，或存在中断锁；需人工核对。'); throw e; }
    }
    if (action === 'commit') {
      if (plan.sourceSnapshotId !== 'absent') await requireHash(path.join(directory, `baseline${ext}`), plan.sourceSnapshotId, 'BASELINE_CHANGED', '基准副本丢失或变化。');
      const candidate = await requireHash(path.join(directory, `candidate${ext}`), plan.candidateSnapshotId, 'CANDIDATE_CHANGED', '候选丢失或变化。');
      decodeText(candidate);
      await requireHash(path.join(directory, 'changes.patch'), plan.diffSha256, 'TEXT_DIFF_CHANGED', '审阅差异文件丢失或变化，请重新生成候选。');
    }
    const restored = await optionalBytes(path.join(directory, 'restore.json'));
    if (action === 'commit' && restored) throw new AppError('PLAN_ALREADY_RESTORED', '该候选已恢复，不能重新提交；请生成新候选。');
    const result = sourceWriteOutput.extend({ beforeSnapshotId:textSnapshot, afterSnapshotId:textSnapshot, backupSnapshotId:textSnapshot }).safeParse(await runProcess([`text-${action}`, '--map', source, '--directory', directory, '--query', JSON.stringify({
      planId: plan.planId, expectedSourceSnapshotId: input.expectedSourceSnapshotId, sourceSnapshotId: plan.sourceSnapshotId,
      candidateSnapshotId: plan.candidateSnapshotId, editorClosed: input.editorClosed
    })]));
    if (!result.success) throw new AppError('ADAPTER_INVALID_OUTPUT', '写入结果无效，请核对操作记录。');
    return { ...result.data, projectId: input.projectId, fileId: input.fileId };
  } finally { for (const { file, handle } of held.reverse()) { await handle.close(); await unlink(file); } }
}
