import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [template = 'tests/fixtures/editable.vmap', gameRoot] = process.argv.slice(2);
const hash = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const root = await mkdtemp(path.resolve('.local/promotion-smoke-'));
const source = path.join(root, 'maps/promotion_fixture.vmap'), relative = 'maps/promotion_fixture.vmap';
const material = 'materials/dev/reflectivity_30.vmat';
const asset = path.join(root, 'assets', material + '_c'), resourceBytes = Buffer.from('offline resource identity');
await mkdir(path.dirname(source), { recursive: true });
await mkdir(path.dirname(asset), { recursive: true });
await copyFile(template, source);
console.log(JSON.stringify({ templateSource: path.resolve(template), isolatedSource: source }));
await writeFile(asset, resourceBytes);
const original = await readFile(source), templateHash = hash(await readFile(template));
const projectId = 'promotion_' + randomUUID(), mapId = 'promotion_fixture';
const configFile = path.join(root, 'projects.json');
const buildTasks = [];
if (gameRoot) {
  await copyFile('scripts/compile-valve-staged.mjs', path.join(root, 'compile-valve-staged.mjs'));
  buildTasks.push({ taskId: 'valve_map', mapId, kind: 'valve_map', executable: 'node', enabled: true,
    inputs: ['maps', 'compile-valve-staged.mjs'], outputDirectory: 'valve-out', timeoutMs: 600000,
    artifacts: [relative.replace(/\.vmap$/, '.vpk')],
    args: ['{work}/compile-valve-staged.mjs', '--allow-sdk-stage', '--game-root', path.resolve(gameRoot),
      '--source', '{work}', '--entry', '{work}/' + relative, '--output', '{output}'] });
}
await writeFile(configFile, JSON.stringify({ configVersion: 1, projects: [
  { projectId, rootPath: root, sourceWritesEnabled: true, maps: [{ mapId, path: relative }, { mapId: 'other', path: relative }],
    assetSources: [{ kind: 'addon', gameAddonRoot: path.join(root, 'assets') }], buildTasks },
  { projectId: 'readonly', rootPath: root, maps: [{ mapId, path: relative }] },
] }));
const client = new Client({ name: 'candidate-promotion-smoke', version: '1' });
const transcript = [];
let preview, nativeBuild;
try {
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [path.resolve('.local/dist/src/mcp-server/server.js')], env: { ...process.env, CS2_MCP_CONFIG: configFile }, stderr: 'pipe' }));
  const initial = await call('map_summary');
  const wall = { type: 'create_world_box', coordinateSpace: 'local', origin: [1100, 0, 72], size: [192, 16, 144], material };
  const A = await edit(initial.snapshotId, wall, undefined, [material]);
  const mesh = await call('map_inspect_mesh', { candidatePlanId: A.planId, snapshotId: A.candidateSnapshotId, meshId: A.rootId });
  const face = mesh.faces.find(item => item.normal[1] < -0.99);
  const B = await edit(A.candidateSnapshotId, { type: 'compose', steps: [{ operation: {
    type: 'cut_rectangular_opening', objectId: A.rootId, topologyHash: mesh.topologyHash, faceId: face.faceId,
    coordinateSpace: 'world', min: [1068, -8, 40], max: [1132, -8, 104],
  } }] }, A.planId);
  const C = await edit(B.candidateSnapshotId, { type: 'create_entity', className: 'info_target',
    coordinateSpace: 'local', origin: [1100, 0, 160], targetName: 'promotion_marker' }, B.planId);
  preview = await call('map_preview_commit', { candidatePlanId: C.planId });
  assert.notEqual(preview.planId, C.planId);
  assert.equal(preview.sourceSnapshotId, initial.snapshotId);
  assert.equal(preview.candidateSnapshotId, C.candidateSnapshotId);
  assert.deepEqual(preview.chain.map(item => item.planId), [A.planId, B.planId, C.planId]);
  assert.ok(preview.chain[1].operations.includes('cut_rectangular_opening'));
  assert.ok(preview.difference.changeCount > 0);
  assert.ok(preview.difference.addedElements > 0);
  assert.equal(hash(await readFile(preview.difference.artifactPath)), preview.difference.artifactSha256);
  assert.equal(hash(await readFile(preview.baselinePath)), initial.snapshotId);
  assert.deepEqual(await readFile(preview.candidatePath), await readFile(C.candidatePath));
  assert.deepEqual(await readFile(source), original);
  const write = { ...preview.commitArguments, editorClosed: true };
  const restore = { planId: preview.planId, expectedSourceSnapshotId: C.candidateSnapshotId, editorClosed: true };

  // A leftover directory must not hide a valid edit record. Two valid records must stop before writing.
  const shadow = path.join(path.dirname(path.dirname(preview.candidatePath)), A.planId);
  await mkdir(shadow);
  const direct = { planId: A.planId, expectedSourceSnapshotId: initial.snapshotId,
    candidateSnapshotId: A.candidateSnapshotId, editorClosed: true };
  try {
    await call('map_commit_candidate', direct);
    assert.equal(hash(await readFile(source)), A.candidateSnapshotId);
    await call('map_restore_backup', { planId: A.planId, expectedSourceSnapshotId: A.candidateSnapshotId, editorClosed: true });
    assert.deepEqual(await readFile(source), original);
    const shadowPlan = path.join(shadow, 'plan.json');
    const record = JSON.parse(await readFile(path.join(path.dirname(preview.candidatePath), 'plan.json'), 'utf8'));
    record.planId = A.planId;
    record.difference.artifactPath = path.join(shadow, 'semantic-diff.json');
    await writeFile(shadowPlan, JSON.stringify(record));
    try {
      await call('map_commit_candidate', direct, 'PLAN_CONFLICT');
      await call('map_restore_backup', { planId: A.planId, expectedSourceSnapshotId: A.candidateSnapshotId,
        editorClosed: true }, 'PLAN_CONFLICT');
      assert.deepEqual(await readFile(source), original);
    } finally { await unlink(shadowPlan); }
  } finally { await rmdir(shadow); }

  await call('map_restore_backup', restore, 'NOT_COMMITTED');
  await call('map_commit_candidate', { ...write, projectId: 'readonly' }, 'SOURCE_WRITES_DISABLED');
  await call('map_preview_commit', { candidatePlanId: C.planId, mapId: 'other' }, 'PLAN_INVALID');
  await call('map_commit_candidate', { ...write, mapId: 'other' }, 'PLAN_INVALID');
  await call('map_commit_candidate', { ...write, candidateSnapshotId: '0'.repeat(64) }, 'CANDIDATE_CHANGED');
  await call('map_commit_candidate', { ...write, expectedSourceSnapshotId: B.candidateSnapshotId }, 'MAP_CHANGED');
  await changed(source, async () => {
    await call('map_preview_commit', { candidatePlanId: C.planId }, 'MAP_CHANGED');
    await call('map_commit_candidate', write, 'MAP_CHANGED');
  });
  await changed(A.candidatePath, async () => {
    await call('map_preview_commit', { candidatePlanId: C.planId }, 'CANDIDATE_CHANGED');
    await call('map_commit_candidate', write, 'CANDIDATE_CHANGED');
  });
  await changed(path.join(path.dirname(B.candidatePath), 'baseline.vmap'), () => call('map_commit_candidate', write, 'BASELINE_CHANGED'));
  await changed(path.join(path.dirname(B.candidatePath), 'report.json'), () => call('map_commit_candidate', write, 'CANDIDATE_CHANGED'), '\n');
  await changed(preview.candidatePath, () => call('map_commit_candidate', write, 'CANDIDATE_CHANGED'));
  await changed(preview.difference.artifactPath, () => call('map_commit_candidate', write, 'PLAN_INVALID'), '\n');
  await changed(asset, () => call('map_commit_candidate', write, 'RESOURCE_CHANGED'));
  const lock = path.join(path.dirname(preview.candidatePath), 'source.lock');
  await writeFile(lock, '', { flag: 'wx' });
  try { await call('map_commit_candidate', write, 'SOURCE_BUSY'); } finally { await unlink(lock); }
  assert.deepEqual(await readFile(source), original);
  const committed = await call('map_commit_candidate', write);
  assert.equal(committed.beforeSnapshotId, initial.snapshotId);
  assert.equal(committed.afterSnapshotId, C.candidateSnapshotId);
  assert.equal(hash(await readFile(committed.backupPath)), initial.snapshotId);
  const finalBytes = await readFile(C.candidatePath);
  assert.deepEqual(await readFile(source), finalBytes);
  const opened = await call('map_inspect_mesh', { snapshotId: C.candidateSnapshotId, meshId: A.rootId });
  assert.equal(opened.faces.length, 16);
  const markers = await call('map_find_entities', { targetName: 'promotion_marker', spatial: {} });
  assert.equal(markers.total, 1);
  // Once promoted, new work starts from that source snapshot, not the old root.
  const D = await edit(C.candidateSnapshotId, { type: 'create_entity', className: 'info_target',
    coordinateSpace: 'local', origin: [1500, 0, 160], targetName: 'next_source_marker' });
  const next = await call('map_preview_commit', { candidatePlanId: D.planId });
  assert.equal(next.sourceSnapshotId, C.candidateSnapshotId);
  assert.equal(next.chain.length, 1);
  await call('map_commit_candidate', { ...next.commitArguments, editorClosed: true });
  await call('map_restore_backup', restore, 'MAP_CHANGED');
  await call('map_restore_backup', { planId: next.planId, expectedSourceSnapshotId: D.candidateSnapshotId, editorClosed: true });
  assert.deepEqual(await readFile(source), finalBytes);
  if (gameRoot) {
    const started = await call('build_start', { taskId: 'valve_map' });
    assert.equal(started.state, 'queued', JSON.stringify(started));
    const deadline = Date.now() + 620000;
    for (;;) {
      assert.ok(Date.now() < deadline, 'Valve build exceeded the test deadline');
      nativeBuild = await call('build_status', { buildId: started.buildId });
      if (!['queued', 'running'].includes(nativeBuild.state)) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.equal(nativeBuild.state, 'succeeded', JSON.stringify(nativeBuild));
  }
  await changed(source, () => call('map_restore_backup', restore, 'MAP_CHANGED'));
  // Successful retries and recovery must survive changes to historical inputs.
  const hidden = C.candidatePath + '.hidden';
  await rename(C.candidatePath, hidden);
  try {
    await changed(asset, async () => {
      assert.deepEqual(await call('map_commit_candidate', write), committed);
      const restored = await call('map_restore_backup', restore);
      assert.deepEqual(await readFile(source), original);
      assert.deepEqual(await readFile(restored.backupPath), finalBytes);
      assert.deepEqual(await call('map_restore_backup', restore), restored);
      await call('map_commit_candidate', write, 'MAP_CHANGED');
    });
  } finally { await rename(hidden, C.candidatePath); }
  assert.equal(hash(await readFile(template)), templateHash);
  console.log(JSON.stringify({ status: 'passed', root, promotionPlanId: preview.planId,
    chain: [A.planId, B.planId, C.planId], rootSnapshot: initial.snapshotId, finalSnapshot: C.candidateSnapshotId,
    restoredByteExact: true, valveBuildId: nativeBuild?.buildId ?? null, hammer: 'not_run' }));
} finally {
  await client.close();
  await writeFile(path.join(root, 'report.json'), JSON.stringify({ preview, nativeBuild, transcript }, null, 2));
}

async function call(name, args = {}, expected) {
  const identity = name.startsWith('build_') ? { projectId } : { projectId, mapId };
  const result = await client.callTool({ name, arguments: { ...identity, ...args } }, undefined, { timeout: 120000 });
  const data = result.structuredContent;
  transcript.push({ name, expected, code: data?.code, status: data?.status });
  assert.equal(Boolean(result.isError), Boolean(expected), `${name}: ${JSON.stringify(data ?? result.content)}`);
  if (expected) assert.equal(data.code, expected, JSON.stringify(data));
  return data;
}
async function edit(snapshotId, operation, baseCandidatePlanId, selectedMaterials) {
  const plan = await call('map_plan_edit', { snapshotId, operation, baseCandidatePlanId, selectedMaterials });
  return call('map_apply_edit', { planId: plan.planId });
}
async function changed(file, check, suffix = Buffer.from([0])) {
  const bytes = await readFile(file);
  await appendFile(file, suffix);
  try { await check(); } finally { await writeFile(file, bytes); }
}
