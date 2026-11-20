import assert from 'node:assert/strict';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, symlink, realpath } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workspace } from '../src/mcp-server/config.js';
import { buildRoot, buildDir, checkInputBytes } from '../src/mcp-server/build-storage.js';
import { digest } from '../src/mcp-server/script-project-fs.js';
import { patchRoot } from '../src/mcp-server/patches.js';
import { buildTask } from '../src/mcp-server/build-schemas.js';

await mkdir(buildRoot, { recursive: true });
checkInputBytes(256 * 1024 * 1024);
assert.throws(() => checkInputBytes(256 * 1024 * 1024 + 1), { code: 'BUILD_INPUT_LIMIT' });
const run = await mkdtemp(path.join(buildRoot, 'test-')), root = path.join(run, 'fixture with spaces');
await mkdir(path.join(root, 'src'), { recursive: true });
await mkdir(path.join(root, 'empty-cwd'));
const original = 'export const value: number = 1;\n';
await writeFile(path.join(root, 'src/main.ts'), original);
await writeFile(path.join(root, 'src/helper.ts'), 'export const helper: number = 1;\n');
await writeFile(path.join(root, 'runner.mjs'), await readFile(path.join(workspace, 'tests/fixtures/build/runner.mjs')));
await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'self-authored-build-fixture', version: '1.0.0', type: 'module' }));
await writeFile(path.join(root, 'package-lock.json'), '{"lockfileVersion":3,"packages":{}}');
const task = (taskId: string, mode: string, extra: object = {}) => ({ taskId, kind: 'script_bundle', executable: 'node',
  args: ['{work}/runner.mjs', mode, '{output}'], inputs: ['runner.mjs', 'src', 'package.json', 'package-lock.json'],
  outputDirectory: 'out', artifacts: ['main.js'], enabled: true, ...extra });
const tasks = [task('ok', 'ok'), task('slow', 'slow'), task('fail', 'fail'), task('missing', 'missing'), task('mutate', 'mutate'),
  task('timeout', 'tree', { timeoutMs: 800 }), task('flood', 'flood'), task('disabled', 'ok', { enabled: false }),
  task('deps', 'ok', { inputs: ['node_modules/missing-dependency'] }),
  task('map', 'ok', { kind: 'valve_map', outputDirectory: 'map-out' }), task('resource', 'ok', { kind: 'valve_resource', outputDirectory: 'resource-out' })];
const mapFile = 'fixture.vmap', mapId = 'fixture';
tasks.push(task('empty-cwd', 'ok', { workingDirectory: 'empty-cwd', inputs: ['empty-cwd', 'runner.mjs'],
  args: ['-e', "require('fs').writeFileSync(process.argv[1], process.cwd())", '{output}/main.js'] }));
const mapSource = path.join(root, mapFile);
const baseline = Buffer.from([0, 1, 255]), edited = Buffer.from([0, 2, 255]);
await writeFile(mapSource, baseline);
tasks.push(task('overlay_map', 'ok', { kind: 'valve_map', mapId, inputs: [mapFile, 'src'],
  args: ['-e', "require('fs').copyFileSync(process.argv[1], process.argv[2])", mapFile, '{output}/copy.bin'],
  artifacts: ['copy.bin'] }));
const configFile = path.join(run, 'config.json'), projectId = `build_${randomUUID()}`;
await writeFile(configFile, JSON.stringify({ configVersion: 1, projects: [{ projectId, rootPath: root, maps: [{ mapId, path: mapFile }], buildTasks: tasks,
  textFiles: [{ fileId: 'main', path: 'src/main.ts' }, { fileId: 'helper', path: 'src/helper.ts' }] }, { projectId: 'other', rootPath: root, maps: [] }] }));
