import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const reportPath = process.argv[2];
assert.ok(reportPath, '请传入 A2 生成目录中的 report.json');
const a2 = JSON.parse(await readFile(reportPath, 'utf8'));
const directory = await mkdtemp(path.resolve('.local/p9/garage-shapes-'));
const source = path.join(directory, 'baseline.vmap');
await copyFile(a2.map, source, constants.COPYFILE_EXCL);
const snapshotOf = async file => (await query('summary', file, {}, z.any())).snapshotId;
assert.equal(await snapshotOf(source), a2.snapshotId);
const configPath = path.join(directory, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId: 'p9_shapes', rootPath: directory, maps: [{ mapId: 'garage', path: 'baseline.vmap' }]
}] }), { flag: 'wx' });

const client = new Client({ name: 'p9-garage-shapes', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe' }));
async function call(name, args, error) {
  const result = await client.callTool({ name, arguments: { projectId: 'p9_shapes', mapId: 'garage', ...args } });
  if (error) {
    assert.equal(result.isError, true, JSON.stringify(result));
    assert.equal(result.structuredContent?.code, error);
  } else assert.ok(!result.isError, JSON.stringify(result.structuredContent ?? result.content));
  return result.structuredContent;
}
const grid = 'materials/dev/dev_measuregeneric01.vmat';
const gray = 'materials/dev/reflectivity_30.vmat';
const face = (vertices, material = grid) => ({ type: 'create_world_face', coordinateSpace: 'local', vertices, material });
const triangle = face([[-632, 384, 16], [-536, 384, 16], [-536, 384, 112]]);
const quad = face([[-480, 384, 16], [-352, 384, 16], [-352, 384, 112], [-480, 384, 112]], gray);
const wedge = { type: 'create_world_wedge', coordinateSpace: 'local', origin: [-640, 224, 0],
  yaw: 0, length: 192, width: 144, rise: 96, material: grid };
const stairs = { type: 'create_stairs', coordinateSpace: 'local', origin: [128, 208, 128], yaw: 0, stepCount: 8,
  treadDepth: 24, width: 96, riserHeight: 8, joinSteps: true, material: grid };
const plan = operation => call('map_plan_edit', { snapshotId: a2.snapshotId, operation });
const apply = planId => call('map_apply_edit', { planId });
const mesh = (result, meshId) => query('mesh', result.candidatePath, { snapshotId: result.candidateSnapshotId, meshId }, z.any());

try {
  for (const vertices of [
    [[0, 0, 0], [64, 0, 0], [128, 0, 0]],
    [[0, 0, 0], [64, 64, 0], [0, 64, 0], [64, 0, 0]],
    [[0, 0, 0], [64, 0, 0], [64, 64, 0], [0, 64, 1]]
  ]) await call('map_plan_edit', { snapshotId: a2.snapshotId, operation: face(vertices) }, 'INVALID_FACE');

  const standalone = await plan(triangle);
  const standaloneResult = await apply(standalone.planId);
  assert.deepEqual(standaloneResult.face.vertices, triangle.vertices);
  assert.equal((await mesh(standaloneResult, standalone.rootId)).closed, false);
  const rotated = await plan({ ...stairs, origin: [1024, 512, 32], yaw: 90 });
  const rotatedResult = await apply(rotated.planId);
  assert.deepEqual(rotatedResult.stairs.worldBounds, { min: [976, 512, 32], max: [1072, 704, 96] });
  assert.equal(rotatedResult.memberIds.length, 1);

  const chosen = await plan({ type: 'compose', steps: [
    { operation: { type: 'delete_objects', objectIds: [a2.groupId] } },
    { alias: 'joined_stairs', operation: stairs },
    { alias: 'standalone_wedge', operation: wedge },
    { alias: 'triangle_face', operation: triangle },
    { alias: 'quad_face', operation: quad },
  ] });
  const result = await apply(chosen.planId);
  const joinedPlan = result.steps[1].detail;
  assert.equal(joinedPlan.memberIds.length, 1);
  assert.equal(joinedPlan.stairs.joined, true);
  const joined = await mesh(result, joinedPlan.memberIds[0]);
  assert.equal(joined.closed, true);
  assert.deepEqual(joined.parentIds, [result.aliases.joined_stairs]);
  assert.deepEqual(joined.diagnostics, []);
  const toWorld = vertex => vertex.map((value, i) => value + joined.origin[i]);
  for (let i = 1; i < 8; i++) {
    const x = 128 + i * 24;
    const seamFaces = joined.faces.map(face => face.vertices.map(toWorld)).filter(points => points.every(p => p[0] === x));
    assert.equal(seamFaces.length, 1, `only the exposed riser should remain at x=${x}`);
    assert.equal(Math.min(...seamFaces[0].map(p => p[2])), 128 + i * 8);
    assert.equal(Math.max(...seamFaces[0].map(p => p[2])), 136 + i * 8);
  }
  const firstTread = joined.faces.find(face => face.normal[2] > 0 && face.vertices.map(toWorld).every(p => p[2] === 136));
  assert.ok(firstTread);
  const displayWedge = await mesh(result, result.aliases.standalone_wedge);
  assert.equal(displayWedge.closed, true);
  assert.equal(displayWedge.faces.length, 5);
  assert.equal(displayWedge.vertices.length, 6);
  for (const [alias, operation] of [['triangle_face', triangle], ['quad_face', quad]]) {
    const surface = await mesh(result, result.aliases[alias]);
    assert.equal(surface.closed, false);
    assert.equal(surface.boundaryHalfEdgeCount, operation.vertices.length);
    assert.equal(surface.faces.length, 1);
    assert.deepEqual(surface.faces[0].normal, [0, -1, 0]);
    assert.deepEqual(surface.faces[0].vertices.map(p => p.map((v, i) => v + surface.origin[i])), operation.vertices);
    assert.equal(surface.faces[0].material, operation.material);
  }
  assert.equal(await snapshotOf(source), a2.snapshotId);
  assert.equal(await snapshotOf(a2.map), a2.snapshotId);
  const map = path.join(directory, 'mcp_garage_a2_shapes.vmap');
  await copyFile(result.candidatePath, map, constants.COPYFILE_EXCL);
  assert.equal(await snapshotOf(map), result.candidateSnapshotId);
  const report = { map, snapshotId: result.candidateSnapshotId, source: a2.map, sourceHash: a2.snapshotId,
    planId: chosen.planId, aliases: result.aliases, joinedMeshId: joined.meshId, stairFaces: joined.faces.length,
    firstTreadZ: 136, wedge, triangle, quad, hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally {
  await client.close();
}
