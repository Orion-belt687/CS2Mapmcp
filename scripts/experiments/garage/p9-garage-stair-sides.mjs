import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';
import { loadConfig } from '../../../.local/dist/src/mcp-server/config.js';
import { applyEdit, planEdit } from '../../../.local/dist/src/mcp-server/connection-edits.js';
import { editInput } from '../../../.local/dist/src/mcp-server/map-edit-records.js';

const reportPath = process.argv[2];
assert.ok(reportPath, '请传入上一版 garage-shapes 的 report.json');
const baseline = JSON.parse(await readFile(reportPath, 'utf8'));
const directory = await mkdtemp(path.resolve('.local/p9/garage-stair-sides-'));
const source = path.join(directory, 'baseline.vmap');
const identity = { projectId: 'p9_stair_sides', mapId: 'garage' };
await copyFile(baseline.map, source, constants.COPYFILE_EXCL);
const snapshotOf = async file => (await query('summary', file, {}, z.any())).snapshotId;
assert.equal(await snapshotOf(source), baseline.snapshotId);
const configPath = path.join(directory, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId: identity.projectId, rootPath: directory, maps: [{ mapId: identity.mapId, path: 'baseline.vmap' }]
}] }), { flag: 'wx' });
process.env.CS2_MCP_CONFIG = configPath;
const config = await loadConfig();

const stairs = {
  type: 'create_stairs', coordinateSpace: 'local', origin: [128, 208, 128], yaw: 0, stepCount: 8,
  treadDepth: 24, width: 96, riserHeight: 8, joinSteps: true,
  material: 'materials/dev/dev_measuregeneric01.vmat',
  sideMaterial: 'materials/dev/reflectivity_30.vmat',
};
const planInput = operation => ({ ...identity, snapshotId: baseline.snapshotId, operation });
const plan = operation => planEdit(config, editInput.parse(planInput(operation)));
const apply = planId => applyEdit(config, { ...identity, planId });
const inspect = (file, snapshotId, meshId) => query('mesh', file, { snapshotId, meshId }, z.any());
assert.equal(editInput.safeParse(planInput({ ...stairs, joinSteps: false })).success, false);
await assert.rejects(() => plan({ ...stairs, sideMaterial: 'materials/dev/missing.vmat' }), error => error.code === 'MATERIAL_NOT_FOUND');

const preview = await plan({ type: 'compose', steps: [
  { operation: { type: 'delete_objects', objectIds: [baseline.aliases.joined_stairs] } },
  { alias: 'stairs_with_sides', operation: stairs },
] });
const candidate = await apply(preview.planId);
const details = candidate.steps[1].detail;
assert.equal(details.stairs.sideMaterial, stairs.sideMaterial);
assert.equal(details.memberIds.length, 1);
const oldMesh = await inspect(source, baseline.snapshotId, baseline.joinedMeshId);
const mesh = await inspect(candidate.candidatePath, candidate.candidateSnapshotId, details.memberIds[0]);
const isSide = face => Math.abs(face.normal[1]) > 0.99;
const surfaceKey = face => JSON.stringify([face.vertices, face.normal, face.material, face.uv]);
assert.deepEqual(mesh.origin, oldMesh.origin);
assert.equal(mesh.closed, true);
assert.deepEqual(mesh.diagnostics, []);
assert.equal(oldMesh.faces.filter(isSide).length, 16);
assert.equal(mesh.faces.filter(isSide).length, 2);
assert.equal(mesh.faces.length, 27);
assert.deepEqual(mesh.faces.filter(face => !isSide(face)).map(surfaceKey),
  oldMesh.faces.filter(face => !isSide(face)).map(surfaceKey));
for (const side of mesh.faces.filter(isSide)) {
  assert.equal(side.material, stairs.sideMaterial);
  const world = side.vertices.map(vertex => vertex.map((n, i) => n + mesh.origin[i]));
  const y = side.normal[1] > 0 ? 256 : 160;
  assert.ok(world.every(point => point[1] === y));
  const area = Math.abs(world.reduce((sum, [x, , z], i) => {
    const [nextX, , nextZ] = world[(i + 1) % world.length];
    return sum + x * nextZ - z * nextX;
  }, 0)) / 2;
  assert.equal(area, 6912);
  for (const [i, [x, , z]] of world.entries()) {
    assert.equal(side.uv[i][0], (x - 128) / 64);
    assert.equal(side.uv[i][1], (128 - z) / 64);
  }
}
// Direct invocation and a different placement use the same sides in the stair's local axes.
const rotatedPlan = await plan({ ...stairs, origin: [1024, 512, 32], yaw: 90 });
const rotatedCandidate = await apply(rotatedPlan.planId);
assert.equal(rotatedCandidate.stairs.sideMaterial, stairs.sideMaterial);
const rotated = await inspect(rotatedCandidate.candidatePath, rotatedCandidate.candidateSnapshotId, rotatedPlan.memberIds[0]);
assert.deepEqual(rotated.faces.filter(isSide).map(surfaceKey), mesh.faces.filter(isSide).map(surfaceKey));
assert.equal(await snapshotOf(source), baseline.snapshotId);
assert.equal(await snapshotOf(baseline.map), baseline.snapshotId);

const map = path.join(directory, 'mcp_garage_a2_sides.vmap');
await copyFile(candidate.candidatePath, map, constants.COPYFILE_EXCL);
assert.equal(await snapshotOf(map), candidate.candidateSnapshotId);
const report = { map, snapshotId: candidate.candidateSnapshotId, source: baseline.map, sourceSnapshotId: baseline.snapshotId,
  planId: preview.planId, meshId: mesh.meshId, stairFaces: mesh.faces.length, sideFaces: mesh.faces.filter(isSide).length,
  sideMaterial: stairs.sideMaterial, treadMaterial: stairs.material, hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' };
await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify(report));
