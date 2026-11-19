import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [original, painted, vpk] = process.argv.slice(2);
assert.ok(original && painted && vpk, 'node tests/p9-blend-smoke.mjs <原始 A8> <Hammer 涂刷 A8> <pak01_dir.vpk>');
const inputs = [path.resolve(original), path.resolve(painted)];
const digest = async file => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
const sourceHashes = await Promise.all(inputs.map(digest));
const dir = await mkdtemp(path.resolve('.local/p9/blend-smoke-'));
const output = path.join(dir, 'mcp_garage_a8_blend.vmap');
const edited = path.join(dir, 'repainted.vmap');
const configPath = path.join(dir, 'projects.json');
const maps = { base: 'base.vmap', painted: 'painted.vmap', result: path.basename(output), repainted: path.basename(edited) };
await copyFile(inputs[0], path.join(dir, maps.base), constants.COPYFILE_EXCL);
await copyFile(inputs[1], path.join(dir, maps.painted), constants.COPYFILE_EXCL);
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId: 'blend_smoke', rootPath: dir, sourceWritesEnabled: true,
  assetSources: [{ kind: 'vpk', directory: path.resolve(vpk) }],
  maps: Object.entries(maps).map(([mapId, file]) => ({ mapId, path: file })),
}] }), { flag: 'wx' });

const client = new Client({ name: 'p9-blend-smoke', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe',
}));
const trace = [];
const call = async (name, args) => {
  const { structuredContent: result, isError } = await client.callTool({
    name, arguments: { projectId: 'blend_smoke', ...args },
  });
  trace.push({ name, args, result, isError: !!isError });
  if (isError) throw Object.assign(new Error(result?.message), result);
  return result;
};
const floorId = '46d7aa0a-25e6-5733-cda3-161981c7f8c3';
const wallId = 'fd7b6b2c-d806-2161-6d2e-acd521090c20';
const italy = 'materials/cs_italy/plaster/italy_plaster_damaged_blend_01.vmat';
const train = 'materials/de_train/hr_train_s2/hrts2_blend_stucco01-grime.vmat';
const inspect = (mapId, snapshotId, meshId) => call('map_inspect_mesh', { mapId, snapshotId, meshId });
const plan = (mapId, snapshotId, operations, selectedMaterials = [italy, train]) =>
  call('map_plan_edit', { mapId, snapshotId, selectedMaterials,
    operation: { type: 'compose', steps: operations.map(operation => ({ operation })) } });
const operation = (mesh, faceIds, material, brush, subdivisionLevel) => ({
  type: 'paint_mesh_blend', meshId: mesh.meshId, topologyHash: mesh.topologyHash,
  coordinateSpace: 'mesh_local', faceIds, material, brush, subdivisionLevel,
});
const faceAt = (mesh, axis, pos) => {
  const face = mesh.faces.find(f => f.vertices.every(v => v[axis] === pos));
  assert.ok(face, '找不到目标面');
  return face.faceId;
};
const floorBrush = { start: [-288, 236, 64], end: [296, 236, 64], radius: 78, hardness: 0.16, strength: 0.73 };
const wallBrush = { start: [-288, -8, -157], end: [296, -8, -157], radius: 72, hardness: 0.12, strength: 0.65 };
try {
  const base = await inspect('base', sourceHashes[0], floorId);
  const wall = await inspect('base', sourceHashes[0], wallId);
  const top = faceAt(base, 2, 64);
  const skirt = faceAt(base, 1, -256);
  const inside = faceAt(wall, 1, -8);
  const floor = operation(base, [top, skirt], italy, floorBrush, 5);
  const ordinary = 'materials/de_dust/hr_dust/hr_dust_plaster_01.vmat';
  await assert.rejects(() => plan('base', sourceHashes[0], [{ ...floor, material: ordinary }],
    [ordinary]), error => error.code === 'BLEND_MATERIAL_UNVERIFIED');
  await assert.rejects(() => plan('base', sourceHashes[0], [{ ...floor, topologyHash: '0'.repeat(64) }]),
    error => error.code === 'MESH_TOPOLOGY_CHANGED');
  const preview = await plan('base', sourceHashes[0], [
    floor,
    operation(base, [skirt], italy, { start: [-298, -256, -58], end: [290, -256, -58],
      radius: 88, hardness: 0.18, strength: 0.68 }),
    operation(wall, [inside], train, wallBrush, 5),
  ]);
  assert.equal(preview.steps[0].detail.sampleCount, 2312);
  assert.equal(preview.steps[2].detail.sampleCount, 1156);
  assert.ok(preview.steps[1].detail.faces[0].changedWeightRange[1] > 0.5);
  const candidate = await call('map_apply_edit', { mapId: 'base', planId: preview.planId });
  await assert.rejects(() => call('map_commit_candidate', { mapId: 'base', planId: preview.planId,
    expectedSourceSnapshotId: sourceHashes[0], candidateSnapshotId: candidate.candidateSnapshotId, editorClosed: true }),
  error => error.code === 'CANDIDATE_ONLY');
  await copyFile(candidate.candidatePath, output, constants.COPYFILE_EXCL);
  for (const [before, ids, material] of [[base, [top, skirt], italy], [wall, [inside], train]]) {
    const after = await inspect('result', candidate.candidateSnapshotId, before.meshId);
    assert.equal(after.topologyHash, before.topologyHash);
    for (const face of after.faces) {
      assert.deepEqual(face.uv, before.faces[face.faceId].uv);
      assert.equal(face.material, ids.includes(face.faceId) ? material : before.faces[face.faceId].material);
      assert.deepEqual(face.subdivisionLevels, Array(face.vertices.length).fill(ids.includes(face.faceId) ? 5 : 0));
    }
  }

  const handPainted = await inspect('painted', sourceHashes[1], wallId);
  const paintedFace = handPainted.faces.find(f => f.material === italy && f.subdivisionLevels?.every(level => level === 5));
  assert.ok(paintedFace);
  const repaint = await plan('painted', sourceHashes[1], [operation(handPainted, [paintedFace.faceId], italy, {
    start: [-320, -8, 0], end: [320, -8, 0], radius: 800, hardness: 1, strength: 0.5, mode: 'erase',
  })]);
  const repaintCandidate = await call('map_apply_edit', { mapId: 'painted', planId: repaint.planId });
  await copyFile(repaintCandidate.candidatePath, edited, constants.COPYFILE_EXCL);
  assert.ok(repaint.steps[0].detail.faces[0].editedSamples > 0);
  assert.ok(repaint.steps[0].detail.faces[0].changedWeightRange[1] <= 0.5);
  assert.deepEqual(await Promise.all(inputs.map(digest)), sourceHashes);
  console.log(JSON.stringify({ dir, output, candidate, edited, repaint: repaint.steps[0].detail }));
} finally {
  await client.close();
  await writeFile(path.join(dir, 'tool-trace.jsonl'), trace.map(entry => JSON.stringify(entry)).join('\n') + '\n', { flag: 'wx' });
}