let client: Client;
async function connect() {
  client = new Client({ name: 'p4-build-smoke', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')],
    env: { ...process.env as Record<string, string>, CS2_MCP_CONFIG: configFile }, stderr: 'pipe' }));
}
let calls = 0; const reports: Record<string, unknown> = {};
async function call(name: string, args: object, error?: string) {
  calls++; const result = await client.callTool({ name, arguments: { projectId, ...args } }), v = result.structuredContent as any;
  if (error) { assert.ok(result.isError, JSON.stringify(result)); assert.equal(v.code, error, JSON.stringify(v)); }
  else assert.ok(!result.isError, JSON.stringify(v));
  return v;
}
async function finish(buildId: string) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const v = await call('build_status', { buildId });
    if (['failed', 'succeeded', 'interrupted'].includes(v.state)) { reports[buildId] = v; return v; }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Worker did not finish: ${buildId}`);
}
try {
  await connect(); const tools = (await client!.listTools()).tools;
  assert.equal(tools.find(v => v.name === 'build_start')?.annotations?.readOnlyHint, false);
  assert.equal(tools.find(v => v.name === 'build_status')?.annotations?.readOnlyHint, true);
  const inspected = await call('project_inspect', {}); assert.equal(inspected.buildTasks.length, tasks.length);
  const emptyCwd = await finish((await call('build_start', { taskId: 'empty-cwd' })).buildId);
  assert.equal(emptyCwd.state, 'succeeded', JSON.stringify(emptyCwd));
  await call('build_start', { taskId: 'disabled' }, 'BUILD_DISABLED');
  await call('build_start', { taskId: 'unknown' }, 'BUILD_TASK_NOT_FOUND');
  const invalid = await client!.callTool({ name: 'build_start', arguments: { projectId, taskId: 'ok', args: ['unregistered'] } }); assert.ok(invalid.isError);
  const slow = await call('build_start', { taskId: 'slow' });
  await call('build_start', { taskId: 'ok' }, 'BUILD_BUSY');
  await client!.close(); await connect(); // Worker must survive MCP restart.
  const success = await finish(slow.buildId); assert.equal(success.state, 'succeeded', JSON.stringify(success));
  assert.equal(success.validation.deployment, 'not_run'); assert.equal(success.validation.runtimeIdentity, 'unknown');
  assert.equal(success.artifacts.length, 1); assert.ok(success.tool.version.startsWith('v24.'));
  assert.equal(success.dependencies[0].version, '1.0.0');
  assert.equal(await readFile(path.join(root, 'src/main.ts'), 'utf8'), original);
  await call('build_status', { projectId: 'other', buildId: slow.buildId }, 'BUILD_PROJECT_MISMATCH');
  const before = await call('text_read', { fileId: 'main' });
  const candidate = await call('text_create_candidate', { fileId: 'main', snapshotId: before.snapshotId, edits: [{ oldText: '= 1', newText: '= 2' }] });
  // Exercise the build boundary with a synthetic published edit record and binary input.
  const planId = randomUUID(), editDir = path.join(patchRoot, 'edits', planId);
  await mkdir(editDir, { recursive: true });
  const operation = { type: 'update_entity', className: 'point_worldtext', coordinateSpace: 'local', entityId: randomUUID(), message: 'new' };
  const changes = [{ path: 'message', before: 'old', after: 'new' }];
  const plan = { schemaVersion: 5, operation, changes, snapshotId: digest(baseline), planId, projectId, mapId, sourcePath: await realpath(mapSource) };
  const candidatePath = path.join(editDir, 'candidate.vmap');
  const report = { schemaVersion: 5, operation, changes, status: 'candidate_ready', sourceUnchanged: true,
    sourceSnapshotId: plan.snapshotId, candidateSnapshotId: digest(edited), hammer: 'not_run', compile: 'not_run', gameplay: 'not_run',
    planId, planHash: digest(JSON.stringify(plan)), candidatePath };
  await writeFile(path.join(editDir, 'plan.json'), JSON.stringify(plan));
  await writeFile(path.join(editDir, 'report.json'), JSON.stringify(report));
  await writeFile(candidatePath, edited);
  const mapArgs = { taskId: 'overlay_map', mapCandidate: { mapId, planId }, candidatePlanId: candidate.planId };
  await call('build_start', { ...mapArgs, taskId: 'ok' }, 'BUILD_MAP_TASK_MISMATCH');
  const otherPlan = { ...plan, mapId: 'other_map' };
  await writeFile(path.join(editDir, 'plan.json'), JSON.stringify(otherPlan));
  const mismatch = await call('build_start', mapArgs, 'PLAN_INVALID');
  assert.ok(mismatch.message.includes('other_map') && mismatch.message.includes(mapId));
  await writeFile(path.join(editDir, 'plan.json'), JSON.stringify(plan));
  const mapped = await finish((await call('build_start', mapArgs)).buildId);
  assert.equal(mapped.state, 'succeeded', JSON.stringify(mapped));
  assert.equal(mapped.mapCandidate.planId, planId);
  assert.equal(mapped.candidate.planId, candidate.planId);
  assert.equal(mapped.artifacts[0].sha256, digest(edited));
  assert.deepEqual(await readFile(mapSource), baseline);
  await writeFile(candidatePath, baseline);
  assert.equal((await call('build_start', mapArgs)).failureCode, 'CANDIDATE_CHANGED');
  const overlay = await call('build_start', { taskId: 'ok', candidatePlanId: candidate.planId });
  const over = await finish(overlay.buildId); assert.equal(over.state, 'succeeded', JSON.stringify(over));
  assert.equal(over.candidate.planId, candidate.planId);
  assert.match(await readFile(path.join(buildDir(overlay.buildId), 'work/out/main.js'), 'utf8'), /= 2/);
  assert.equal(await readFile(path.join(root, 'src/main.ts'), 'utf8'), original);
  await writeFile(path.join(root, 'src/main.ts'), original.replace('= 1', '= 9'));
  const stale = await call('build_start', { taskId: 'ok', candidatePlanId: candidate.planId });
  assert.equal(stale.failureCode, 'BUILD_CANDIDATE_CHANGED');
  await writeFile(path.join(root, 'src/main.ts'), original);
  const helperBefore = await call('text_read', { fileId: 'helper' });
  const batch = await call('text_create_batch', { files: [
    { fileId: 'main', snapshotId: before.snapshotId, edits: [{ oldText: '= 1', newText: '= 3' }] },
    { fileId: 'helper', snapshotId: helperBefore.snapshotId, edits: [{ oldText: '= 1', newText: '= 4' }] }
  ] });
  const batchRun = await call('build_start', { taskId: 'ok', candidateBatchId: batch.batchId });
  const batchResult = await finish(batchRun.buildId); assert.equal(batchResult.state, 'succeeded', JSON.stringify(batchResult));
  assert.equal(batchResult.candidateBatch.batchSnapshotId, batch.batchSnapshotId);
  assert.match(await readFile(path.join(buildDir(batchRun.buildId), 'work/src/helper.ts'), 'utf8'), /= 4/);
  assert.match(await readFile(path.join(root, 'src/helper.ts'), 'utf8'), /= 1/);
  for (const [taskId, code] of [['fail', 'BUILD_EXIT_NONZERO'], ['missing', 'BUILD_REQUIRED_FILE_MISSING'], ['mutate', 'BUILD_INPUT_MUTATED'], ['timeout', 'BUILD_TIMEOUT'], ['flood', 'BUILD_OUTPUT_LIMIT'], ['deps', 'BUILD_INPUT_MISSING']]) {
    const started = await call('build_start', { taskId }), result = await finish(started.buildId);
    assert.equal(result.state, 'failed', JSON.stringify(result)); assert.equal(result.failureCode, code, JSON.stringify(result)); assert.equal(result.artifacts.length, 0);
    assert.equal(result.terminationConfirmed, true, JSON.stringify(result));
    if (taskId === 'deps') {
      assert.match(started.failureMessage, /missing-dependency/);
      assert.equal(result.failureMessage, started.failureMessage);
    }
    assert.ok(!JSON.stringify(result).includes('TEST_BUILD_SECRET'));
    if (taskId === 'timeout') {
      const pid = Number(await readFile(path.join(buildDir(started.buildId), 'work/descendant.pid'), 'utf8'));
      assert.throws(() => process.kill(pid, 0));
    }
  }
  for (const taskId of ['map', 'resource']) {
    const started = await call('build_start', { taskId }), result = await finish(started.buildId); assert.equal(result.state, 'succeeded');
  }
  await writeFile(path.join(buildDir(overlay.buildId), 'work/out/main.js'), 'tampered');
  await call('build_status', { buildId: overlay.buildId }, 'BUILD_ARTIFACT_CHANGED');
  await writeFile(path.join(buildDir(slow.buildId), 'build.log'), 'tampered');
  await call('build_status', { buildId: slow.buildId }, 'BUILD_LOG_CHANGED');
  for (const input of ['../escape', 'C:/escape', '.git/config']) assert.equal(buildTask.safeParse(task('bad', 'ok', { inputs: [input] })).success, false);
  await symlink(path.join(root, 'src'), path.join(root, 'linked'), 'junction');
  // New server config verifies the normal input-copy path also rejects junctions.
  const cfg = JSON.parse(await readFile(configFile, 'utf8')); cfg.projects[0].buildTasks.push(task('linked', 'ok', { inputs: ['linked'] }));
  await writeFile(configFile, JSON.stringify(cfg)); await client!.close(); await connect();
  const linked = await call('build_start', { taskId: 'linked' }); assert.equal(linked.failureCode, 'PATH_NOT_ALLOWED');
  assert.equal(await readFile(path.join(root, 'src/main.ts'), 'utf8'), original);
  await writeFile(path.join(run, 'report.json'), JSON.stringify({ status: 'passed', testKind: 'self_authored_node_typescript_strip_not_valve_or_rollup', calls, reports }, null, 2));
  console.log(JSON.stringify({ status: 'passed', calls, report: path.join(run, 'report.json') }));
} finally { await client!.close(); }
