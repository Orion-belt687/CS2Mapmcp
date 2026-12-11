import { z } from 'zod';
import { type Config, project } from './config.js';
import { AppError, guid, id } from './schemas.js';
import { debugId, loadDebugConfig } from '../debug-session/config.js';
import { windowsDriver } from '../debug-session/processes.js';
import { launchDebug, archiveDebug, closeDebug, previewDebug, statusDebug, loadSession, listDebugSessions, readArchivedLog } from '../debug-session/sessions.js';
import { analyzeLogText, redactLog } from './log-analysis.js';
import { briefLog, searchArchivedText } from './log-brief.js';
import { enrichLog } from './log-profile.js';
import { analyzePlaytest, playtestInput } from './playtest-log.js';

export const debugProfileInput = z.object({ projectId: id, profileId: debugId }).strict();
export const debugStatusInput = z.object({ projectId: id, sessionId: guid.optional() }).strict();
export const debugSessionInput = z.object({ projectId: id, sessionId: guid, confirmEnded: z.literal(true) }).strict();
export const debugListInput = z.object({ projectId: id, limit: z.number().int().min(1).max(20).default(10), after: guid.optional() }).strict();
const logIdentity = { projectId: id, sessionId: guid, logId: debugId };
export const logAnalyzeInput = z.strictObject({ ...logIdentity, profileId: id.optional(), playtest: playtestInput.optional(),
  view: z.enum(['brief', 'full']).optional() });
export const logSearchInput = z.strictObject({ ...logIdentity,
  query: z.string().trim().min(1).max(160).optional(), diagnosticId: z.string().regex(/^L[1-9]\d{0,5}$/).optional(),
  afterLine: z.number().int().min(0).max(100000).default(0), limit: z.number().int().min(1).max(12).default(8),
  context: z.number().int().min(0).max(2).default(2),
}).refine(input => Boolean(input.query) !== Boolean(input.diagnosticId), { message: 'query 与 diagnosticId 必须提供其一。' });

