import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const [baselinePath, layoutPath, rampPath] = process.argv.slice(2);
assert.ok(baselinePath && layoutPath && rampPath, '依次传入楼梯侧材质 report.json、A0 manifest.json 和 A1 report.json');
const [baseline, layout, ramp] = await Promise.all([baselinePath, layoutPath, rampPath]
  .map(async file => JSON.parse(await readFile(file, 'utf8'))));
const directory = await mkdtemp(path.resolve('.local/p9/garage-a3-'));
const source = path.join(directory, 'baseline.vmap');
await copyFile(baseline.map, source, constants.COPYFILE_EXCL);
const snapshotOf = async file => (await query('summary', file, {}, z.any())).snapshotId;
assert.equal(await snapshotOf(source), baseline.snapshotId);
const identity = { projectId: 'p9_a3', mapId: 'garage' };
const configPath = path.join(directory, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId: identity.projectId, rootPath: directory, maps: [{ mapId: identity.mapId, path: 'baseline.vmap' }],
  sourceWritesEnabled: true,
}] }), { flag: 'wx' });
const inspect = (file, snapshotId, meshId) => query('mesh', file, { snapshotId, meshId }, z.any());
const [stair, wall, header, wedge] = await Promise.all([
  baseline.meshId, layout.aliases.front_left, layout.aliases.header, ramp.ramp.meshId,
].map(id => inspect(source, baseline.snapshotId, id)));
const select = (mesh, match) => {
  const faces = mesh.faces.filter(match);
  assert.equal(faces.length, 1);
  return { meshId: mesh.meshId, topologyHash: mesh.topologyHash, faceIds: [faces[0].faceId] };
};
const stairFace = select(stair, f => f.normal[1] < -0.99);
const wallFace = select(wall, f => f.normal[0] > 0.99);
const headerFace = select(header, f => f.normal[0] > 0.99);
const slopeFace = select(wedge, f => f.normal[2] > 0.8);
const grid = 'materials/dev/dev_measuregeneric01.vmat';
const swap = { type: 'edit_mesh_faces', selection: [stairFace], material: grid };
const align = { type: 'edit_mesh_faces', selection: [wallFace, headerFace], material: grid,
  projection: { anchor: [8, -128, 320], uDirection: [0, 1, 0], tileSize: [64, 64], offset: [0.25, 0.5] } };
const incline = { type: 'edit_mesh_faces', selection: [slopeFace],
  projection: { anchor: [-512, 0, 0], uDirection: [0, 1, 0], tileSize: [128, 64],
    rotationDegrees: 90, offset: [0.25, 0.5] } };
const client = new Client({ name: 'p9-a3-test', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe',
}));
const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: { ...identity, ...args } });
  if (result.isError) throw Object.assign(
    new Error(result.structuredContent?.message ?? JSON.stringify(result.content)), result.structuredContent);
  return result.structuredContent;
};
const plan = (...operations) => call('map_plan_edit', {
  snapshotId: baseline.snapshotId,
  operation: { type: 'compose', steps: operations.map(operation => ({ operation })) },
});
const fails = code => error => error.code === code;
let preview, candidate;
try {
  await assert.rejects(() => plan({ ...swap, selection: [{ ...stairFace, topologyHash: '0'.repeat(64) }] }),
    fails('MESH_TOPOLOGY_CHANGED'));
  await assert.rejects(() => plan({ ...align, selection: [wallFace, slopeFace] }), fails('INVALID_ARGUMENT'));
  await assert.rejects(() => plan({ ...swap, selection: [{ ...stairFace, faceIds: [127] }] }), fails('INVALID_ARGUMENT'));
  preview = await plan(swap, align, incline);
  candidate = await call('map_apply_edit', { planId: preview.planId });
  await assert.rejects(() => call('map_commit_candidate', { planId: preview.planId,
    expectedSourceSnapshotId: baseline.snapshotId,
    candidateSnapshotId: candidate.candidateSnapshotId, editorClosed: true }), fails('CANDIDATE_ONLY'));
} finally {
  await client.close();
}
const selections = [stairFace, wallFace, headerFace, slopeFace];
const after = await Promise.all(selections.map(({ meshId }) => inspect(candidate.candidatePath, candidate.candidateSnapshotId, meshId)));

