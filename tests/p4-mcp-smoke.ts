import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workspace } from '../src/mcp-server/config.js';
import { analyzeLogText, decodeLog, redactLog } from '../src/mcp-server/log-analysis.js';
import { debugRoot } from '../src/debug-session/config.js';
import { enrichLog } from '../src/mcp-server/log-profile.js';
import { logProfile, validateLogProfiles } from '../src/mcp-server/log-profile-schemas.js';

const digest = (b: Buffer) => createHash('sha256').update(b).digest('hex').toUpperCase();
await mkdir(debugRoot, { recursive: true });
const run = await mkdtemp(path.join(debugRoot, 'mcp-smoke-'));
const projectId = `mcp_${randomUUID().replaceAll('-', '')}`;
const gameRoot = path.join(run, 'nonstandard-library/Example Game/game'), contentRoot = path.join(path.dirname(gameRoot), 'content/csgo_addons/fixture');
for (const dir of [path.join(gameRoot, 'bin/win64'), path.join(gameRoot, 'csgo_addons/fixture'), path.join(contentRoot, 'maps')]) await mkdir(dir, { recursive: true });
await writeFile(path.join(gameRoot, 'bin/win64/cs2.exe'), 'TEST FIXTURE MUST NOT EXECUTE');
await writeFile(path.join(contentRoot, 'maps/main.vmap'), 'TEST MAP NOT EXECUTABLE');
const executable = path.join(gameRoot, 'bin/win64/cs2.exe'), sourcePath = path.join(gameRoot, 'console.log');
const runtime = await readFile(path.join(workspace, 'tests/fixtures/logs/runtime.txt'));
const build = await readFile(path.join(workspace, 'tests/fixtures/logs/build.txt'));
const configFile = path.join(run, 'projects.json'), debugFile = path.join(run, 'debug.json');
const product = Buffer.from('throw new Error("fixture");\nno_mapping_here();');
const source = Buffer.from('throw new Error("original");');
const sourceMap = Buffer.from(JSON.stringify({ version: 3, file: 'main.js', sources: ['../src/main.ts'],
  sourcesContent: [source.toString()], names: [], mappings: 'AAAA', x_google_ignoreList: [0] }));
await mkdir(path.join(run, 'material'), { recursive: true });
for (const [file, bytes] of [['main.js', product], ['main.js.map', sourceMap], ['main.ts', source]] as const)
  await writeFile(path.join(run, 'material', file), bytes);
const bundle = { bundleId: 'main', logPath: 'maps/scripts/main.js',
  product: { path: 'material/main.js', sha256: digest(product) }, sourceMap: { path: 'material/main.js.map', sha256: digest(sourceMap) },
  sources: [{ mapSource: '../src/main.ts', path: 'material/main.ts', sha256: digest(source) }] };
