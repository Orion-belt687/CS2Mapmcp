import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const [a3Report, a0Manifest, baseVpk] = process.argv.slice(2);
assert.ok(a3Report && a0Manifest && baseVpk, '依次传入 A3 report.json、A0 manifest.json、CS2 pak01_dir.vpk');
const load = async file => JSON.parse(await readFile(file, 'utf8'));
const [a3, a0] = await Promise.all([load(a3Report), load(a0Manifest)]);
const directory = await mkdtemp(path.resolve('.local/p9/garage-plaster-'));
const source = path.join(directory, 'baseline.vmap');
const material = 'materials/de_dust/hr_dust/hr_dust_plaster_01.vmat';
const tileSize = 512;
const wallNames = ['front_left', 'front_right', 'header', 'back_wall', 'north_wall', 'south_wall'];
await copyFile(a3.map, source, constants.COPYFILE_EXCL);
const snapshotOf = async file => (await query('summary', file, {}, z.any())).snapshotId;
assert.equal(await snapshotOf(source), a3.snapshotId);

const identity = { projectId: 'p9_garage_plaster', mapId: 'garage' };
const configPath = path.join(directory, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId: identity.projectId, rootPath: directory, maps: [{ mapId: identity.mapId, path: 'baseline.vmap' }],
  assetSources: [{ kind: 'vpk', directory: path.resolve(baseVpk) }],
}] }), { flag: 'wx' });
const client = new Client({ name: 'p9-garage-plaster', version: '1' });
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
const inspect = (file, snapshotId, meshId) => query('mesh', file, { snapshotId, meshId }, z.any());
const world = (mesh, vertex) => vertex.map((n, i) => n + mesh.origin[i]);
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a];
const uDirection = ([x, y, z]) => z === 0 ? [-y, x, 0] : [1, 0, 0];
const anchor = [0, 0, 128];
let candidate, preview, walls, planeCount;
try {
  const matches = await call('asset_search', { kind: 'material', query: material });
  assert.deepEqual(matches.results.map(match => match.name), [material]);
  walls = await Promise.all(wallNames.map(name =>
    call('map_inspect_mesh', { snapshotId: a3.snapshotId, meshId: a0.aliases[name] })));
  const planes = new Map();
  for (const mesh of walls) {
    assert.deepEqual(mesh.scales, [1, 1, 1]);
    assert.deepEqual(mesh.angles, [0, 0, 0]);
    assert.equal(mesh.faces.length, 6);
    for (const face of mesh.faces) {
      assert.equal(face.normal.filter(n => Math.abs(n) === 1).length, 1);
      const distance = dot(world(mesh, face.vertices[0]), face.normal);
      const key = JSON.stringify([face.normal, distance]);
      if (!planes.has(key)) planes.set(key, { normal: face.normal, selection: [] });
      planes.get(key).selection.push({ meshId: mesh.meshId, topologyHash: mesh.topologyHash, faceIds: [face.faceId] });
    }
  }
  planeCount = planes.size;
  const steps = Array.from(planes.values(), ({ normal, selection }) => ({ operation: {
    type: 'edit_mesh_faces', selection, material,
    projection: { anchor, uDirection: uDirection(normal), tileSize: [tileSize, tileSize] },
  } }));
  const request = { snapshotId: a3.snapshotId, operation: { type: 'compose', steps } };
  await assert.rejects(() => call('map_plan_edit', request), error => error.code === 'INVALID_ARGUMENT');
  preview = await call('map_plan_edit', { ...request, selectedMaterials: [material] });
  candidate = await call('map_apply_edit', { planId: preview.planId });
} finally {
  await client.close();
}

const changes = candidate.steps.flatMap(step => step.detail.changes);
assert.equal(changes.length, 36);
for (const change of changes) assert.deepEqual(change.textureScale, [0.25, 0.25]);
const permitted = new Map();
for (const wall of walls) {
  const mesh = await inspect(candidate.candidatePath, candidate.candidateSnapshotId, wall.meshId);
  assert.equal(mesh.topologyHash, wall.topologyHash);
  for (const key of ['origin', 'angles', 'scales', 'vertices', 'parentIds', 'closed']) assert.deepEqual(mesh[key], wall[key]);
  permitted.set(mesh.meshDataId, 'materials');
  const surfaceStreams = ['materialindex:0', 'textureScale:0', 'textureAxisU:0', 'textureAxisV:0', 'texcoord:0', 'tangent:0'];
  for (const stream of wall.streams.filter(s => surfaceStreams.includes(s.name))) permitted.set(stream.streamId, 'data');
  for (const face of mesh.faces) {
    assert.equal(face.material, material);
    const u = uDirection(face.normal);
    const v = cross(u, face.normal);
    for (const [j, vertex] of face.vertices.entries()) {
      const p = world(mesh, vertex).map((n, i) => n - anchor[i]);
      assert.deepEqual(face.uv[j], [dot(p, u) / tileSize, dot(p, v) / tileSize]);
    }
  }
}
const diff = await load(path.join(path.dirname(candidate.candidatePath), 'semantic-diff.json'));
assert.equal(diff.equal, false);
for (const field of diff.changes) {
  const [scope, id, attribute, name] = JSON.parse(field.path);
  assert.equal(scope, 'element');
  assert.equal(attribute, 'attribute');
  assert.equal(name, permitted.get(id), field.path);
}
assert.equal(await snapshotOf(source), a3.snapshotId);
assert.equal(await snapshotOf(a3.map), a3.snapshotId);
const map = path.join(directory, 'mcp_garage_plaster.vmap');
await copyFile(candidate.candidatePath, map, constants.COPYFILE_EXCL);
assert.equal(await snapshotOf(map), candidate.candidateSnapshotId);
const report = { map, snapshotId: candidate.candidateSnapshotId, source: a3.map, sourceSnapshotId: a3.snapshotId,
  planId: preview.planId, materials: preview.materialHashes, material, tileSize, wallNames, planeCount,
  faceCount: changes.length, semanticFields: diff.changes.length, hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' };
await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify(report));