async function configuredProfile(config: Config, projectId: string, profileId: string) {
  project(config, projectId); const debug = await loadDebugConfig(), profile = debug.profiles.find(p => p.profileId === profileId);
  if (!profile || profile.projectId !== projectId) throw new AppError('DEBUG_PROFILE_NOT_FOUND', '该调试 profile 未登记在请求项目中。');
  return debug;
}
async function ownedSession(config: Config, projectId: string, sessionId: string) {
  project(config, projectId); const s = await loadSession(sessionId);
  if (s.projectId !== projectId) throw new AppError('DEBUG_SESSION_PROJECT_MISMATCH', '会话不属于请求项目。');
  return s;
}
export async function discoverDebug(config: Config, projectId: string) {
  project(config, projectId);
  try {
    const debug = await loadDebugConfig();
    return { configured: true, launchVia: debug.launchVia, profiles: debug.profiles.filter(p => p.projectId === projectId).map(p => ({ profileId: p.profileId, addon: p.addon, map: p.map,
      logs: p.logs.map(l => ({ logId: l.logId, sourceKind: l.sourceKind })) })), installationSource: process.env.CS2_GAME_ROOT ? 'CS2_GAME_ROOT' : debug.gameRoot ? 'local_debug_config' : 'not_configured' };
  } catch (e) { if (e instanceof AppError && e.code === 'DEBUG_NOT_CONFIGURED') return { configured: false, profiles: [], installationSource: 'not_configured' }; throw e; }
}
export async function debugPreview(config: Config, input: z.infer<typeof debugProfileInput>) {
  return previewDebug(await configuredProfile(config, input.projectId, input.profileId), input.profileId, windowsDriver);
}
export async function debugLaunch(config: Config, input: z.infer<typeof debugProfileInput>) {
  const result = await launchDebug(await configuredProfile(config, input.projectId, input.profileId), input.profileId, windowsDriver);
  return { ...result, nextAction: '用户在工具中复现后结束 CS2/Workshop，调用 debug_archive(confirmEnded=true)，再 log_analyze。' };
}
export async function debugStatus(config: Config, input: z.infer<typeof debugStatusInput>) {
  project(config, input.projectId);
  if (input.sessionId) await ownedSession(config, input.projectId, input.sessionId);
  const result = await statusDebug(input.sessionId, windowsDriver);
  if (result.session && result.session.projectId !== input.projectId) return { activeSessionId: null, session: null, running: result.running, anotherProjectActive: true };
  return result;
}
export async function debugArchive(config: Config, input: z.infer<typeof debugSessionInput>) {
  const s = await ownedSession(config, input.projectId, input.sessionId);
  const debug = await configuredProfile(config, input.projectId, s.profileId);
  return archiveDebug(debug, input.sessionId, input.confirmEnded, windowsDriver);
}
export async function debugClose(config: Config, input: z.infer<typeof debugSessionInput>) {
  await ownedSession(config, input.projectId, input.sessionId);
  return closeDebug(input.sessionId, input.confirmEnded, windowsDriver);
}
export async function debugList(config: Config, input: z.infer<typeof debugListInput>) {
  project(config, input.projectId); return listDebugSessions(input.projectId, input.limit, input.after);
}
export async function logAnalyze(config: Config, input: z.infer<typeof logAnalyzeInput>) {
  const p = project(config, input.projectId), archive = await readArchivedLog(input.projectId, input.sessionId, input.logId);
  if (input.playtest && archive.entry.sourceKind !== 'runtime') throw new AppError('PLAYTEST_LOG_KIND', '试玩事件需要运行日志。');
  const identity = archiveIdentity(input, archive);
  const common = { ...identity,
    provenance: { archivedAtUtc: archive.manifest.archivedAtUtc, eventTimeRange: archive.entry.eventTimeRange, collectionTimeSource: 'archive_manifest',
      addon: redactLog(archive.session.addon), map: redactLog(archive.session.map), identity: 'requested_target_not_runtime_verified' },
    ...(input.playtest && { playtest: analyzePlaytest(archive.bytes, input.playtest) }) };
  if (input.view !== 'full') {
    const brief = briefLog(archive.bytes, archive.entry.sourceKind);
    const { profile, phaseEvidence, bundleEvidence } = await enrichLog(p, input.profileId, archive.bytes, { decoding: brief.decoding, events: [] });
    return { schemaVersion: 2, view: 'brief' as const, ...common, ...brief, profile, phaseEvidence, bundleEvidence };
  }
  const parsed = analyzeLogText(archive.bytes, archive.entry.sourceKind);
  const enriched = await enrichLog(p, input.profileId, archive.bytes, parsed);
  // Only exact registered path matches become candidates. Never read a path/URL from log text.
  const registered = [
    ...(p.scripts?.files.map(f => ({ path: f.path.replaceAll('\\', '/'), kind: 'script_file', id: f.scriptId })) ?? []),
    ...p.analysisProfiles.flatMap(profile => [
      { path: profile.scriptAsset.replaceAll('\\', '/'), kind: 'configured_script_product', id: profile.profileId },
      ...profile.resources.map(r => ({ path: r.path.replaceAll('\\', '/'), kind: 'resource_source', id: r.resourceId }))
    ])
  ];
  const events = enriched.events.map(e => ({ ...e, candidates: e.candidates.map(c => ({ ...c,
    configuredCandidates: registered.filter(r => r.path === c.path).map(({ kind, id }) => ({ kind, id, basis: 'exact_configured_path', resolution: 'candidate_not_runtime_verified' })) })) }));
  const output = { schemaVersion: 1, view: 'full' as const, ...common,
    ...parsed, profile: enriched.profile, phaseEvidence: enriched.phaseEvidence, bundleEvidence: enriched.bundleEvidence,
    events, returnedEvents: events.length };
  while (Buffer.byteLength(JSON.stringify(output)) > 64 * 1024 && output.events.length) {
    output.events.pop(); output.returnedEvents = output.events.length; output.truncated = true;
  }
  if (Buffer.byteLength(JSON.stringify(output)) > 64 * 1024) throw new AppError('LOG_OUTPUT_LIMIT', '诊断元数据超过 64 KiB。');
  return output;
}

function archiveIdentity(input: z.infer<z.ZodObject<typeof logIdentity>>, archive: Awaited<ReturnType<typeof readArchivedLog>>) {
  return { projectId: input.projectId, sessionId: input.sessionId, logId: input.logId, sourceKind: archive.entry.sourceKind,
    input: { sha256: archive.inputSha256, bytes: archive.bytes.length, file: archive.entry.file, boundary: archive.entry.boundary },
    untrustedLogContent: true };
}

export async function logSearch(config: Config, input: z.infer<typeof logSearchInput>) {
  project(config, input.projectId);
  const archive = await readArchivedLog(input.projectId, input.sessionId, input.logId);
  return { schemaVersion: 1, ...archiveIdentity(input, archive), ...searchArchivedText(archive.bytes, input) };
}