const phaseLog = Buffer.from('[INIT] start\nTypeError: synthetic\n    at init (maps/scripts/main.js:1:7)\n[INIT] ready\n[Chat] Player: [INIT] missing\n[INIT] start\nTypeError: no segment\n    at f (maps/scripts/main.js:2:2)');
const briefLog = Buffer.from([
  '[CommandLine] command line arguments:',
  '[HostStateManager] HostStateRequest::Start(HSR_GAME): addons(fixture_debug) desc(Loading (main))',
  '[Entity System] Encountered bad enum value "old" for type RenderMode_t, entity "one"!',
  '[Entity System] Encountered bad enum value "old" for type RenderMode_t, entity "two"!',
  '[HostStateManager] Host activate: Loading (main)',
  "[InputService] Cannot set convar 'fixture', missing required FCVAR flag",
  '[cs_script] Method Instance.ConnectOutput invoked with output "Use", which song_item_0 does not have.',
  '[Chat] Player: TEST_CHAT_SECRET ConnectOutput',
  '[cs_script] Method Instance.ConnectOutput invoked with output "Use", which song_item_1 does not have.',
  '[cs_script] [Fixture] Successfully selected: TEST',
  "non-moveable func_button 'fixture_start_button' is pushed",
  '[HostStateManager] HostStateRequest::Start(HSR_QUIT)',
].join('\n'));
const projectConfig = { configVersion: 1, projects: [{ projectId, rootPath: '${CS2_GAME_ROOT}/../../..', maps: [], logProfiles: [
  { profileId: 'stages', phases: [{ phaseId: 'start', marker: '[INIT] start' }, { phaseId: 'ready', marker: '[INIT] ready' }, { phaseId: 'missing', marker: '[INIT] missing' }], bundles: [bundle] },
  { profileId: 'stale', bundles: [{ ...bundle, product: { ...bundle.product, sha256: '0'.repeat(64) } }] },
  { profileId: 'escape', bundles: [{ ...bundle, product: { ...bundle.product, path: 'C:/outside.js' } }] }
] }, { projectId: 'other', rootPath: run, maps: [] }] };
// Invalid paths must fail schema validation; do not leave them in the server configuration.
const { loadConfig } = await import('../src/mcp-server/config.js');
const oldConfig = process.env.CS2_MCP_CONFIG;
try {
  process.env.CS2_MCP_CONFIG = configFile;
  await writeFile(configFile, JSON.stringify(projectConfig));
  await assert.rejects(loadConfig());
} finally { if (oldConfig === undefined) delete process.env.CS2_MCP_CONFIG; else process.env.CS2_MCP_CONFIG = oldConfig; }
projectConfig.projects[0].logProfiles!.pop();
await writeFile(configFile, JSON.stringify(projectConfig));
await writeFile(debugFile, JSON.stringify({ configVersion: 1, profiles: [{ profileId: 'fixture', projectId, addon: 'fixture', map: 'maps/main.vmap', logs: [{ logId: 'console', sourceKind: 'runtime', root: 'game', path: 'console.log' }] }] }));
async function seed(bytes: Buffer, sourceKind = 'runtime', state = 'archived') {
  const sessionId = randomUUID(), dir = path.join(debugRoot, 'logs', sessionId), archive = path.join(dir, 'archive'); await mkdir(archive, { recursive: true });
  const snapshot = { sha256: digest(bytes), bytes: bytes.length, device: '0', inode: '0', modifiedNs: '0', changedNs: '0' };
  const session = { schemaVersion: 1, sessionId, profileId: 'fixture', projectId, addon: 'fixture', map: 'maps/main.vmap', createdAtUtc: new Date().toISOString(), state,
    executable, args: ['-tools', '-addon', 'fixture', '-condebug'], workingDirectory: gameRoot, contentRoot, outputRoot: path.join(gameRoot, 'csgo_addons/fixture'),
    sources: [{ logId: 'console', sourceKind, origin: 'engine_file', sourcePath, before: null }],
    launch: { starterPid: null, parametersObserved: false, observedPids: [], mapIdentity: 'requested_not_verified', error: null }, finishedAtUtc: new Date().toISOString(), closeReason: null };
  const manifest = { schemaVersion: 1, sessionId, archivedAtUtc: new Date().toISOString(), userConfirmedEnded: true,
    logs: [{ logId: 'console', file: 'console.log', sourceKind, origin: 'engine_file', sourcePath, snapshot, boundary: 'new_file_since_launch_observation', eventTimeRange: null }], skipped: [], coverage: sourceKind === 'build' ? 'build_only' : 'runtime_included' };
  await writeFile(path.join(dir, 'session.json'), JSON.stringify(session)); await writeFile(path.join(archive, 'manifest.json'), JSON.stringify(manifest)); await writeFile(path.join(archive, 'console.log'), bytes);
  return { sessionId, archive };
}
const a = await seed(runtime), b = await seed(build, 'build'), unknown = await seed(Buffer.from('unrecognized ordinary log text\n'));
const notArchived = await seed(runtime, 'runtime', 'launch_requested'), badEncoding = await seed(Buffer.from([0xff]));
const phases = await seed(phaseLog), briefSession = await seed(briefLog);
const client = new Client({ name: 'p4-mcp-smoke', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../src/mcp-server/server.js', import.meta.url))],
  env: { ...process.env as Record<string, string>, CS2_MCP_CONFIG: configFile, CS2_MCP_DEBUG_CONFIG: debugFile, CS2_GAME_ROOT: gameRoot }, stderr: 'pipe' });
