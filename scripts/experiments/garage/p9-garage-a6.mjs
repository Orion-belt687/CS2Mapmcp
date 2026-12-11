import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const [a5Report, a0Manifest, baseVpk] = process.argv.slice(2);
assert.ok(a5Report && a0Manifest && baseVpk, '依次传入 A5 report.json、A0 manifest.json、CS2 pak01_dir.vpk');
const load = async file => JSON.parse(await readFile(file, 'utf8'));
const [a5, a0] = await Promise.all([load(a5Report), load(a0Manifest)]);
const baseline = a5.variants.find(item => item.prop.length === 576);
const directory = await mkdtemp(path.resolve('.local/p9/garage-a6-'));
const source = path.join(directory, 'baseline.vmap');
const withSlab = path.join(directory, 'with-slab.vmap');
const map = path.join(directory, 'mcp_garage_a6.vmap');
await copyFile(baseline.map, source, constants.COPYFILE_EXCL);
const snapshotOf = async file => (await query('summary', file, {}, z.any())).snapshotId;
assert.equal(await snapshotOf(source), baseline.snapshotId);
const projectId = 'p9_garage_a6';
const configPath = path.join(directory, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId, rootPath: directory, sourceWritesEnabled: true,
  maps: [{ mapId: 'garage', path: path.basename(source) }, { mapId: 'slab', path: path.basename(withSlab) },
    { mapId: 'street', path: path.basename(map) }],
  assetSources: [{ kind: 'vpk', directory: path.resolve(baseVpk) }],
}] }), { flag: 'wx' });
const client = new Client({ name: 'p9-garage-a6', version: '1' });
const trace = [];
const tracePath = path.join(directory, 'tool-trace.jsonl');
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe',
}));
const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: args });
  trace.push({ sequence: trace.length + 1, tool: name, arguments: args, isError: result.isError ?? false,
    result: result.structuredContent ?? result.content });
  if (result.isError) throw Object.assign(
    new Error(result.structuredContent?.message ?? JSON.stringify(result.content)), result.structuredContent);
  return result.structuredContent;
};
const plan = (mapId, snapshotId, ...steps) => call('map_plan_edit', {
  projectId, mapId, snapshotId, operation: { type: 'compose', steps },
});
const apply = (mapId, planId) => call('map_apply_edit', { projectId, mapId, planId });
const mesh = (mapId, snapshotId, meshId) => call('map_inspect_mesh', { projectId, mapId, snapshotId, meshId });
const entity = (snapshotId, entityId) => call('map_get_entity', { projectId, mapId: 'street', snapshotId, entityId });
const select = (mesh, normal) => {
  const faces = mesh.faces.filter(face => face.normal.every((v, i) => v === normal[i]));
  assert.equal(faces.length, 1);
  return { meshId: mesh.meshId, topologyHash: mesh.topologyHash, faceId: faces[0].faceId };
};
const fails = code => error => error.code === code;
const lamp = 'models/de_overpass/lights/streetlight/street_light_03.vmdl';
const wallBox = 'models/props/de_inferno/hr_i/electric_box_a/electric_box_a.vmdl';
let report;
try {
  for (const model of [lamp, wallBox]) {
    const result = await call('asset_search', { projectId, kind: 'model', query: model });
    assert.deepEqual(result.results.map(item => item.name), [model]);
    assert.equal(result.results[0].source.kind, 'vpk');
  }
  const catalog = await call('map_entity_catalog', { projectId, className: 'light_omni2' });
  assert.equal(catalog.classes[0].className, 'light_omni2');
  const region = { min: [-960, -512, 0], max: [704, -448, 8] };
  const site = await call('map_geometry_catalog', { projectId, mapId: 'garage',
    spatial: { kind: 'mesh', area: region }, limit: 20 });
  assert.equal(site.snapshotId, baseline.snapshotId);
  assert.equal(site.total, 1);
  assert.equal(site.objects[0].objectId, a0.aliases.ground);
  const slabPlan = await plan('garage', baseline.snapshotId, { alias: 'walkway', operation: {
    type: 'create_world_box', coordinateSpace: 'local', origin: [-128, -480, 4], size: [1664, 64, 8],
    material: 'materials/dev/reflectivity_30.vmat',
  } });
  const slab = await apply('garage', slabPlan.planId);
  await copyFile(slab.candidatePath, withSlab, constants.COPYFILE_EXCL);
  const pavement = await mesh('slab', slab.candidateSnapshotId, slab.aliases.walkway);
  const wall = await mesh('slab', slab.candidateSnapshotId, a0.aliases.front_left);
  const top = select(pavement, [0, 0, 1]);
  const exterior = select(wall, [-1, 0, 0]);
  const row = { type: 'place_prop_row', coordinateSpace: 'world', model: lamp, modelAnchor: [0, 0, 0],
    surface: top, start: [-912, -480, 8], end: [672, -480, 8], spacing: 384, yaw: 90 };
  const mount = { type: 'place_prop_on_face', coordinateSpace: 'world', model: wallBox, modelAnchor: [0, -6, -6],
    surface: exterior, point: [-8, -192, 224] };
  const run = operation => plan('slab', slab.candidateSnapshotId, { operation });
  await assert.rejects(() => run({ ...row, surface: { ...top, topologyHash: '0'.repeat(64) } }), fails('MESH_TOPOLOGY_CHANGED'));
  await assert.rejects(() => run({ ...row, end: [672, -480, 9] }), fails('PLACEMENT_OFF_PLANE'));
  await assert.rejects(() => run({ ...row, end: [720, -480, 8] }), fails('PLACEMENT_OUTSIDE_FACE'));
  await assert.rejects(() => run({ ...row, spacing: 16 }), fails('PLACEMENT_NOT_SUPPORTED'));
  const { spacing, ...countBased } = row;
  const byCount = (await run({ ...countBased, count: 3 })).steps[0].detail;
  assert.deepEqual(byCount.placements.map(item => item.contact), [[-912, -480, 8], [-120, -480, 8], [672, -480, 8]]);
  assert.equal(byCount.spacing, 792);
  assert.equal(byCount.endMargin, 0);
  const rolled = (await run({ ...mount, roll: 90 })).steps[0].detail.placements[0];
  assert.ok(Math.abs(rolled.angles[2] - 90) < 0.001);
  assert.ok(rolled.origin.every((n, i) => Math.abs(n - [-8, -186, 230][i]) < 0.001));

  const previewRow = (await run(row)).steps[0].detail;
  const expectedX = [-888, -504, -120, 264, 648];
  assert.equal(previewRow.endMargin, 24);
  assert.equal(previewRow.spacing, spacing);
  assert.deepEqual(previewRow.placements.map(item => item.contact), expectedX.map(x => [x, -480, 8]));
  const lights = previewRow.placements.map(({ origin }, i) => ({
    alias: 'lamp_light_' + (i + 1), operation: { type: 'create_entity', coordinateSpace: 'local', className: 'light_omni2',
      targetName: 'a6_lamp_' + (i + 1), origin: [origin[0], origin[1] + 63, origin[2] + 480],
      lumens: 4000, range: 640, color: [255, 226, 184] },
  }));
  const pavementUv = { type: 'edit_mesh_faces', selection: [{ meshId: top.meshId,
    topologyHash: top.topologyHash, faceIds: [top.faceId] }],
  projection: { anchor: [-960, -512, 8], uDirection: [1, 0, 0], tileSize: [128, 64] } };
  const preview = await plan('slab', slab.candidateSnapshotId,
    { alias: 'lamp_row', operation: row }, { alias: 'wall_control', operation: mount },
    { operation: pavementUv }, ...lights);
  assert.deepEqual(preview.resources.models, {
    ['prop_static/' + lamp]: '4DC5D24FEE193FB194E260968EDFB53ACBD18D8432330D38B28A9B761B4A6212',
    ['prop_static/' + wallBox]: 'C81F90F7452A1CD4DB300CC596EA49516A2DBEBFC9114B6FEBC3B0C63339695B',
  });
  const candidate = await apply('slab', preview.planId);
  await assert.rejects(() => call('map_commit_candidate', { projectId, mapId: 'slab', planId: preview.planId,
    expectedSourceSnapshotId: slab.candidateSnapshotId, candidateSnapshotId: candidate.candidateSnapshotId,
    editorClosed: true }), fails('CANDIDATE_ONLY'));
  await copyFile(candidate.candidatePath, map, constants.COPYFILE_EXCL);
  assert.equal(await snapshotOf(map), candidate.candidateSnapshotId);
  const [rowStep, mountStep] = candidate.steps;
  assert.equal(new Set(rowStep.detail.placements.map(item => item.objectId)).size, 5);
  for (const [i, placed] of rowStep.detail.placements.entries()) {
    assert.deepEqual(placed.origin, [expectedX[i], -480, 8]);
    const prop = await entity(candidate.candidateSnapshotId, placed.objectId);
    assert.equal(prop.properties.model.value, lamp);
    assert.deepEqual(prop.entity.origin, placed.origin);
    assert.deepEqual(prop.entity.angles, [0, 90, 0]);
    const light = await entity(candidate.candidateSnapshotId, candidate.aliases[lights[i].alias]);
    assert.equal(light.entity.className, 'light_omni2');
    assert.deepEqual(light.entity.origin, lights[i].operation.origin);
    assert.equal(light.properties.brightness_lumens.value, '4000');
  }
  const control = await entity(candidate.candidateSnapshotId, mountStep.objectId);
  assert.equal(control.properties.model.value, wallBox);
  assert.ok(control.entity.origin.every((n, i) => Math.abs(n - [-8, -198, 230][i]) < 0.001));
  assert.ok(Math.abs(Math.abs(control.entity.angles[1]) - 180) < 0.001);
  const finalPavement = await mesh('street', candidate.candidateSnapshotId, top.meshId);
  assert.equal(finalPavement.topologyHash, top.topologyHash);
  assert.notDeepEqual(finalPavement.faces[top.faceId].uv, pavement.faces[top.faceId].uv);
  const gutter = await call('map_inspect_smartprop', { projectId, mapId: 'street',
    snapshotId: candidate.candidateSnapshotId, objectId: baseline.prop.objectId });
  assert.equal(gutter.prop.length, 576);
  assert.equal(await snapshotOf(source), baseline.snapshotId);
  assert.equal(await snapshotOf(withSlab), slab.candidateSnapshotId);
  assert.equal(await snapshotOf(baseline.map), baseline.snapshotId);
  report = { map, snapshotId: candidate.candidateSnapshotId, source: baseline.map, sourceSnapshotId: baseline.snapshotId,
    slabPlanId: slabPlan.planId, planId: preview.planId, candidatePath: candidate.candidatePath, models: preview.resources.models,
    pavement: top, row: { ...rowStep.detail, points: undefined }, wallControl: control.entity,
    lights: lights.map(({ alias, operation }) => ({ id: candidate.aliases[alias], ...operation })),
    tracePath, toolCallCount: trace.length, hammer: 'not_run', gameplay: 'not_run' };
} finally {
  await client.close();
  await writeFile(tracePath, trace.map(entry => JSON.stringify(entry)).join('\n') + '\n', { flag: 'wx' });
}
await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ directory, map, snapshotId: report.snapshotId, toolCallCount: report.toolCallCount }));
