import { mkdir, open, readdir, realpath, link, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { baseline } from './scripts.js';
import { project, workspace, type Config } from './config.js';
import { AppError, id, snapshot } from './schemas.js';

export const captureInput = z.object({ projectId: id }).strict();
export const listInput = z.object({ projectId: id, after: snapshot.optional(), limit: z.number().int().min(1).max(50).default(20) }).strict();
export const readInput = z.object({ projectId: id, baselineId: snapshot, document: z.enum(['declaration', 'tsconfig']).default('declaration'), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(16000).default(8000) }).strict();
const hash = (v: Buffer | string) => createHash('sha256').update(v).digest('hex').toUpperCase();
const recordSchema = z.object({ schemaVersion: z.literal(1), projectId: id,
  baseline: z.object({ baselineId: snapshot, capturedAt: z.string(), declarationPath: z.string(), declarationSha256: snapshot, tsconfigPath: z.string(), tsconfigSha256: snapshot, compilerVersion: z.string() }).strict(),
  sourceKind: z.literal('configured_local_api'), gameBuildId: z.null(), declarationBase64: z.string(), tsconfigBase64: z.string() }).strict();
const root = path.join(workspace, '.local/p3/api');
async function directory(config: Config, projectId: string, create = false) {
  project(config, projectId);
  if (!/^[A-Za-z0-9_-]+$/.test(projectId)) throw new AppError('API_SNAPSHOT_PROJECT_ID', '快照存储的项目 ID 仅支持字母、数字、下划线和短横线。');
  const dir = path.join(root, projectId);
  if (create) await mkdir(dir, { recursive: true });
  try {
    // Reject redirected stores rather than following user-created junctions.
    if ((await realpath(dir)).toLowerCase() !== dir.toLowerCase()) throw new AppError('PATH_NOT_ALLOWED', '快照目录存在路径重定向。');
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return dir;
}
async function load(dir: string, baselineId: string, projectId: string) {
  const file = path.join(dir, `${baselineId}.json`);
  try {
    if ((await realpath(file)).toLowerCase() !== file.toLowerCase()) throw new Error('redirect');
    const h = await open(file, 'r');
    let bytes: Buffer;
    try {
      const b = Buffer.alloc(3 * 1024 * 1024 + 1); let n = 0;
      while (n < b.length) { const r = await h.read(b, n, b.length - n, null); if (!r.bytesRead) break; n += r.bytesRead; }
      if (n > 3 * 1024 * 1024) throw new Error('size');
      bytes = b.subarray(0, n);
    } finally { await h.close(); }
    const r = recordSchema.parse(JSON.parse(bytes.toString('utf8')));
    const declaration = Buffer.from(r.declarationBase64, 'base64'), tsconfig = Buffer.from(r.tsconfigBase64, 'base64');
    if (r.projectId !== projectId || r.baseline.baselineId !== baselineId || hash(declaration) !== r.baseline.declarationSha256 || hash(tsconfig) !== r.baseline.tsconfigSha256 || hash(`${hash(declaration)}:${hash(tsconfig)}`) !== baselineId) throw new Error('hash');
    return { record: r, declaration, tsconfig };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError('API_SNAPSHOT_NOT_FOUND', '快照不存在。');
    throw new AppError('API_SNAPSHOT_INVALID', '快照格式、来源身份或内容哈希校验失败；未覆盖记录。');
  }
}
export async function captureApi(config: Config, input: z.infer<typeof captureInput>) {
  const b = await baseline(config, input.projectId), dir = await directory(config, input.projectId, true);
  const target = path.join(dir, `${b.metadata.baselineId}.json`), temp = path.join(dir, `.pending-${randomUUID()}`);
  let reused = false;
  const record = { schemaVersion: 1, projectId: input.projectId, baseline: b.metadata, sourceKind: 'configured_local_api', gameBuildId: null,
    declarationBase64: b.declarationBytes.toString('base64'), tsconfigBase64: b.tsconfigBytes.toString('base64') };
  const h = await open(temp, 'wx');
  try { await h.writeFile(JSON.stringify(record)); await h.sync(); } finally { await h.close(); }
  try {
    // Publish complete bytes without replacing an existing snapshot, including concurrent captures.
    try { await link(temp, target); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; reused = true; }
  } finally { await unlink(temp); }
  const saved = await load(dir, b.metadata.baselineId, input.projectId);
  return { status: reused ? 'reused' : 'captured', projectId: input.projectId, baseline: saved.record.baseline, sourceKind: saved.record.sourceKind, gameBuildId: null, storagePath: target };
}
export async function listApi(config: Config, input: z.infer<typeof listInput>) {
  const dir = await directory(config, input.projectId);
  let names: string[];
  try { names = await readdir(dir); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; names = []; }
  if (names.length > 10000) throw new AppError('API_SNAPSHOT_LIMIT', '快照目录超过 10000 项，请人工归档。');
  const ids = names.filter(n => /^[A-F0-9]{64}\.json$/.test(n)).map(n => n.slice(0, -5)).sort().filter(n => !input.after || n > input.after);
  const selected = ids.slice(0, input.limit), items = [];
  for (const value of selected) { const s = await load(dir, value, input.projectId); items.push({ baseline: s.record.baseline, sourceKind: s.record.sourceKind, gameBuildId: null }); }
  return { projectId: input.projectId, order: 'baselineId_ascending', items, nextCursor: ids.length > selected.length ? selected.at(-1) : null };
}
export async function readApi(config: Config, input: z.infer<typeof readInput>) {
  const dir = await directory(config, input.projectId), s = await load(dir, input.baselineId, input.projectId);
  const text = s[input.document].toString('utf8');
  return { projectId: input.projectId, baseline: s.record.baseline, sourceKind: s.record.sourceKind, gameBuildId: null, document: input.document,
    offset: input.offset, totalCharacters: text.length, text: text.slice(input.offset, input.offset + input.limit),
    nextOffset: input.offset + input.limit < text.length ? input.offset + input.limit : null, offsetUnit: 'utf16_code_units' };
}

// Internal complete read: callers cannot supply a filesystem path.
export async function loadApiSnapshot(config: Config, projectId: string, baselineId: string) {
  return load(await directory(config, projectId), baselineId, projectId);
}
