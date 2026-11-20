import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { type Config, project } from './config.js';
import { noLinks } from './patches.js';
import { digest, within } from './script-project-fs.js';
import { AppError } from './schemas.js';

export const textMaxBytes = 256 * 1024;
export async function textPath(config: Config, projectId: string, fileId: string, allowAbsent = false) {
  const p = project(config, projectId), configured = p.textFiles.find(f => f.fileId === fileId);
  if (!configured) throw new AppError('TEXT_FILE_NOT_CONFIGURED', '文本文件未登记；工具不接受任意路径。');
  const root = await realpath(p.rootPath), requested = path.resolve(root, configured.path);
  if (!within(root, requested)) throw new AppError('PATH_NOT_ALLOWED', '文本文件越过工程根目录。');
  await noLinks(requested);
  let actual: string;
  try { actual = await realpath(requested); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    if (!allowAbsent) throw new AppError('TEXT_FILE_NOT_FOUND', '登记的文本文件不存在。');
    actual = path.join(await realpath(path.dirname(requested)),path.basename(requested));
  }
  if (!within(root, actual)) throw new AppError('PATH_NOT_ALLOWED', '文本文件真实路径越界。');
  return actual;
}
export async function readTextBytes(file: string, maximum = textMaxBytes) {
  await noLinks(file);
  const h = await open(file, 'r');
  try {
    const before = await h.stat({ bigint: true });
    if (!before.isFile()) throw new AppError('PATH_NOT_ALLOWED', '输入必须为普通文件。');
    if (before.size > BigInt(maximum)) throw new AppError('TEXT_INPUT_LIMIT', '文本或记录超过大小限制。');
    const b = Buffer.alloc(Number(before.size) + 1); let n = 0;
    while (n < b.length) { const r = await h.read(b, n, b.length - n, null); if (!r.bytesRead) break; n += r.bytesRead; }
    const after = await h.stat({ bigint: true });
    if (BigInt(n) !== before.size || before.size !== after.size || before.mtimeNs !== after.mtimeNs)
      throw new AppError('TEXT_CHANGED', '读取期间文件变化，请重新读取。');
    return b.subarray(0, n);
  } finally { await h.close(); }
}
export type TextFormat = { encoding: 'utf8' | 'utf8_bom' | 'utf16le_bom'; newline: 'lf' | 'crlf' | 'none' };
export function decodeText(bytes: Buffer): TextFormat & { text: string; normalized: string } {
  const encoding = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 'utf8_bom'
    : bytes.subarray(0, 2).equals(Buffer.from([0xff, 0xfe])) ? 'utf16le_bom' : 'utf8';
  const offset = encoding === 'utf8_bom' ? 3 : encoding === 'utf16le_bom' ? 2 : 0;
  let text: string;
  try { text = new TextDecoder(encoding === 'utf16le_bom' ? 'utf-16le' : 'utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(offset)); }
  catch { throw new AppError('TEXT_ENCODING_UNSUPPORTED', '仅支持有效 UTF-8（可带 BOM）或带 BOM 的 UTF-16LE。'); }
  if (text.includes('\0')) throw new AppError('TEXT_ENCODING_UNSUPPORTED', '文本含 NUL，拒绝作为源码处理。');
  const normalized = normalizeLines(text);
  const crlf = text.includes('\r\n'), lf = /(?<!\r)\n/.test(text);
  if (crlf && lf) throw new AppError('TEXT_NEWLINE_UNSUPPORTED', '首版拒绝混合 LF/CRLF，避免隐式重写换行。');
  return { encoding, newline: crlf ? 'crlf' : lf ? 'lf' : 'none', text, normalized };
}
export function normalizeLines(text: string) {
  if (/\r(?!\n)/.test(text) || text.includes('\0') || Buffer.from(text, 'utf8').toString('utf8') !== text)
    throw new AppError('TEXT_ENCODING_UNSUPPORTED', '拒绝单独 CR、NUL 或无效 Unicode 字符串。');
  return text.replaceAll('\r\n', '\n');
}
export function encodeText(text: string, format: TextFormat) {
  const normalized = normalizeLines(text), body = format.newline === 'crlf' ? normalized.replaceAll('\n', '\r\n') : normalized;
  const bytes = Buffer.from(body, format.encoding === 'utf16le_bom' ? 'utf16le' : 'utf8');
  const result = format.encoding === 'utf8_bom' ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes])
    : format.encoding === 'utf16le_bom' ? Buffer.concat([Buffer.from([0xff, 0xfe]), bytes]) : bytes;
  if (result.length > textMaxBytes) throw new AppError('TEXT_INPUT_LIMIT', '候选超过 256 KiB。');
  return result;
}
export function textPage(text: string, offset: number, limit: number) {
  function splitsPair(index: number) {
    const unit = text.charCodeAt(index);
    return unit >= 0xdc00 && unit <= 0xdfff;
  }
  if (splitsPair(offset)) throw new AppError('INVALID_ARGUMENT', 'offset 位于字符中间，请使用上一页的 nextOffset。');
  let end = Math.min(text.length, offset + limit);
  if (splitsPair(end)) end += end === offset + 1 ? 1 : -1;
  return { offset, totalCharacters: text.length, offsetUnit: 'utf16_code_units', text: text.slice(offset, end),
    nextOffset: end < text.length ? end : null };
}
export async function readRegisteredText(config: Config, input: { projectId: string; fileId: string; expectedSnapshotId?: string; offset: number; limit: number }) {
  const file = await textPath(config, input.projectId, input.fileId), bytes = await readTextBytes(file), snapshotId = digest(bytes), format = decodeText(bytes);
  if (input.expectedSnapshotId && input.expectedSnapshotId !== snapshotId) throw new AppError('TEXT_CHANGED', '文件已变化；不能混合旧快照分页。');
  if (input.offset > 0 && !input.expectedSnapshotId) throw new AppError('SNAPSHOT_REQUIRED', '后续分页必须携带首次读取的 expectedSnapshotId。');
  return { projectId: input.projectId, fileId: input.fileId, snapshotId, encoding: format.encoding, newline: format.newline,
    ...textPage(format.text, input.offset, input.limit) };
}
