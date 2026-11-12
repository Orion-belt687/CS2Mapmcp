import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, realpath, rename, unlink, readdir } from 'node:fs/promises';
import { z } from 'zod';
import { AppError, guid, snapshot } from '../mcp-server/schemas.js';
import { noLinks } from '../mcp-server/patches.js';
import { debugRoot, resolveProfile, resolveLog, type DebugConfig } from './config.js';
import { requireStopped, type ProcessDriver } from './processes.js';

const digest = (b: Buffer | string) => createHash('sha256').update(b).digest('hex').toUpperCase();
const now = () => new Date().toISOString();
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const maxBytes = 8 * 1024 * 1024;
const control = path.join(debugRoot, 'control'), logs = path.join(debugRoot, 'logs');
const activePath = path.join(control, 'active.json');
const fingerprint = z.object({ sha256: snapshot, bytes: z.number().int(), device: z.string(), inode: z.string(), modifiedNs: z.string(), changedNs: z.string() }).strict();
const sourceSchema = z.object({ logId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), sourceKind: z.enum(['runtime', 'build', 'manual']),
  origin: z.enum(['engine_file', 'user_export']), sourcePath: z.string(), before: fingerprint.nullable() }).strict();
const sessionSchema = z.object({ schemaVersion: z.literal(1), sessionId: guid, profileId: z.string(), projectId: z.string(), addon: z.string(), map: z.string(),
  createdAtUtc: z.string(), state: z.enum(['prepared', 'launch_requested', 'launch_failed', 'archived', 'closed_without_archive']),
  executable: z.string(), args: z.array(z.string()), workingDirectory: z.string(), contentRoot: z.string(), outputRoot: z.string(),
  launcher: z.object({ method: z.enum(['direct', 'steam']), executable: z.string(), args: z.array(z.string()), workingDirectory: z.string() }).strict().optional(),
  sources: z.array(sourceSchema).max(8),
  launch: z.object({ starterPid: z.number().int().nullable(), parametersObserved: z.boolean(), observedPids: z.array(z.number().int()),
    mapIdentity: z.literal('requested_not_verified'), error: z.string().nullable() }).strict(),
  finishedAtUtc: z.string().nullable(), closeReason: z.string().nullable() }).strict();
type Session = z.infer<typeof sessionSchema>;
const archiveSchema = z.object({ schemaVersion: z.literal(1), sessionId: guid, archivedAtUtc: z.string(), userConfirmedEnded: z.literal(true),
  logs: z.array(z.object({ logId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), file: z.string(), sourceKind: z.enum(['runtime', 'build', 'manual']), origin: z.enum(['engine_file', 'user_export']),
    sourcePath: z.string(), snapshot: fingerprint, boundary: z.enum(['new_file_since_launch_observation', 'whole_file_may_include_previous_runs']),
    eventTimeRange: z.null() }).strict()).min(1).max(8),
  skipped: z.array(z.object({ logId: z.string(), reason: z.enum(['not_found', 'unchanged_since_launch']) }).strict()).max(8),
  coverage: z.enum(['runtime_included', 'build_only', 'manual_only']) }).strict();

