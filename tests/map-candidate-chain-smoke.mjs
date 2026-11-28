import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';

const [template, gameRoot] = process.argv.slice(2);
assert.ok(template, 'node tests/map-candidate-chain-smoke.mjs <binary-9-vmap-40-template.vmap> [CS2-game-directory]');
const parent = path.resolve('.local/closure');
await mkdir(parent, { recursive: true });
const root = await mkdtemp(path.join(parent, 'test-'));
const mapId = 'closure_demo';
const relative = `maps/mcp_created/${mapId}/${mapId}.vmap`;
const source = path.join(root, relative);
const templateRelative = 'maps/template.vmap';
await mkdir(path.join(root, 'maps'));
await copyFile(template, path.join(root, templateRelative));
const hash = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const templateSnapshot = hash(await readFile(path.join(root, templateRelative)));
const inputMap = `{work}/${relative}`;
const fixed = { mapId, kind: 'valve_map', executable: 'node', enabled: true, inputs: ['maps'] };
const tasks = [{ ...fixed, taskId: 'proof', outputDirectory: 'proof-out', artifacts: ['candidate.vmap'],
  args: ['-e', "require('fs').copyFileSync(process.argv[1], process.argv[2])", inputMap, '{output}/candidate.vmap'] }];
if (gameRoot) {
  const wrapper = 'compile-valve-staged.mjs';
  await copyFile(path.join('scripts', wrapper), path.join(root, wrapper));
  tasks.push({ ...fixed, taskId: 'valve_map', inputs: [...fixed.inputs, wrapper], timeoutMs: 600000,
    args: [`{work}/${wrapper}`, '--allow-sdk-stage', '--game-root', path.resolve(gameRoot), '--source', '{work}',
      '--entry', inputMap, '--output', '{output}'],
    versionArgs: [wrapper, '--version'], outputDirectory: 'valve-out',
    artifacts: [relative.replace(/\.vmap$/, '.vpk')] });
}
const config = path.join(root, 'projects.json');
const projectId = `closure_${randomUUID()}`;
const registered = { mapId: 'template', path: templateRelative };
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [
  { projectId, rootPath: root, sourceWritesEnabled: true, maps: [registered],
    mapTemplates: [{ templateId: 'small', mapId: registered.mapId, snapshotId: templateSnapshot, description: 'Closure fixture' }],
    buildTasks: tasks },
  { projectId: 'other', rootPath: root, maps: [registered, { mapId, path: relative }] },
] }));
const client = new Client({ name: 'map-candidate-chain-smoke', version: '1' });
const transcript = [];
try {
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [path.resolve('.local/dist/src/mcp-server/server.js')], env: { ...process.env, CS2_MCP_CONFIG: config } }));
  const map = { mapId };
  const inspected = await call('project_inspect');
  assert.ok(inspected.mapTemplates.some(t => t.templateId === 'small'));
  assert.ok(inspected.buildTasks.some(t => t.taskId === 'proof' && t.mapId === mapId && t.enabled));
  const create = await call('map_plan_create', { ...map, templateId: 'small' });
  await call('map_create_from_template', { ...map, planId: create.planId });
  const original = await readFile(source);
  const { snapshotId: rootSnapshot } = await call('map_summary', map);
  assert.equal(rootSnapshot, templateSnapshot);

  const wall = { type: 'create_world_box', coordinateSpace: 'local', origin: [1100, 0, 72],
    size: [192, 16, 144], material: 'materials/dev/reflectivity_30.vmat' };
  const wallCatalog = await requestTool('map_edit_catalog', { operationType: wall.type });
  assert.ok(wallCatalog.variants.some(variant => variant.at === 'operation' &&
    z.fromJSONSchema(variant.parameters).safeParse(wall).success));
  const a = await call('map_plan_edit', { ...map, snapshotId: rootSnapshot, operation: wall });
  await call('map_summary', { ...map, candidatePlanId: a.planId }, 'CANDIDATE_NOT_READY');
  const A = await apply(a.planId);
  const selectA = { ...map, candidatePlanId: a.planId };
  const { snapshotId } = await call('map_summary', selectA);
  assert.equal(snapshotId, A.candidateSnapshotId);
  const spatial = { kind: 'mesh', near: { center: wall.origin, radius: 2 } };
  const geometry = await call('map_geometry_catalog', { ...selectA, spatial });
  assert.equal(geometry.candidatePlanId, a.planId);
  assert.ok(geometry.objects.some(o => o.objectId === a.rootId));
  const meshA = await call('map_inspect_mesh', { ...selectA, snapshotId, meshId: a.rootId });
  const face = meshA.faces.find(f => f.normal[1] < -0.99);
  assert.equal(meshA.faces.length, 6);
  const compose = await requestTool('map_edit_catalog', { operationType: 'compose' });
  const childOperations = compose.variants.find(variant => variant.wrapper).childOperations;
  assert.deepEqual(childOperations.find(child => child.operationType === 'cut_rectangular_opening').at,
    ['operation.steps[].operation']);
  const operation = { type: 'compose', steps: [{ operation: { type: 'cut_rectangular_opening',
    objectId: meshA.meshId, topologyHash: meshA.topologyHash, faceId: face.faceId, coordinateSpace: 'world',
    min: [1068, -8, 40], max: [1132, -8, 104] } }] };
  const opening = operation.steps[0].operation;
  const openingCatalog = await requestTool('map_edit_catalog', { operationType: opening.type });
  assert.ok(openingCatalog.variants.some(variant => variant.at === 'operation.steps[].operation' &&
    z.fromJSONSchema(variant.parameters).safeParse(opening).success));
  const child = { ...map, snapshotId, baseCandidatePlanId: a.planId, operation };
  await call('map_plan_edit', { ...child, snapshotId: rootSnapshot }, 'MAP_CHANGED');
  const b = await call('map_plan_edit', child);
  const aBytes = await readFile(A.candidatePath);
  await appendFile(A.candidatePath, Buffer.from([0]));
  try { await apply(b.planId, 'CANDIDATE_CHANGED'); } finally { await writeFile(A.candidatePath, aBytes); }
  const B = await apply(b.planId);
  assert.deepEqual(await apply(b.planId), B);
  const selectB = { ...map, candidatePlanId: b.planId };
  const meshB = await call('map_inspect_mesh', { ...selectB, snapshotId: B.candidateSnapshotId, meshId: a.rootId });
  assert.equal(meshB.faces.length, 16);
  assert.equal(meshB.closed, true);
  assert.equal(B.steps[0].detail.mesh.throughHoles, 1);
  assert.notEqual(meshB.topologyHash, meshA.topologyHash);
  const c = await call('map_plan_edit', { ...child, operation: { ...wall, origin: [1500, 0, 72] } });
  const C = await apply(c.planId);
  assert.deepEqual(B.baseCandidate, { planId: a.planId, snapshotId, rootSourceSnapshotId: rootSnapshot });
  assert.deepEqual(C.baseCandidate, B.baseCandidate);
  await call('map_summary', { ...selectB, projectId: 'other' }, 'PLAN_INVALID');
  await call('map_summary', { ...selectB, mapId: 'template' }, 'PLAN_INVALID');
  await call('map_get_connections', { ...selectB, snapshotId: B.candidateSnapshotId });
  const page = await call('map_geometry_catalog', { ...selectA, spatial: { kind: 'mesh' }, limit: 1 });
  // The template or A may contain only one mesh. Use C, which always has both added walls.
  const paginated = page.nextCursor ? page : await call('map_geometry_catalog', {
    ...map, candidatePlanId: c.planId, spatial: { kind: 'mesh' }, limit: 1 });
  assert.ok(paginated.nextCursor);
  await call('map_geometry_catalog', { ...selectB, spatial: { kind: 'mesh' }, limit: 1, cursor: paginated.nextCursor }, 'INVALID_CURSOR');
  const write = { ...map, planId: c.planId, expectedSourceSnapshotId: rootSnapshot, editorClosed: true };
  await call('map_commit_candidate', { ...write, candidateSnapshotId: C.candidateSnapshotId }, 'CANDIDATE_ONLY');
  await call('map_restore_backup', write, 'CANDIDATE_ONLY');

  const initialBuild = await build('proof', a.planId);
  assert.equal(initialBuild.mapCandidate.candidateSnapshotId, A.candidateSnapshotId);
  assert.ok(!('baseCandidate' in initialBuild.mapCandidate));
  const proof = await build('proof', b.planId);
  assert.deepEqual(proof.mapCandidate.baseCandidate, B.baseCandidate);
  assert.equal(proof.mapCandidate.sourceSnapshotId, rootSnapshot);
  assert.equal(proof.mapCandidate.candidateSnapshotId, B.candidateSnapshotId);
  assert.equal(proof.artifacts[0].sha256.toUpperCase(), B.candidateSnapshotId);
  await appendFile(source, Buffer.from([0]));
  try {
    assert.equal((await call('map_summary', selectB)).snapshotId, B.candidateSnapshotId);
    const stale = await call('build_start', { taskId: 'proof', mapCandidate: { mapId, planId: b.planId } });
    assert.equal(stale.failureCode, 'BUILD_MAP_INPUT_MISMATCH');
  } finally { await writeFile(source, original); }
  assert.equal(hash(await readFile(source)), rootSnapshot);
  assert.equal(hash(await readFile(A.candidatePath)), A.candidateSnapshotId);
  const evidence = { root, plans: [a.planId, b.planId, c.planId], wallFaces: [meshA.faces.length, meshB.faces.length],
    proof: proof.buildId, candidateSnapshotId: B.candidateSnapshotId };
  console.log(JSON.stringify(evidence));
  if (gameRoot) {
    const valve = await build('valve_map', b.planId);
    assert.equal(valve.mapCandidate.candidateSnapshotId, B.candidateSnapshotId);
    console.log(JSON.stringify({ valve: valve.buildId, vpk: valve.artifacts[0].path }));
  }
} finally {
  await client.close();
  await writeFile(path.join(root, 'transcript.json'), JSON.stringify(transcript, null, 2));
}

