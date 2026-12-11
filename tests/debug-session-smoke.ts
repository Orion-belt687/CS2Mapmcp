import assert from 'node:assert/strict';
import path from 'node:path';
import { appendFile, mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { debugRoot, configSchema, resolveLog } from '../src/debug-session/config.js';
import { launchDebug, archiveDebug, closeDebug, statusDebug, captureLog, previewDebug } from '../src/debug-session/sessions.js';
import { type ProcessDriver, type DebugProcess } from '../src/debug-session/processes.js';
import { AppError } from '../src/mcp-server/schemas.js';

// User installation overrides must not redirect synthetic test fixtures.
const configuredGameRoot = process.env.CS2_GAME_ROOT;
delete process.env.CS2_GAME_ROOT;

await mkdir(debugRoot, { recursive: true });
const run = await mkdtemp(path.join(debugRoot, 'test-'));
const game = path.join(run, 'install/game'), addon = 'fixture';
for (const dir of [path.join(game, 'bin/win64'), path.join(game, 'csgo'), path.join(game, 'csgo_addons', addon), path.join(run, 'install/content/csgo_addons', addon, 'maps')])
  await mkdir(dir, { recursive: true });
await writeFile(path.join(game, 'bin/win64/cs2.exe'), 'NOT_AN_EXECUTABLE_TEST_FIXTURE');
await writeFile(path.join(run, 'install/content/csgo_addons', addon, 'maps/main.vmap'), 'NOT_A_REAL_MAP');
const consolePath = path.join(game, 'csgo/console.log');
await writeFile(consolePath, 'old run\n');
const importPath = path.join(debugRoot, 'imports', path.basename(run));
await mkdir(importPath, { recursive: true });
const config = configSchema.parse({ configVersion: 1, gameRoot: game, profiles: [{ profileId: 'fixture', projectId: 'test_synthetic', addon, map: 'maps/main.vmap', logs: [
  { logId: 'console', sourceKind: 'runtime', root: 'game', path: 'csgo/console.log' },
  { logId: 'manual_console', sourceKind: 'runtime', root: 'imports', path: `${path.basename(run)}/console.log` },
  { logId: 'build', sourceKind: 'build', root: 'imports', path: `${path.basename(run)}/build.log` }
] }] });
let processes: DebugProcess[] = [], launches = 0;
const driver: ProcessDriver = {
  async inspect() { return processes; },
  async launch(executable, args) {
    launches++;
    assert.deepEqual(args, ['-tools', '-addon', 'fixture', '-condebug']);
    processes = [{ pid: 101, name: 'cs2.exe', executablePath: executable, commandLine: `${executable} ${args.join(' ')}`, createdAtUtc: new Date().toISOString() }];
    return 101;
  }
};
const error = (code: string) => (e: any) => e.code === code;
const reports: object[] = [];
assert.equal((await statusDebug(undefined, driver)).activeSessionId, null, 'An actual active debug session must be completed before this test.');
const preview = await previewDebug(config, 'fixture', driver); assert.equal(preview.canLaunch, true); assert.equal(launches, 0);
let current: string | undefined;
try {
  const s = await launchDebug(config, 'fixture', driver); current = s.sessionId;
  assert.equal(s.launch.parametersObserved, true); assert.equal(s.launch.mapIdentity, 'requested_not_verified');
  assert.equal((await previewDebug(config, 'fixture', driver)).canLaunch, false);
  await assert.rejects(launchDebug(config, 'fixture', driver), error('DEBUG_SESSION_ACTIVE'));
  await assert.rejects(archiveDebug(config, s.sessionId, false, driver), error('DEBUG_END_CONFIRMATION_REQUIRED'));
  await assert.rejects(archiveDebug(config, s.sessionId, true, driver), error('DEBUG_PROCESS_RUNNING'));
  await appendFile(consolePath, 'new synthetic error\n'); processes = [];
  const archived = await archiveDebug(config, s.sessionId, true, driver); current = undefined;
  assert.equal(archived.logs[0].boundary, 'whole_file_may_include_previous_runs');
  assert.equal(archived.coverage, 'runtime_included');
  assert.equal(await readFile(path.join(archived.archivePath, 'console.log'), 'utf8'), 'old run\nnew synthetic error\n');
  assert.equal(await readFile(consolePath, 'utf8'), 'old run\nnew synthetic error\n', 'original log must not be cleared');
  assert.equal((await archiveDebug(config, s.sessionId, true, driver)).reused, true);
  const archivedFile = path.join(archived.archivePath, 'console.log'), saved = await readFile(archivedFile);
  await appendFile(archivedFile, 'tampered');
  await assert.rejects(archiveDebug(config, s.sessionId, true, driver), error('ARCHIVE_CHANGED')); await writeFile(archivedFile, saved);
  reports.push(archived);

  const manual = await launchDebug(config, 'fixture', driver); current = manual.sessionId; processes = [];
  await assert.rejects(archiveDebug(config, manual.sessionId, true, driver), error('NO_NEW_LOGS'));
  const sessionFile = path.join(debugRoot, 'logs', manual.sessionId, 'session.json'), originalRecord = await readFile(sessionFile, 'utf8');
  const tampered = JSON.parse(originalRecord); tampered.sources[0].sourcePath = path.join(run, 'unregistered.log');
  await writeFile(sessionFile, JSON.stringify(tampered));
  await assert.rejects(archiveDebug(config, manual.sessionId, true, driver), error('DEBUG_CONFIG_CHANGED')); await writeFile(sessionFile, originalRecord);
  await writeFile(path.join(importPath, 'console.log'), 'user-exported synthetic runtime text\n');
  const manualArchive = await archiveDebug(config, manual.sessionId, true, driver); current = undefined;
  assert.equal(manualArchive.logs[0].origin, 'user_export'); assert.equal(manualArchive.logs[0].boundary, 'new_file_since_launch_observation');
  assert.ok(manualArchive.skipped.some(l => l.logId === 'console' && l.reason === 'unchanged_since_launch')); reports.push(manualArchive);
  // A directory was already published but updating session.json was interrupted.
  const prior = JSON.parse(await readFile(path.join(debugRoot, 'logs', manual.sessionId, 'session.json'), 'utf8'));
  prior.state = 'launch_requested'; prior.finishedAtUtc = null;
  await writeFile(path.join(debugRoot, 'logs', manual.sessionId, 'session.json'), JSON.stringify(prior));
  assert.equal((await archiveDebug(config, manual.sessionId, true, driver)).reused, true);

  const buildOnly = await launchDebug(config, 'fixture', driver); current = buildOnly.sessionId; processes = [];
  await writeFile(path.join(importPath, 'build.log'), 'OK: 1 compiled, 0 failed (synthetic)\n');
  const buildArchive = await archiveDebug(config, buildOnly.sessionId, true, driver); current = undefined;
  assert.equal(buildArchive.coverage, 'build_only'); reports.push(buildArchive);
  const closed = await launchDebug(config, 'fixture', driver); current = closed.sessionId; processes = [];
  assert.equal((await closeDebug(closed.sessionId, true, driver)).status, 'closed_without_archive'); current = undefined;
  assert.equal((await statusDebug(undefined, driver)).activeSessionId, null);
  const fakeSteam = path.join(run, 'client/steam.exe'); await mkdir(path.dirname(fakeSteam)); await writeFile(fakeSteam, 'FAKE_CLIENT_NEVER_EXECUTE');
  // Windows registration casing may differ from the path returned by realpath.
  const registeredSteam = process.platform === 'win32' ? path.join(run, 'client/STEAM.EXE') : fakeSteam;
  const canonicalSteam = await realpath(fakeSteam);
  const steamConfig = configSchema.parse({ ...config, launchVia: 'steam', steamExecutable: registeredSteam });
  const steamDriver: ProcessDriver = { inspect: async () => processes, launch: async (executable, args) => {
    assert.equal(executable, canonicalSteam); assert.deepEqual(args, ['-applaunch', '730', '-tools', '-addon', 'fixture', '-condebug']);
    processes = [{ pid: 202, name: 'cs2.exe', executablePath: path.join(game, 'bin/win64/cs2.exe'), commandLine: '-steam -tools -addon fixture -condebug', createdAtUtc: null }]; return 201;
  } };
  const steamSession = await launchDebug(steamConfig, 'fixture', steamDriver); current = steamSession.sessionId;
  assert.equal(steamSession.launcher?.method, 'steam'); assert.equal(steamSession.launch.starterPid, 201);
  assert.deepEqual(steamSession.launch.observedPids, [202]); processes = [];
  await closeDebug(steamSession.sessionId, true, steamDriver); current = undefined;
  const failed: ProcessDriver = { inspect: async () => [], launch: async () => { throw new AppError('DEBUG_LAUNCH_FAILED', 'synthetic launch failure'); } };
  await assert.rejects(launchDebug(config, 'fixture', failed), error('DEBUG_LAUNCH_FAILED'));
  assert.equal((await statusDebug(undefined, driver)).activeSessionId, null);
  await assert.rejects(launchDebug(config, 'fixture', { ...failed, inspect: async () => { throw new AppError('DEBUG_PROCESS_CHECK_FAILED', 'synthetic inspection failure'); } }), error('DEBUG_PROCESS_CHECK_FAILED'));

  const changing = path.join(run, 'changing.log'); await writeFile(changing, 'before');
  const capture = captureLog(changing, 250);
  await new Promise(r => setTimeout(r, 75)); await appendFile(changing, 'after');
  await assert.rejects(capture, error('LOG_CHANGED'));
  const big = path.join(run, 'big.log'); await writeFile(big, Buffer.alloc(8 * 1024 * 1024 + 1));
  await assert.rejects(captureLog(big), error('LOG_INPUT_LIMIT'));
  const linked = path.join(game, 'linked'); await symlink(run, linked, 'junction');
  await assert.rejects(resolveLog(game, { logId: 'x', sourceKind: 'runtime', root: 'game', path: 'linked/changing.log' }), error('PATH_NOT_ALLOWED'));
  assert.equal(configSchema.safeParse({ ...config, profiles: [{ ...config.profiles[0], addon: 'fixture;quit' }] }).success, false);
  assert.equal(configSchema.safeParse({ ...config, profiles: [{ ...config.profiles[0], logs: [{ logId: 'x', sourceKind: 'runtime', root: 'game', path: '../outside.log' }] }] }).success, false);
  const report = { status: 'passed', testKind: 'synthetic_process_driver_no_game_execution', launches, reports };
  await writeFile(path.join(run, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: 'passed', testKind: report.testKind, launches, report: path.join(run, 'report.json') }));
} finally {
  processes = [];
  if (current) await closeDebug(current, true, driver).catch(() => {});
  if (configuredGameRoot === undefined) delete process.env.CS2_GAME_ROOT;
  else process.env.CS2_GAME_ROOT = configuredGameRoot;
}
