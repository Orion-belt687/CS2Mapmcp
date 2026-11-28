import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const [baselinePath, manifestPath] = process.argv.slice(2);
assert.ok(baselinePath && manifestPath, '依次传入车库基准 report.json 和 A0 manifest.json');
const load = async file => JSON.parse(await readFile(file, 'utf8'));
const [baseline, layout] = await Promise.all([load(baselinePath), load(manifestPath)]);
const directory = await mkdtemp(path.resolve('.local/p9/garage-a4-'));
const source = path.join(directory, 'baseline.vmap');
await copyFile(baseline.map, source, constants.COPYFILE_EXCL);
const snapshotOf = async file => (await query('summary', file, {}, z.any())).snapshotId;
assert.equal(await snapshotOf(source), baseline.snapshotId);
const identity = { projectId: 'p9_a4', mapId: 'garage' };
const configPath = path.join(directory, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId: identity.projectId, rootPath: directory, maps: [{ mapId: identity.mapId, path: 'baseline.vmap' }],
  sourceWritesEnabled: true,
}] }), { flag: 'wx' });

const client = new Client({ name: 'p9-garage-a4', version: '1' });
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
const near = (actual, expected, tolerance = 1 / 1024) => assert.ok(
  Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const compareFace = face => [face.vertices, face.uv, face.normal, face.material];
const compareMesh = ({ snapshotId, ...mesh }) => mesh;
const groundId = layout.aliases.ground;
const [cx, cy] = [-768, -320];
const ground = await inspect(source, baseline.snapshotId, groundId);
const originalTop = ground.faces.find(f => f.normal[2] === 1);
const [baseX, baseY, topZ] = world(ground, originalTop.vertices[0]);
const xCorner = originalTop.vertices.findIndex(([x, y]) => x !== originalTop.vertices[0][0] && y === originalTop.vertices[0][1]);
const yCorner = originalTop.vertices.findIndex(([x, y]) => x === originalTop.vertices[0][0] && y !== originalTop.vertices[0][1]);
const xExtent = world(ground, originalTop.vertices[xCorner])[0] - baseX;
const yExtent = world(ground, originalTop.vertices[yCorner])[1] - baseY;
const originalUv = (x, y) => originalTop.uv[0].map((uv, i) => uv +
  (x - baseX) / xExtent * (originalTop.uv[xCorner][i] - uv) +
  (y - baseY) / yExtent * (originalTop.uv[yCorner][i] - uv));
const otherIds = [layout.aliases.garage_floor, layout.aliases.front_left, layout.aliases.roof];
const otherMeshes = await Promise.all(otherIds.map(id => inspect(source, baseline.snapshotId, id)));
const op = { type: 'sculpt_ground', objectId: groundId, topologyHash: ground.topologyHash,
  coordinateSpace: 'local', center: [cx - ground.origin[0], cy - ground.origin[1]], radius: 120, heightDelta: 24 };
const plan = (operation, snapshotId = baseline.snapshotId) => call('map_plan_edit', {
  snapshotId, operation: { type: 'compose', steps: [{ operation }] },
});
const fails = code => error => error.code === code;
const reports = [];
try {
  await assert.rejects(() => plan(op, '0'.repeat(64)), fails('MAP_CHANGED'));
  await assert.rejects(() => plan({ ...op, topologyHash: '0'.repeat(64) }), fails('MESH_TOPOLOGY_CHANGED'));
  await assert.rejects(() => plan({ ...op, center: [-890, op.center[1]] }), fails('TERRAIN_NOT_SUPPORTED'));
  await assert.rejects(() => plan({ ...op, heightDelta: -40, radius: 200 }), fails('TERRAIN_NOT_SUPPORTED'));
  for (const [variant, heightDelta] of [['hill', 24], ['pit', -24]]) {
    const preview = await plan({ ...op, heightDelta });
    const candidate = await call('map_apply_edit', { planId: preview.planId });
    await assert.rejects(() => call('map_commit_candidate', { planId: preview.planId, editorClosed: true,
      expectedSourceSnapshotId: baseline.snapshotId, candidateSnapshotId: candidate.candidateSnapshotId }), fails('CANDIDATE_ONLY'));
    const mesh = await inspect(candidate.candidatePath, candidate.candidateSnapshotId, groundId);
    const { detail } = candidate.steps[0];
    assert.deepEqual(detail, preview.steps[0].detail);
    assert.equal(mesh.meshId, ground.meshId);
    assert.equal(mesh.meshDataId, ground.meshDataId);
    assert.deepEqual(mesh.parentIds, ground.parentIds);
    assert.equal(mesh.closed, true);
    assert.deepEqual(mesh.diagnostics, []);
    assert.equal(mesh.vertices.length, 57);
    assert.equal(mesh.faces.length, 81);
    assert.equal(mesh.faces.filter(f => f.vertices.length === 3).length, 72);
    assert.deepEqual(detail.center, [cx, cy, topZ + heightDelta]);
    assert.notEqual(mesh.topologyHash, ground.topologyHash);
    assert.deepEqual(mesh.faces.filter(f => f.normal[2] <= 0).map(compareFace),
      ground.faces.filter(f => f.normal[2] <= 0).map(compareFace));
    const xyValues = new Set();
    let maxGrade = 0;
    for (const face of mesh.faces.filter(f => f.normal[2] > 0)) {
      maxGrade = Math.max(maxGrade, Math.hypot(...face.normal.slice(0, 2)) / face.normal[2]);
      assert.equal(face.material, originalTop.material);
      for (const [i, vertex] of face.vertices.entries()) {
        const [x, y, z] = world(mesh, vertex);
        const t = Math.min(1, Math.hypot(x - cx, y - cy) / op.radius);
        near(z, topZ + heightDelta * (1 - 3 * t * t + 2 * t * t * t));
        if (t === 1) assert.equal(z, topZ);
        const expected = originalUv(x, y);
        face.uv[i].forEach((uv, j) => near(uv, expected[j]));
        xyValues.add(`${x},${y}`);
      }
    }
    assert.equal(xyValues.size, 53);
    assert.ok(maxGrade > 0 && maxGrade <= 0.5);
    near(maxGrade, detail.maxGrade);
    for (const [i, id] of otherIds.entries()) assert.deepEqual(compareMesh(
      await inspect(candidate.candidatePath, candidate.candidateSnapshotId, id)), compareMesh(otherMeshes[i]));
    const map = path.join(directory, `mcp_garage_a4_${variant}.vmap`);
    await copyFile(candidate.candidatePath, map, constants.COPYFILE_EXCL);
    assert.equal(await snapshotOf(map), candidate.candidateSnapshotId);
    reports.push({ variant, map, snapshotId: candidate.candidateSnapshotId, planId: preview.planId, ...detail });
  }
} finally {
  await client.close();
}
assert.equal(await snapshotOf(source), baseline.snapshotId);
assert.equal(await snapshotOf(baseline.map), baseline.snapshotId);
const report = { source: baseline.map, sourceSnapshotId: baseline.snapshotId, reports,
  hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' };
await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify(report));
