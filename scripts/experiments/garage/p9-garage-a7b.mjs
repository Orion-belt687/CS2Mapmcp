import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const [a6Report, a0Manifest] = process.argv.slice(2);
assert.ok(a6Report && a0Manifest, '依次传入 A6 report.json 与 A0 manifest.json');
const read = async file => JSON.parse(await readFile(file, 'utf8'));
const [baseline, layout] = await Promise.all([read(a6Report), read(a0Manifest)]);
const directory = await mkdtemp(path.resolve('.local/p9/garage-a7b-materials-'));
const source = path.join(directory, 'baseline.vmap');
const fixtures = path.join(directory, 'fixtures.vmap');
const map = path.join(directory, 'mcp_garage_a7b_materials.vmap');
await copyFile(baseline.map, source, constants.COPYFILE_EXCL);
const snapshotOf = async file => (await query('summary', file, {}, z.any())).snapshotId;
assert.equal(await snapshotOf(source), baseline.snapshotId);
const projectId = 'p9_garage_a7b';
const configPath = path.join(directory, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId, rootPath: directory, sourceWritesEnabled: true,
  maps: [{ mapId: 'garage', path: path.basename(source) }, { mapId: 'fixtures', path: path.basename(fixtures) },
    { mapId: 'edited', path: path.basename(map) }],
}] }), { flag: 'wx' });
const client = new Client({ name: 'p9-garage-a7b', version: '1' });
const trace = [];
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe',
}));
const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: { projectId, ...args } });
  trace.push({ tool: name, arguments: args, isError: result.isError ?? false, result: result.structuredContent ?? result.content });
  if (result.isError) throw Object.assign(
    new Error(result.structuredContent?.message ?? JSON.stringify(result.content)), result.structuredContent);
  return result.structuredContent;
};
const plan = (mapId, snapshotId, steps) => call('map_plan_edit', {
  mapId, snapshotId, operation: { type: 'compose', steps },
});
const apply = (mapId, planId) => call('map_apply_edit', { mapId, planId });
const inspect = (mapId, snapshotId, meshId) => call('map_inspect_mesh', { mapId, snapshotId, meshId });
const material = 'materials/dev/reflectivity_30.vmat';
const grid = 'materials/dev/dev_measuregeneric01.vmat';
const plaster = 'materials/de_dust/hr_dust/hr_dust_plaster_01.vmat';
const endCap = (alias, x, facing) => {
  const vertices = [[x, 528, 0], [x, 592, 0], [x, 592, 12], [x, 528, 12]];
  return { alias, operation: { type: 'create_world_face', coordinateSpace: 'local', material,
    vertices: facing > 0 ? vertices : vertices.reverse() } };
};
const select = (mesh, direction) => {
  const faces = mesh.faces.filter(f => f.normal.every((v, i) => v === direction[i]));
  assert.equal(faces.length, 1);
  return { objectId: mesh.meshId, topologyHash: mesh.topologyHash, faceId: faces[0].faceId, coordinateSpace: 'world' };
};
const fails = code => error => error.code === code;
const wc = (mesh, vertex) => vertex.map((n, i) => n + mesh.origin[i]);
const pointsOn = (mesh, predicate) => mesh.faces.flatMap(f =>
  f.vertices.flatMap((p, i) => predicate(f, wc(mesh, p)) ? [{ p: wc(mesh, p), uv: f.uv[i], material: f.material }] : []));