async function ensureRoots() {
  for (const d of [control, logs, path.join(debugRoot, 'imports')]) { await noLinks(d); await mkdir(d, { recursive: true }); }
}
async function writeNew(file: string, bytes: Buffer | string) {
  await noLinks(file); const h = await open(file, 'wx');
  try { await h.writeFile(bytes); await h.sync(); } finally { await h.close(); }
}
async function atomicRecord(file: string, value: unknown) {
  const temp = path.join(path.dirname(file), `.record-${randomUUID()}.tmp`);
  await writeNew(temp, JSON.stringify(value, null, 2)); await noLinks(file); await rename(temp, file);
}
export async function captureLog(file: string, quietMs = 250) {
  await noLinks(file);
  let h;
  try { h = await open(file, 'r'); } catch (e) { if (missing(e)) return null; throw new AppError('LOG_READ_FAILED', '无法以只读方式打开登记日志。'); }
  try {
    const before = await h.stat({ bigint: true });
    if (!before.isFile()) throw new AppError('LOG_NOT_FILE', '登记日志必须是普通文件。');
    if (before.size > BigInt(maxBytes)) throw new AppError('LOG_INPUT_LIMIT', '单份日志超过 8 MiB；请人工导出相关范围，不会自动截断原日志。');
    const bytes = Buffer.alloc(Number(before.size) + 1); let n = 0;
    while (n < bytes.length) { const r = await h.read(bytes, n, bytes.length - n, null); if (!r.bytesRead) break; n += r.bytesRead; }
    if (quietMs) await pause(quietMs);
    const after = await h.stat({ bigint: true });
    await noLinks(file);
    const actual = await realpath(file), check = await open(actual, 'r');
    try {
      const current = await check.stat({ bigint: true });
      if (before.size !== BigInt(n) || ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].some(k =>
        (before as any)[k] !== (after as any)[k] || (before as any)[k] !== (current as any)[k]))
        throw new AppError('LOG_CHANGED', '日志读取期间变化或被替换；本次不归档，请结束写入后重试。');
    } finally { await check.close(); }
    const content = bytes.subarray(0, n);
    return { bytes: content, snapshot: { sha256: digest(content), bytes: n, device: String(before.dev), inode: String(before.ino), modifiedNs: String(before.mtimeNs), changedNs: String(before.ctimeNs) } };
  } catch (e) {
    if (missing(e)) throw new AppError('LOG_CHANGED', '读取期间日志被删除或替换，未生成归档。');
    throw e;
  } finally { await h.close(); }
}
async function jsonFile(file: string) {
  const b = await captureLog(file, 0);
  if (!b) return null;
  if (b.bytes.length > 128 * 1024) throw new AppError('DEBUG_RECORD_INVALID', '会话记录超过限制。');
  try { return JSON.parse(b.bytes.toString('utf8')); } catch { throw new AppError('DEBUG_RECORD_INVALID', '会话记录不是有效 JSON。'); }
}
function sessionPath(sessionId: string) { guid.parse(sessionId); return path.join(logs, sessionId); }
export async function loadSession(sessionId: string) {
  const record = await jsonFile(path.join(sessionPath(sessionId), 'session.json'));
  if (!record) throw new AppError('DEBUG_SESSION_NOT_FOUND', '会话不存在。');
  const s = sessionSchema.parse(record);
  if (s.sessionId !== sessionId) throw new AppError('DEBUG_RECORD_INVALID', '会话身份不一致。');
  return s;
}
async function active() {
  const v = await jsonFile(activePath);
  return v ? z.object({ sessionId: guid }).strict().parse(v).sessionId : null;
}
async function clearActive(sessionId: string) { if (await active() === sessionId) await unlink(activePath); }
async function locked<T>(action: () => Promise<T>) {
  await ensureRoots(); const file = path.join(control, 'operation.lock'); await noLinks(file); let h;
  try { h = await open(file, 'wx'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('DEBUG_BUSY', '已有调试操作或遗留锁；请先核对会话记录，不自动抢锁。'); throw e; }
  try { return await action(); } finally { await h.close(); await unlink(file); }
}
export async function previewDebug(config: DebugConfig, profileId: string, driver: ProcessDriver) {
  const p = await resolveProfile(config, profileId), running = await driver.inspect(), activeSessionId = await active();
  return { status: 'preview', profileId, projectId: p.profile.projectId, addon: p.profile.addon, map: p.profile.map,
    executable: p.executable, args: p.args, launcher: p.launcher, workingDirectory: p.gameRoot, contentRoot: p.contentRoot, outputRoot: p.outputRoot,
    logs: await Promise.all(p.profile.logs.map(async log => ({ ...log, sourcePath: await resolveLog(p.gameRoot, log) }))),
    running: running.map(p => ({ pid: p.pid, name: p.name })), activeSessionId, canLaunch: running.length === 0 && activeSessionId === null,
    note: '只预览；启动参数来自本机 launcher 字符串与官方日志选项，地图加载和实际日志落点须现场确认。' };
}
export async function launchDebug(config: DebugConfig, profileId: string, driver: ProcessDriver) {
  return locked(async () => {
    const current = await active();
    if (current) throw new AppError('DEBUG_SESSION_ACTIVE', `会话 ${current} 尚未归档或显式关闭。`);
    await requireStopped(driver);
    const p = await resolveProfile(config, profileId), sessionId = randomUUID(), directory = sessionPath(sessionId);
    const sources = [];
    for (const log of p.profile.logs) {
      const sourcePath = await resolveLog(p.gameRoot, log), before = await captureLog(sourcePath, 0);
      sources.push({ logId: log.logId, sourceKind: log.sourceKind, origin: log.root === 'game' ? 'engine_file' as const : 'user_export' as const, sourcePath, before: before?.snapshot ?? null });
    }
    const s: Session = { schemaVersion: 1, sessionId, profileId, projectId: p.profile.projectId, addon: p.profile.addon, map: p.profile.map,
      createdAtUtc: now(), state: 'prepared', executable: p.executable, args: p.args, launcher: p.launcher, workingDirectory: p.gameRoot,
      contentRoot: p.contentRoot, outputRoot: p.outputRoot, sources,
      launch: { starterPid: null, parametersObserved: false, observedPids: [], mapIdentity: 'requested_not_verified', error: null }, finishedAtUtc: null, closeReason: null };
    await mkdir(directory); await atomicRecord(path.join(directory, 'session.json'), s);
    await writeNew(activePath, JSON.stringify({ sessionId }));
    try {
      await requireStopped(driver);
      s.launch.starterPid = await driver.launch(p.launcher.executable, p.launcher.args, p.launcher.workingDirectory);
    } catch (e) {
      s.state = 'launch_failed'; s.launch.error = e instanceof Error ? e.message : String(e);
      await atomicRecord(path.join(directory, 'session.json'), s); await clearActive(sessionId); throw e;
    }
    s.state = 'launch_requested';
    // Preserve a successful spawn before observation, so inspection failure cannot invite a duplicate launch.
    await atomicRecord(path.join(directory, 'session.json'), s);
    try {
      let processes = await driver.inspect();
      if (p.launcher.method === 'steam') for (let attempt = 0; attempt < 2 && !processes.some(x => path.resolve(x.executablePath).toLowerCase() === p.executable.toLowerCase()); attempt++) {
        await pause(500); processes = await driver.inspect();
      }
      const matching = processes.filter(x => path.resolve(x.executablePath).toLowerCase() === p.executable.toLowerCase() &&
        /(?:^|\s)-tools(?:\s|$)/i.test(x.commandLine) && /(?:^|\s)-condebug(?:\s|$)/i.test(x.commandLine) &&
        new RegExp(`(?:^|\\s)-addon\\s+${p.profile.addon}(?:\\s|$)`, 'i').test(x.commandLine));
      s.launch.parametersObserved = matching.length > 0; s.launch.observedPids = matching.map(x => x.pid);
    } catch { s.launch.error = '启动已请求，但进程参数核对失败；请检查状态，勿重复启动。'; }
    await atomicRecord(path.join(directory, 'session.json'), s);
    return { ...s, nextAction: '在 Hammer 中手动打开/运行登记地图；结束 CS2/Workshop 后使用 archive -ConfirmEnded。' };
  });
}
async function validateArchive(session: Session) {
  const directory = path.join(sessionPath(session.sessionId), 'archive'), raw = await jsonFile(path.join(directory, 'manifest.json'));
  if (!raw) return null;
  const manifest = archiveSchema.parse(raw);
  if (manifest.sessionId !== session.sessionId) throw new AppError('DEBUG_RECORD_INVALID', '归档身份不一致。');
  for (const log of manifest.logs) {
    const source = session.sources.find(s => s.logId === log.logId);
    if (!source || log.file !== `${log.logId}.log` || source.sourcePath !== log.sourcePath || source.sourceKind !== log.sourceKind || source.origin !== log.origin)
      throw new AppError('DEBUG_RECORD_INVALID', '归档与登记来源不符。');
    const captured = await captureLog(path.join(directory, log.file), 0);
    if (!captured || captured.snapshot.sha256 !== log.snapshot.sha256 || captured.bytes.length !== log.snapshot.bytes)
      throw new AppError('ARCHIVE_CHANGED', '历史归档丢失或被修改；不会覆盖它。');
  }
  return { manifest, directory };
}

// Offline reads are bound to the archive manifest, never the original engine file.
export async function readArchivedLog(projectId: string, sessionId: string, logId: string) {
  const session = await loadSession(sessionId);
  if (session.projectId !== projectId) throw new AppError('DEBUG_SESSION_PROJECT_MISMATCH', '会话不属于请求项目。');
  if (session.state !== 'archived') throw new AppError('LOG_SESSION_NOT_ARCHIVED', '仅分析已完成归档的静态副本，不读取活动日志。');
  const directory = path.join(sessionPath(sessionId), 'archive');
  const manifest = archiveSchema.parse(await jsonFile(path.join(directory, 'manifest.json')));
  if (manifest.sessionId !== sessionId) throw new AppError('DEBUG_RECORD_INVALID', '归档会话身份不符。');
  const entry = manifest.logs.find(l => l.logId === logId), source = session.sources.find(s => s.logId === logId);
  if (!entry || !source) throw new AppError('LOG_NOT_REGISTERED', '该日志 ID 未登记在本会话归档中。');
  if (entry.file !== `${logId}.log` || !/^[a-zA-Z0-9_-]{1,64}$/.test(logId) || entry.sourcePath !== source.sourcePath || entry.sourceKind !== source.sourceKind || entry.origin !== source.origin)
    throw new AppError('DEBUG_RECORD_INVALID', '归档文件名或来源与会话不一致。');
  const captured = await captureLog(path.join(directory, entry.file), 0);
  if (!captured || captured.snapshot.sha256 !== entry.snapshot.sha256 || captured.bytes.length !== entry.snapshot.bytes)
    throw new AppError('ARCHIVE_CHANGED', '归档副本丢失或被修改。');
  return { session, manifest, entry, bytes: captured.bytes, inputSha256: captured.snapshot.sha256 };
}

export async function listDebugSessions(projectId: string, limit: number, after?: string) {
  let names: string[];
  await noLinks(logs);
  try { names = await readdir(logs); } catch (e) { if (missing(e)) names = []; else throw e; }
  if (names.length > 10000) throw new AppError('DEBUG_SESSION_LIMIT', '会话目录超过 10000 项，请人工归档整理。');
  names = names.filter(n => guid.safeParse(n).success && (!after || n > after)).sort();
  const items = []; let inspected = 0, last: string | undefined;
  for (const name of names) {
    if (items.length >= limit || inspected >= 100) break;
    inspected++; last = name;
    const s = await loadSession(name);
    if (s.projectId !== projectId) continue;
    let availableLogs: { logId: string; sourceKind: string }[] = [];
    if (s.state === 'archived') {
      const m = archiveSchema.parse(await jsonFile(path.join(sessionPath(name), 'archive/manifest.json')));
      if (m.sessionId !== name) throw new AppError('DEBUG_RECORD_INVALID', '归档身份不符。');
      availableLogs = m.logs.map(l => ({ logId: l.logId, sourceKind: l.sourceKind }));
    }
    items.push({ sessionId: s.sessionId, profileId: s.profileId, addon: s.addon, map: s.map, state: s.state, createdAtUtc: s.createdAtUtc, finishedAtUtc: s.finishedAtUtc, availableLogs });
  }
  return { projectId, order: 'sessionId_ascending', items, inspected, nextCursor: inspected < names.length ? last ?? null : null };
}
export async function archiveDebug(config: DebugConfig, sessionId: string, confirmedEnded: boolean, driver: ProcessDriver) {
  if (!confirmedEnded) throw new AppError('DEBUG_END_CONFIRMATION_REQUIRED', '请结束调试后显式传入 -ConfirmEnded。');
  return locked(async () => {
    const s = await loadSession(sessionId);
    const p = await resolveProfile(config, s.profileId);
    if (s.projectId !== p.profile.projectId || s.addon !== p.profile.addon || s.map !== p.profile.map || s.executable !== p.executable ||
        s.workingDirectory !== p.gameRoot || JSON.stringify(s.args) !== JSON.stringify(p.args) || s.sources.length !== p.profile.logs.length)
      throw new AppError('DEBUG_CONFIG_CHANGED', '会话与当前登记的调试配置不同；请核对原配置，不能改用另一份工程归档。');
    for (const log of p.profile.logs) {
      const source = s.sources.find(x => x.logId === log.logId);
      if (!source || source.sourcePath !== await resolveLog(p.gameRoot, log) || source.sourceKind !== log.sourceKind || source.origin !== (log.root === 'game' ? 'engine_file' : 'user_export'))
        throw new AppError('DEBUG_CONFIG_CHANGED', '会话日志来源与当前登记不同。');
    }
    if (s.state === 'closed_without_archive' || s.state === 'launch_failed' || s.state === 'prepared') throw new AppError('DEBUG_SESSION_STATE', '该会话未启动或已关闭，不能归档。');
    const prior = await validateArchive(s);
    if (prior) {
      s.state = 'archived'; s.finishedAtUtc = prior.manifest.archivedAtUtc;
      await atomicRecord(path.join(sessionPath(sessionId), 'session.json'), s); await clearActive(sessionId);
      return { status: 'archived', reused: true, archivePath: prior.directory, ...prior.manifest };
    }
    if (s.state === 'archived') throw new AppError('ARCHIVE_CHANGED', '已完成归档缺少清单，拒绝重新采集。');
    if (await active() !== sessionId) throw new AppError('DEBUG_SESSION_STATE', '该会话不是当前活动会话。');
    await requireStopped(driver);
    const captures: { source: typeof s.sources[number]; captured: NonNullable<Awaited<ReturnType<typeof captureLog>>> }[] = [];
    const skipped: z.infer<typeof archiveSchema>['skipped'] = [];
    for (const source of s.sources) {
      const captured = await captureLog(source.sourcePath);
      if (!captured) { skipped.push({ logId: source.logId, reason: 'not_found' }); continue; }
      if (captured.bytes.length === 0 || source.before?.sha256 === captured.snapshot.sha256) { skipped.push({ logId: source.logId, reason: 'unchanged_since_launch' }); continue; }
      captures.push({ source, captured });
    }
    await requireStopped(driver);
    if (!captures.length) throw new AppError('NO_NEW_LOGS', '登记位置没有新增或变化的非空日志；可将控制台导出到登记的 imports 路径后重试，或显式 close 会话。');
    const directory = sessionPath(sessionId), staging = path.join(directory, `.capture-${randomUUID()}`);
    await mkdir(staging);
    const manifest = archiveSchema.parse({ schemaVersion: 1, sessionId, archivedAtUtc: now(), userConfirmedEnded: true,
      logs: captures.map(({ source, captured }) => ({ logId: source.logId, file: `${source.logId}.log`, sourceKind: source.sourceKind, origin: source.origin,
        sourcePath: source.sourcePath, snapshot: captured.snapshot, boundary: source.before ? 'whole_file_may_include_previous_runs' : 'new_file_since_launch_observation', eventTimeRange: null })),
      skipped, coverage: captures.some(x => x.source.sourceKind === 'runtime') ? 'runtime_included' : captures.some(x => x.source.sourceKind === 'build') ? 'build_only' : 'manual_only' });
    for (const { source, captured } of captures) await writeNew(path.join(staging, `${source.logId}.log`), captured.bytes);
    await writeNew(path.join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2));
    const destination = path.join(directory, 'archive'); await noLinks(destination);
    try { await realpath(destination); throw new AppError('DEBUG_RECOVERY_REQUIRED', '存在不完整归档目录，需人工核对；不会覆盖。'); }
    catch (e) { if (!missing(e)) throw e; }
    await rename(staging, destination);
    s.state = 'archived'; s.finishedAtUtc = manifest.archivedAtUtc;
    await atomicRecord(path.join(directory, 'session.json'), s); await clearActive(sessionId);
    return { status: 'archived', reused: false, archivePath: destination, ...manifest };
  });
}
export async function closeDebug(sessionId: string, confirmedEnded: boolean, driver: ProcessDriver) {
  if (!confirmedEnded) throw new AppError('DEBUG_END_CONFIRMATION_REQUIRED', '请结束调试后显式传入 -ConfirmEnded。');
  return locked(async () => {
    const s = await loadSession(sessionId); await requireStopped(driver);
    if (s.state === 'archived') throw new AppError('DEBUG_SESSION_STATE', '已归档会话无需关闭。');
    if (await validateArchive(s)) throw new AppError('DEBUG_RECOVERY_REQUIRED', '已有归档产物，请用 archive 完成状态核对。');
    s.state = 'closed_without_archive'; s.finishedAtUtc ??= now(); s.closeReason = 'user_closed_without_archive';
    await atomicRecord(path.join(sessionPath(sessionId), 'session.json'), s); await clearActive(sessionId);
    return { status: s.state, sessionId, note: '只关闭会话记录，没有终止进程或删除日志。' };
  });
}
export async function statusDebug(sessionId: string | undefined, driver: ProcessDriver) {
  const current = await active(), id = sessionId ?? current;
  const processes = await driver.inspect();
  return { activeSessionId: current, session: id ? await loadSession(id) : null,
    running: processes.map(p => ({ pid: p.pid, name: p.name })),
    note: '进程状态不证明地图加载成功；只记录请求的地图，不自动归档或终止游戏。' };
}