let calls = 0; const reports: Record<string, unknown> = {};
async function call(name: string, args: object, error?: string) {
  calls++; const r = await client.callTool({ name, arguments: { projectId, ...args } });
  const output = r.structuredContent as any;
  if (error) { assert.equal(r.isError, true, JSON.stringify(r)); assert.equal(output.code, error, JSON.stringify(r)); }
  else assert.ok(!r.isError, JSON.stringify(r));
  if (!error && (name === 'log_analyze' || name === 'log_search')) {
    assert.ok(Array.isArray(r.content));
    assert.equal(r.content.length, 1);
    const block = r.content[0];
    assert.ok(block.type === 'text' && typeof block.text === 'string');
    assert.ok(Buffer.byteLength(block.text) < 600 && block.text.includes('structuredContent'));
    assert.ok(!block.text.includes(JSON.stringify(output)));
  }
  return output;
}
try {
  await client.connect(transport);
  const tools = (await client.listTools()).tools;
  for (const name of ['debug_preview','debug_launch','debug_status','debug_archive','debug_close','debug_list_sessions','log_analyze','log_search']) assert.ok(tools.some(t => t.name === name));
  assert.equal(tools.find(t => t.name === 'log_analyze')?.annotations?.readOnlyHint, true);
  assert.equal(tools.find(t => t.name === 'debug_launch')?.annotations?.readOnlyHint, false);
  assert.equal(tools.find(t => t.name === 'debug_archive')?.annotations?.idempotentHint, true);
  const inspect = await call('project_inspect', {}); assert.equal(inspect.debug.installationSource, 'CS2_GAME_ROOT');
  assert.equal(inspect.logProfiles.length, 2);
  const phaseBrief = await call('log_analyze', { sessionId: phases.sessionId, logId: 'console', profileId: 'stages' });
  assert.deepEqual(phaseBrief.phaseEvidence.observations.map((v: any) => v.count), [2, 1, 0]);
  const enriched = await call('log_analyze', { sessionId: phases.sessionId, logId: 'console', profileId: 'stages', view: 'full' }); reports.enriched = enriched;
  assert.deepEqual(enriched.phaseEvidence.observations.map((v: any) => v.count), [2, 1, 0]);
  assert.deepEqual(enriched.phaseEvidence.firstObservedOrder, ['start', 'ready']);
  const mapped = enriched.events[0].candidates[0].sourceMappings[0];
  assert.equal(mapped.path, 'material/main.ts'); assert.equal(mapped.line, 1); assert.equal(mapped.column, 1);
  assert.equal(mapped.resolution, 'source_map_candidate_runtime_identity_unknown');
  assert.equal(enriched.events[1].candidates[0].sourceMappings.length, 0); // No previous-line fallback.
  const stale = await call('log_analyze', { sessionId: phases.sessionId, logId: 'console', profileId: 'stale', view: 'full' });
  assert.equal(stale.bundleEvidence[0].code, 'LOG_ARTIFACT_CHANGED'); assert.equal(stale.events[0].candidates[0].sourceMappings.length, 0);
  await call('log_analyze', { sessionId: phases.sessionId, logId: 'console', profileId: 'unknown' }, 'LOG_PROFILE_NOT_FOUND');
  await writeFile(path.join(run, 'material/main.ts'), 'changed');
  const changed = await call('log_analyze', { sessionId: phases.sessionId, logId: 'console', profileId: 'stages', view: 'full' });
  assert.equal(changed.bundleEvidence[0].code, 'LOG_ARTIFACT_CHANGED');
  assert.equal(changed.events[0].category, 'script_exception'); // Association failure preserves original diagnostics.
  await writeFile(path.join(run, 'material/main.ts'), source);
  async function checkMap(data: object, expectedCode: string) {
    const bytes = Buffer.from(JSON.stringify(data));
    await writeFile(path.join(run, 'material/invalid.map'), bytes);
    const fixtureProfile = logProfile.parse({ profileId: 'invalid', bundles: [{ ...bundle, sourceMap: { path: 'material/invalid.map', sha256: digest(bytes) } }] });
    const p = { projectId, rootPath: run, maps: [], analysisProfiles: [], textFiles: [], buildTasks: [], sourceWritesEnabled: false, textWritesEnabled: false, logProfiles: [fixtureProfile] };
    const result = await enrichLog(p, 'invalid', phaseLog, analyzeLogText(phaseLog, 'runtime'));
    assert.equal(result.bundleEvidence[0].code, expectedCode);
    const candidate = result.events[0].candidates[0];
    assert.ok('sourceMappings' in candidate); assert.equal(candidate.sourceMappings.length, 0);
  }
  await checkMap({ version: 3, sources: ['../src/main.ts'], sourcesContent: ['mismatched'], mappings: 'AAAA' }, 'LOG_SOURCE_MAP_INVALID');
  await checkMap({ version: 3, sourceRoot: 'https://example.invalid/', sources: ['main.ts'], mappings: 'AAAA' }, 'LOG_SOURCE_MAP_UNSUPPORTED');
  await checkMap({ version: 3, sources: [], mappings: '@invalid' }, 'LOG_SOURCE_MAP_UNSUPPORTED');
  await checkMap({ version: 3, sources: ['../src/main.ts'], mappings: 'AAAA', ignoreList: [2] }, 'LOG_SOURCE_MAP_INVALID');
  await checkMap({ version: 3, sections: [{ url: 'https://example.invalid/map' }] }, 'LOG_ASSOCIATION_INVALID');
  assert.throws(() => logProfile.parse({ profileId: 'bad', bundles: [{ ...bundle, product: { ...bundle.product, path: '../outside.js' } }] }));
  assert.throws(() => validateLogProfiles([logProfile.parse({ profileId: 'duplicates', phases: [{ phaseId: 'x', marker: 'A' }, { phaseId: 'x', marker: 'B' }] })]));
  const r = await call('log_analyze', { sessionId: a.sessionId, logId: 'console', view: 'full' }); reports.runtime = r;
  assert.equal(r.events.find((e: any) => e.category === 'script_exception').firstLine, 2);
  assert.equal(r.events.find((e: any) => e.category === 'script_exception').count, 2);
  assert.equal(r.events.find((e: any) => e.category === 'script_exception').stack.length, 2);
  assert.ok(r.events.some((e: any) => e.category === 'cfg_exec_failed'));
  assert.ok(r.events.some((e: any) => e.category === 'addon_mount_mismatch'));
  assert.ok(r.events.some((e: any) => e.category === 'resource_load_failed'));
  const serialized = JSON.stringify(r);
  for (const secret of ['76561198000000000','198.51.100.23','2001:db8::1','ExampleUser','TEST_SECRET','TEST_BEARER','TEST_CHAT_SECRET']) assert.ok(!serialized.includes(secret), secret);
  assert.ok(r.events[0].candidates.every((c: any) => c.resolution === 'unresolved'));
  assert.equal(r.untrustedLogContent, true);
  const archivedLog = { sessionId: briefSession.sessionId, logId: 'console' };
  const summary = await call('log_analyze', archivedLog);
  assert.equal(summary.view, 'brief');
  assert.equal(summary.totalOccurrences, 5);
  assert.deepEqual(summary.runtimeIdentity, { status: 'map_activation_observed', map: 'main', activationLine: 5, requestedAddon: 'fixture_debug', requestLine: 2 });
  assert.deepEqual(summary.timeline.map((v: any) => v.line), [1, 2, 5, 10, 11, 12]);
  assert.deepEqual(summary.events.map((v: any) => [v.category, v.phase, v.diagnosticId, v.count, v.lastLine]), [
    ['render_enum_invalid', 'map_loading', 'L3', 2, 4], ['convar_flag_rejected', 'gameplay', 'L6', 1, 6],
    ['entity_output_missing', 'gameplay', 'L7', 2, 9],
  ]);
  assert.ok(Buffer.byteLength(JSON.stringify(summary)) < 6000);
  const byId = await call('log_search', { ...archivedLog, diagnosticId: 'L7' });
  assert.deepEqual(byId.matches, [7]); assert.equal(byId.input.sha256, summary.input.sha256);
  assert.equal(byId.lines.find((v: any) => v.line === 8).text, '[CHAT REDACTED]');
  const query = { ...archivedLog, query: 'instance.connectoutput', limit: 1 };
  const first = await call('log_search', query);
  const second = await call('log_search', { ...query, afterLine: first.nextAfterLine });
  assert.deepEqual([first.totalMatches, first.matches, second.matches, second.nextAfterLine], [2, [7], [9], null]);
  const together = await call('log_search', { ...query, limit: 2 });
  assert.deepEqual(together.lines.map((v: any) => v.line), [5, 6, 7, 8, 9, 10, 11]);
  assert.equal((await call('log_search', { ...archivedLog, query: 'Instance.*ConnectOutput' })).totalMatches, 0);
  assert.equal((await call('log_search', { ...archivedLog, query: 'TEST_CHAT_SECRET' })).totalMatches, 0);
  await call('log_search', { ...archivedLog, diagnosticId: 'L8' }, 'LOG_LINE_UNAVAILABLE');
  await call('log_search', { ...archivedLog, query: 'ConnectOutput', diagnosticId: 'L7' }, 'INVALID_ARGUMENT');
  await call('log_search', { ...archivedLog, query: 'ConnectOutput', projectId: 'other' }, 'DEBUG_SESSION_PROJECT_MISMATCH');
  const br = await call('log_analyze', { sessionId: b.sessionId, logId: 'console' }); reports.build = br;
  assert.ok(br.events.some((e: any) => e.category === 'build_warning'));
  assert.ok(br.events.some((e: any) => e.category === 'build_summary' && e.severity === 'info'));
  assert.equal((await call('log_analyze', { sessionId: unknown.sessionId, logId: 'console' })).status, 'no_recognized_diagnostics');
  await call('log_analyze', { sessionId: a.sessionId, logId: 'not_registered' }, 'LOG_NOT_REGISTERED');
  await call('log_analyze', { projectId: 'other', sessionId: a.sessionId, logId: 'console' }, 'DEBUG_SESSION_PROJECT_MISMATCH');
  await call('log_analyze', { sessionId: notArchived.sessionId, logId: 'console' }, 'LOG_SESSION_NOT_ARCHIVED');
  await call('log_analyze', { sessionId: badEncoding.sessionId, logId: 'console' }, 'LOG_ENCODING_UNSUPPORTED');
  // A page can be short or empty: at most 100 shared session directories are
  // inspected before returning a cursor, including sessions from other projects.
  const listed: string[] = [];
  let after: string | undefined;
  do {
    const page = await call('debug_list_sessions', { limit: 2, ...(after ? { after } : {}) });
    assert.ok(page.items.length <= 2);
    assert.ok(page.inspected <= 100);
    for (const item of page.items) {
      const previous = listed.at(-1);
      if (previous) assert.ok(item.sessionId > previous, 'session IDs must advance without duplicates');
      if (after) assert.ok(item.sessionId > after, 'items must follow the requested cursor');
      listed.push(item.sessionId);
    }
    if (page.nextCursor) {
      assert.ok(page.inspected > 0);
      if (after) assert.ok(page.nextCursor > after, 'cursor must advance even on an empty page');
      if (page.items.length) assert.ok(page.nextCursor >= listed.at(-1)!, 'cursor must cover the returned items');
    }
    after = page.nextCursor ?? undefined;
  } while (after);
  assert.deepEqual(listed, [a, b, unknown, notArchived, badEncoding, phases, briefSession].map(s => s.sessionId).sort());
  await call('debug_launch', { profileId: 'unknown' }, 'DEBUG_PROFILE_NOT_FOUND');
  const originalDebugConfig = await readFile(debugFile, 'utf8');
  const missingMapConfig = JSON.parse(originalDebugConfig); missingMapConfig.profiles[0].map = 'maps/missing.vmap';
  await writeFile(debugFile, JSON.stringify(missingMapConfig));
  await call('debug_preview', { profileId: 'fixture' }, 'DEBUG_INPUT_INVALID');
  await writeFile(debugFile, originalDebugConfig);
  await call('debug_status', { projectId: 'other', sessionId: a.sessionId }, 'DEBUG_SESSION_PROJECT_MISMATCH');
  await call('debug_close', { projectId: 'other', sessionId: a.sessionId, confirmEnded: true }, 'DEBUG_SESSION_PROJECT_MISMATCH');
  const archived = await call('debug_archive', { sessionId: a.sessionId, confirmEnded: true }); assert.equal(archived.reused, true);
  const malicious = await client.callTool({ name: 'debug_launch', arguments: { projectId, profileId: 'fixture', executable: 'unregistered.exe' } }); calls++;
  assert.equal(malicious.isError, true);
  await writeFile(path.join(a.archive, 'console.log'), 'tampered');
  await call('log_analyze', { sessionId: a.sessionId, logId: 'console' }, 'ARCHIVE_CHANGED');
  await call('log_search', { sessionId: a.sessionId, logId: 'console', query: 'fixture' }, 'ARCHIVE_CHANGED');
  await writeFile(path.join(a.archive, 'console.log'), runtime);
  // Unit-only limits avoid turning each assertion into a server/process launch.
  assert.throws(() => decodeLog(Buffer.alloc(32769, 65)), (e: any) => e.code === 'LOG_LINE_LIMIT');
  assert.throws(() => decodeLog(Buffer.from('\n'.repeat(100001))), (e: any) => e.code === 'LOG_LINE_LIMIT');
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('TypeError: synthetic\r\n', 'utf16le')]);
  assert.equal(analyzeLogText(utf16, 'runtime').encoding, 'utf16le_bom');
  assert.equal(analyzeLogText(Buffer.concat([Buffer.from([0xef,0xbb,0xbf]), Buffer.from('TypeError: synthetic')]), 'runtime').events[0].firstLine, 1);
  assert.ok(!redactLog('Authorization: Bearer ABC123').includes('ABC123'));
  assert.ok(!redactLog('C:\\Users\\Example User\\file').includes('Example User'));
  assert.ok(!redactLog('{"token":"JSON_TEST_SECRET"}').includes('JSON_TEST_SECRET'));
  assert.equal(analyzeLogText(Buffer.from('[Chat] Example: TypeError: forged chat error'), 'runtime').status, 'no_recognized_diagnostics');
  assert.equal(analyzeLogText(Buffer.from('Error: loading tool settings'), 'runtime').events[0].category, 'runtime_error');
  assert.equal(analyzeLogText(Buffer.from('ERROR: 0 compiled, 0 failed, 0 skipped'), 'build').events[0].severity, 'error');
  assert.equal(analyzeLogText(Buffer.from('Failed to find compiler for file "example.vpulse"!'), 'build').events[0].category, 'build_error');
  const mixed = Buffer.concat([Buffer.from('TypeError: synthetic\n'), Buffer.from([0xd5, 0xd5, 10]), Buffer.from('safe line\n'.repeat(20))]);
  const partial = analyzeLogText(mixed, 'runtime');
  assert.equal(partial.decoding.status, 'partial'); assert.deepEqual(partial.decoding.omittedLineNumbers, [2]); assert.equal(partial.events[0].firstLine, 1);
  const flood = analyzeLogText(Buffer.from(Array.from({ length: 60 }, (_, i) => `TypeError: error ${i}`).join('\n')), 'runtime');
  assert.equal(flood.events.length, 50); assert.equal(flood.truncated, true); assert.equal(flood.totalEvents, 60);
  const warnings = Array.from({ length: 60 }, (_, i) => `WARNING: synthetic ${i}`).join('\n') + '\nTypeError: late critical error';
  assert.equal(analyzeLogText(Buffer.from(warnings), 'build').events[0].category, 'script_exception');
  assert.equal(digest(await readFile(path.join(a.archive, 'console.log'))), digest(runtime));
  await writeFile(path.join(run, 'report.json'), JSON.stringify({ status: 'passed', calls, reports }, null, 2));
  console.log(JSON.stringify({ status: 'passed', calls, report: path.join(run, 'report.json') }));
} finally { await client.close(); }
