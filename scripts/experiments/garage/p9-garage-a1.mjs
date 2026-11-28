import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

// Use the frozen A0 output, so this script can be rerun after the Hammer copy has been edited.
const manifestPath = process.argv[2] ?? '.local/p9/garage-latest.json';
const baseline = JSON.parse(await readFile(manifestPath, 'utf8'));
const source = baseline.map;
assert.equal((await query('summary', source, {}, z.any())).snapshotId, baseline.snapshotId);
await mkdir('.local/p9', { recursive: true });
const directory = await mkdtemp(path.resolve('.local/p9/garage-a1-'));
const configPath = path.join(directory, 'projects.json');
const baselinePath = path.join(directory, 'baseline.vmap');
await copyFile(source, baselinePath, constants.COPYFILE_EXCL);
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{ projectId: 'p9_a1', rootPath: directory,
  maps: [{ mapId: 'garage', path: 'baseline.vmap' }], sourceWritesEnabled: true }] }), { flag: 'wx' });

const client = new Client({ name: 'p9-a1-garage', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe' }));
const identity = { projectId: 'p9_a1', mapId: 'garage' };
async function call(name, args, expectedError) {
  const result = await client.callTool({ name, arguments: { ...identity, ...args } });
  if (expectedError) {
    assert.equal(result.isError, true, JSON.stringify(result));
    if (result.structuredContent) assert.equal(result.structuredContent.code, expectedError);
    else assert.equal(expectedError, 'INVALID_ARGUMENT'); // SDK may reject malformed tool input directly.
  } else assert.ok(!result.isError, JSON.stringify(result.structuredContent ?? result.content));
  return result.structuredContent;
}
const material = 'materials/dev/dev_measuregeneric01.vmat';
const dimensions = { length: 512, width: 256, rise: 128, material };
const wedge = { type: 'create_world_wedge', coordinateSpace: 'local', origin: [-512, 0, 0], yaw: 0, ...dimensions };
const plan = operation => call('map_plan_edit', { snapshotId: baseline.snapshotId, operation });
const apply = planId => call('map_apply_edit', { planId });

try {
  await call('map_plan_edit', { snapshotId: baseline.snapshotId, operation: { ...wedge, rise: 0 } }, 'INVALID_ARGUMENT');
  await call('map_plan_edit', { snapshotId: baseline.snapshotId, operation: { ...wedge, origin: [32760, 0, 0] } }, 'INVALID_SIZE');
  await call('map_plan_edit', { snapshotId: baseline.snapshotId, operation: { ...wedge, material: 'materials/dev/missing.vmat' } }, 'MATERIAL_NOT_FOUND');

  // Exercise the standalone path and a wedge under a rotated group independently of the garage replacement.
  const standalone = await plan({ ...wedge, yaw: -90 });
  assert.deepEqual(standalone.wedges[0].top, [-512, -512, 128]);
  const standaloneCandidate = await apply(standalone.planId);
  assert.deepEqual(standaloneCandidate.wedges, standalone.wedges);
  assert.equal((await apply(standalone.planId)).candidateSnapshotId, standaloneCandidate.candidateSnapshotId);

  const grouped = await plan({ type: 'create_mesh_group', coordinateSpace: 'local', origin: [1024, 512, 32], angles: [0, 90, 0], parts: [
    { shape: 'wedge', origin: [64, 0, 0], yaw: 0, length: 192, width: 96, rise: 48, material },
    { origin: [320, 0, 24], size: [128, 96, 48], material }
  ] });
  const groupedCandidate = await apply(grouped.planId);
  const groupMeshId = grouped.memberIds[0];
  const groupPage = await query('geometry', groupedCandidate.candidatePath, { spatial: { kind: 'mesh' }, limit: 50 }, z.any());
  const placed = groupPage.objects.find(o => o.objectId === groupMeshId);
  assert.equal(placed.parentId, grouped.rootId);
  function near(actual, expected) {
    assert.equal(actual.length, expected.length);
    actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 0.001, `${actual} != ${expected}`));
  }
  near(placed.bounds.min, [976, 576, 32]);
  near(placed.bounds.max, [1072, 768, 80]);
  near(grouped.wedges[0].top, [1024, 768, 80]);

  const replacement = await plan({ type: 'compose', steps: [
    { operation: { type: 'delete_objects', objectIds: [baseline.aliases.ramp] } },
    { alias: 'garage_wedge', operation: wedge }
  ] });
  const candidate = await apply(replacement.planId);
  const meshId = candidate.aliases.garage_wedge;
  const readback = await query('mesh', candidate.candidatePath, { snapshotId: candidate.candidateSnapshotId, meshId }, z.any());
  assert.equal(readback.vertices.length, 6);
  assert.deepEqual(readback.faces.map(face => face.edges.length), [4, 4, 4, 3, 3]);
  assert.equal(readback.topology.edgeNextIndices.length, 18);
  assert.deepEqual(readback.diagnostics, []);
  const center = [512 * 2 / 3, 0, 128 / 3];
  for (const face of readback.faces) {
    const distance = face.normal.reduce((sum, n, i) => sum + n * (face.vertices[0][i] - center[i]), 0);
    assert.ok(distance > 0, `face ${face.faceId} normal faces inward`);
    assert.equal(face.material, material);
    assert.equal(face.uv.length, face.vertices.length);
    const [a, b, c] = face.uv;
    assert.ok(Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 0);
  }
  const page = await query('geometry', candidate.candidatePath, { spatial: { kind: 'mesh' }, limit: 50 }, z.any());
  const ramp = page.objects.find(object => object.objectId === meshId);
  assert.ok(page.objects.every(object => object.objectId !== baseline.aliases.ramp));
  const floor = page.objects.find(object => object.objectId === baseline.aliases.garage_floor);
  assert.deepEqual(ramp.bounds.min, [-512, -128, 0]);
  assert.deepEqual(ramp.bounds.max, [0, 128, 128]);
  assert.equal(ramp.bounds.max[0], floor.bounds.min[0]);
  assert.equal(ramp.bounds.max[2], floor.bounds.max[2]);
  assert.deepEqual(replacement.steps[1].detail.wedges[0].top, [0, 0, 128]);
  await call('map_commit_candidate', { planId: replacement.planId, candidateSnapshotId: candidate.candidateSnapshotId,
    expectedSourceSnapshotId: baseline.snapshotId, editorClosed: true }, 'CANDIDATE_ONLY');
  assert.equal((await query('summary', baselinePath, {}, z.any())).snapshotId, baseline.snapshotId);
  assert.equal((await query('summary', source, {}, z.any())).snapshotId, baseline.snapshotId);

  const map = path.join(directory, 'mcp_garage_a1.vmap');
  await copyFile(candidate.candidatePath, map, constants.COPYFILE_EXCL);
  const summary = await query('summary', map, {}, z.any());
  assert.equal(summary.snapshotId, candidate.candidateSnapshotId);
  const report = { directory, map, source, sourceSnapshotId: baseline.snapshotId, snapshotId: summary.snapshotId,
    planId: replacement.planId, candidatePath: candidate.candidatePath, ramp: replacement.steps[1].detail.wedges[0],
    standalone, grouped: { planId: grouped.planId, candidatePath: groupedCandidate.candidatePath, placement: placed },
    hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' };
  await writeFile(path.join(directory, 'ramp-mesh.json'), JSON.stringify(readback, null, 2), { flag: 'wx' });
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ map, snapshotId: summary.snapshotId, directory, planId: replacement.planId, ramp: report.ramp }));
} finally {
  await client.close();
}