// Only the selected face's own render streams may change.
const faceFields = ['materialindex:0', 'textureScale:0', 'textureAxisU:0', 'textureAxisV:0'];
const cornerFields = ['texcoord:0', 'tangent:0'];
for (const [i, original] of [stair, wall, header, wedge].entries()) {
  const mesh = after[i];
  const [id] = selections[i].faceIds;
  const face = original.faces[id];
  assert.equal(mesh.topologyHash, original.topologyHash);
  assert.deepEqual(mesh.vertices, original.vertices);
  assert.deepEqual(mesh.faces.filter(f => f.faceId !== id), original.faces.filter(f => f.faceId !== id));
  for (const [streamIndex, stream] of original.streams.entries()) {
    const next = mesh.streams[streamIndex];
    const slots = faceFields.includes(stream.name) ? [face.faceDataIndex]
      : i > 0 && cornerFields.includes(stream.name) ? face.cornerIndices : [];
    const data = entry => ({ ...entry.attributes.data,
      value: entry.attributes.data.value.filter((_, slot) => !slots.includes(slot)) });
    const keep = entry => ({ ...entry, attributes: { ...entry.attributes,
      data: slots.length > 0 ? data(entry) : entry.attributes.data } });
    assert.deepEqual(keep(next), keep(stream), stream.name);
  }
}

assert.equal(after[0].faces[stairFace.faceIds[0]].material, grid);
assert.deepEqual(after[0].faces[stairFace.faceIds[0]].uv, stair.faces[stairFace.faceIds[0]].uv);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1 / 1024, `${actual} != ${expected}`);
const world = (point, mesh) => point.map((v, i) => v + mesh.origin[i]);
const seam = after.slice(1, 3).map((mesh, i) => {
  const face = mesh.faces[selections[i + 1].faceIds[0]];
  for (const [j, vertex] of face.vertices.entries()) {
    const [x, y, z] = world(vertex, mesh);
    assert.equal(x, 8);
    near(face.uv[j][0], (y + 128) / 64 + 0.25);
    near(face.uv[j][1], (320 - z) / 64 + 0.5);
  }
  const corners = face.vertices.map(p => world(p, mesh));
  assert.equal(corners.filter(p => p[1] === -128).length, 2);
  const edge = corners.flatMap((p, j) => p[1] === -128 ? [{ z: p[2], uv: face.uv[j] }] : []);
  const [a, b] = edge;
  return a.uv.map((v, i) => v + (b.uv[i] - v) * (384 - a.z) / (b.z - a.z));
});
assert.deepEqual(seam[0], seam[1]);
const slope = after[3].faces[slopeFace.faceIds[0]];
for (const [i, vertex] of slope.vertices.entries()) {
  const [x, y, z] = world(vertex, after[3]);
  near(slope.uv[i][0], ((x + 512) * 4 + z) / (Math.sqrt(17) * 128) + 0.25);
  near(slope.uv[i][1], -y / 64 + 0.5);
}
assert.equal(await snapshotOf(source), baseline.snapshotId);
assert.equal(await snapshotOf(baseline.map), baseline.snapshotId);

const map = path.join(directory, 'mcp_garage_a3.vmap');
await copyFile(candidate.candidatePath, map, constants.COPYFILE_EXCL);
assert.equal(await snapshotOf(map), candidate.candidateSnapshotId);
const report = { map, snapshotId: candidate.candidateSnapshotId, source: baseline.map,
  sourceSnapshotId: baseline.snapshotId, planId: preview.planId, steps: candidate.steps, seamUv: seam[0],
  hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' };
await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ map, snapshotId: report.snapshotId, planId: report.planId, seamUv: report.seamUv }));