function call(name, args = {}, expected) {
  return requestTool(name, { projectId, ...args }, expected);
}

async function requestTool(name, request, expected) {
  const result = await client.callTool({ name, arguments: request }, undefined, { timeout: 120000 });
  const data = result.structuredContent;
  transcript.push({ name, request, state: data?.state, code: data?.code ?? data?.failureCode });
  const detail = `${name} ${JSON.stringify(data ?? result.content)}`;
  if (expected) {
    assert.ok(result.isError, detail);
    assert.equal(data?.code, expected, detail);
  } else assert.ok(!result.isError, detail);
  return data;
}

function apply(planId, expected) {
  return call('map_apply_edit', { mapId, planId }, expected);
}

async function build(taskId, planId) {
  const started = await call('build_start', { taskId, mapCandidate: { mapId, planId } });
  assert.equal(started.state, 'queued', JSON.stringify(started));
  console.log(JSON.stringify({ taskId, buildId: started.buildId }));
  const deadline = Date.now() + 620000;
  while (Date.now() < deadline) {
    const status = await call('build_status', { buildId: started.buildId });
    if (['failed', 'succeeded', 'interrupted'].includes(status.state)) {
      assert.equal(status.state, 'succeeded', JSON.stringify(status));
      return status;
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  assert.fail(`Build timed out: ${started.buildId}`);
}