let report;
try {
  const setup = await plan('garage', baseline.snapshotId, [
    { alias: 'awning', operation: { type: 'create_world_box', coordinateSpace: 'local', origin: [-16, 0, 384],
      size: [16, 240, 12], material } },
    endCap('near', -784, -1),
    endCap('far', -624, 1),
  ]);
  const ready = await apply('garage', setup.planId);
  await copyFile(ready.candidatePath, fixtures, constants.COPYFILE_EXCL);
  const ids = [layout.aliases.south_wall, layout.aliases.north_wall, ready.aliases.awning, ready.aliases.near, ready.aliases.far];
  const [south, north, awning, near, far] = await Promise.all(ids.map(id => inspect('fixtures', ready.candidateSnapshotId, id)));
  assert.equal(near.closed, false);
  assert.equal(far.closed, false);
  const southFace = select(south, [0, -1, 0]);
  const northFace = select(north, [0, 1, 0]);
  const opening = { ...southFace, type: 'cut_rectangular_opening', min: [272, -272, 232], max: [424, -272, 344] };
  const split = { ...northFace, type: 'split_mesh_face', axis: 'x', position: 320 };
  const extrude = { ...select(awning, [-1, 0, 0]), type: 'extrude_mesh_face', distance: 48 };
  const bridge = { type: 'bridge_mesh_boundaries', objectIds: [near.meshId, far.meshId],
    topologyHashes: [near.topologyHash, far.topologyHash], material };
  const run = operation => plan('fixtures', ready.candidateSnapshotId, [{ operation }]);
  await assert.rejects(() => run({ ...opening, topologyHash: '0'.repeat(64) }), fails('MESH_TOPOLOGY_CHANGED'));
  await assert.rejects(() => run({ ...opening, min: [0, -272, 232] }), fails('MESH_EDIT_NOT_SUPPORTED'));
  await assert.rejects(() => run({ ...split, axis: 'y' }), fails('MESH_EDIT_NOT_SUPPORTED'));
  await assert.rejects(() => run({ ...bridge, objectIds: [near.meshId, awning.meshId],
    topologyHashes: [near.topologyHash, awning.topologyHash] }), fails('CONTACT_MESH_NOT_SUPPORTED'));
  const [contrastingOpening, contrastingExtrusion, matchingExtrusion] = await Promise.all([
    run({ ...opening, material }), run({ ...extrude, material: grid }), run({ ...extrude, material }),
  ]);
  assert.equal(contrastingOpening.steps[0].detail.material, material);
  assert.equal(contrastingExtrusion.steps[0].detail.mesh.faceCount, 10);
  assert.equal(contrastingExtrusion.steps[0].detail.mergedSides, 0);
  assert.equal(matchingExtrusion.steps[0].detail.mesh.faceCount, 6);
  const preview = await plan('fixtures', ready.candidateSnapshotId,
    [opening, split, extrude, bridge].map(operation => ({ operation })));
  const candidate = await apply('fixtures', preview.planId);
  await assert.rejects(() => call('map_commit_candidate', { mapId: 'fixtures', planId: preview.planId,
    expectedSourceSnapshotId: ready.candidateSnapshotId, candidateSnapshotId: candidate.candidateSnapshotId,
    editorClosed: true }), fails('CANDIDATE_ONLY'));
  await copyFile(candidate.candidatePath, map, constants.COPYFILE_EXCL);
  const reread = id => inspect('edited', candidate.candidateSnapshotId, id);
  const [window, divided, canopy, crossing] = await Promise.all(ids.slice(0, 4).map(reread));
  await assert.rejects(() => reread(far.meshId), fails('MESH_NOT_FOUND'));
  for (const mesh of [window, divided, canopy, crossing]) {
    assert.equal(mesh.closed, true);
    assert.deepEqual(mesh.diagnostics, []);
  }
  const [holePlan, splitPlan, extrusionPlan, bridgePlan] = candidate.steps.map(step => step.detail);
  assert.equal(window.vertices.length - window.topology.edgeNextIndices.length / 2 + window.faces.length, 0);
  assert.equal(window.faces.length, 16);
  assert.ok(window.faces.every(face => face.material === plaster));
  assert.equal(holePlan.mesh.throughHoles, 1);
  assert.equal(holePlan.depth, 16);
  assert.equal(holePlan.removedVolume, 152 * 112 * 16);
  assert.equal(holePlan.mesh.volume, 640 * 320 * 16 - holePlan.removedVolume);
  for (const y of [-272, -256]) {
    const frames = window.faces.filter(face => Math.abs(face.normal[1]) === 1 &&
      face.vertices.every(vertex => wc(window, vertex)[1] === y));
    assert.equal(frames.length, 4);
    const covers = ([x, z]) => frames.some(face => {
      const corners = face.vertices.map(p => wc(window, p));
      const winding = corners.map(([ax, , az], i) => {
        const [bx, , bz] = corners[(i + 1) % corners.length];
        return (bx - ax) * (z - az) - (bz - az) * (x - ax);
      });
      return winding.every(v => v >= 0) || winding.every(v => v <= 0);
    });
    assert.equal(covers([348, 288]), false);
    assert.equal(covers([180, 288]), true);
    for (const old of pointsOn(south, (f, p) => Math.abs(f.normal[1]) === 1 && p[1] === y)) {
      assert.ok(pointsOn(window, (f, p) => Math.abs(f.normal[1]) === 1 && p[1] === y).some(now =>
        JSON.stringify(now) === JSON.stringify(old)));
    }
  }
  const jambs = window.faces.filter(face => face.normal[1] === 0 && face.vertices.every(vertex => {
    const [x, , z] = wc(window, vertex);
    return (x === 272 || x === 424) && (z === 232 || z === 344);
  }));
  assert.equal(jambs.length, 4);
  const outsideRim = pointsOn(window, (face, p) => face.normal[1] === -1 && p[1] === -272);
  for (const corner of pointsOn(window, (face, p) => jambs.includes(face) && p[1] === -272)) {
    assert.ok(outsideRim.some(frame => frame.p.every((n, i) => n === corner.p[i]) &&
      frame.uv.every((n, i) => Math.abs(n - corner.uv[i]) < 1e-6)));
  }
  assert.equal(divided.faces.length, 7);
  assert.equal(splitPlan.mesh.volume, 640 * 320 * 16);
  assert.equal(canopy.faces.length, 6);
  assert.equal(extrusionPlan.mergedSides, 4);
  assert.ok(canopy.faces.every(face => face.material === material));
  for (const old of pointsOn(awning, face => face.normal[0] === 0)) {
    assert.ok(pointsOn(canopy, face => face.normal[0] === 0).some(now => JSON.stringify(now) === JSON.stringify(old)));
  }
  assert.deepEqual(extrusionPlan.mesh.bounds.min, [-72, -120, 378]);
  assert.equal(extrusionPlan.mesh.volume, 64 * 240 * 12);
  assert.equal(crossing.faces.length, 6);
  assert.equal(bridgePlan.mesh.volume, 160 * 64 * 12);
  assert.equal(bridgePlan.removedMeshId, far.meshId);
  assert.equal(await snapshotOf(source), baseline.snapshotId);
  assert.equal(await snapshotOf(baseline.map), baseline.snapshotId);
  assert.equal(await snapshotOf(fixtures), ready.candidateSnapshotId);
  assert.equal(await snapshotOf(map), candidate.candidateSnapshotId);
  report = { map, snapshotId: candidate.candidateSnapshotId, source: baseline.map, sourceSnapshotId: baseline.snapshotId,
    setupPlanId: setup.planId, planId: preview.planId, steps: candidate.steps, toolCallCount: trace.length,
    materials: { opening: plaster, jambCount: jambs.length, sharedRimUv: true, canopy: material,
      mergedCanopySides: extrusionPlan.mergedSides },
    hammer: 'not_run', gameplay: 'not_run' };
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(entry => JSON.stringify(entry)).join('\n') + '\n', { flag: 'wx' });
}
await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ directory, map, snapshotId: report.snapshotId, toolCallCount: report.toolCallCount }));
