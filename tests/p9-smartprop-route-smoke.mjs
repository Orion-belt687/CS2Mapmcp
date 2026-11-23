import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [source, vpk, roofId] = process.argv.slice(2);
assert.ok(source && vpk && roofId, 'node tests/p9-smartprop-route-smoke.mjs <rect candidate> <pak01_dir.vpk> <roof SmartProp ID>');
const base = path.resolve(source);
const directory = await mkdtemp(path.resolve('.local/p9/streetscape-smartprop-route-'));
const mapId = 'mcp_streetscape_stock';
const maps = Object.fromEntries([mapId, 'placed', 'review', 'surface_fixture', 'comparison']
  .map(id => [id, id + '/maps/' + mapId + '.vmap']));
const map = id => path.join(directory, maps[id]);
const snapshotOf = async file => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
async function copy(from, to) {
  await mkdir(path.dirname(to), { recursive: true });
  await copyFile(from, to, constants.COPYFILE_EXCL);
}
await copy(base, map(mapId));
const snapshotId = await snapshotOf(base);
const projectId = 'mcp_lab';
const config = path.join(directory, 'projects.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{
  projectId, rootPath: directory, sourceWritesEnabled: true,
  assetSources: [{ kind: 'vpk', directory: path.resolve(vpk) }],
  maps: Object.entries(maps).map(([mapId, file]) => ({ mapId, path: file })),
}] }), { flag: 'wx' });

const client = new Client({ name: 'p9-smartprop-route', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe',
}));
const trace = [];
async function call(name, args) {
  const { isError, structuredContent, content } = await client.callTool({ name, arguments: args });
  trace.push({ name, args, result: structuredContent ?? content, isError: !!isError });
  if (isError) throw Object.assign(new Error(structuredContent?.message ?? JSON.stringify(content)), structuredContent);
  return structuredContent;
}
const plan = (id, snapshotId, steps) => call('map_plan_edit', { projectId, mapId: id, snapshotId,
  operation: { type: 'compose', steps } });
const apply = (id, planId) => call('map_apply_edit', { projectId, mapId: id, planId });
const inspect = (id, snapshotId, objectId) => call('map_inspect_smartprop', { projectId, mapId: id, snapshotId, objectId });
const spikesAsset = 'models/generic/bird_spikes_01/bird_spikes_01.vsmart';
const cornerAsset = 'models/de_inferno/railing_kit_01/railing_kit_01_corners.vsmart';
const lineAsset = 'models/generic/trimkit_01/trimkit_01_railing_generic.vsmart';
const kit = 'inferno_railing_01';
const meshId = '3c17d761-8809-215b-4eb8-92bde4dc077b';
const place = { type: 'place_smartprop', coordinateSpace: 'local' };
const spikes = path => ({ ...place, asset: spikesAsset, fit: { kind: 'path', path } });
const route = points => ({ ...place, fit: { kind: 'kit_route', kit, points } });
const points = [[2260, 280, 256.125], [2320, 280, 256.125], [2320, 364, 256.125]];
const turn = [[1840, 336, 264], [2000, 336, 264], [2000, 480, 264]];
const near = (actual, expected) => assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) < 0.001),
  `expected ${expected}, got ${actual}`);

try {
  assert.equal((await call('map_summary', { projectId, mapId })).snapshotId, snapshotId);
  const catalog = await call('map_edit_catalog', { operationType: 'place_smartprop' });
  assert.equal(catalog.kits.find(entry => entry.id === kit).lineAsset, lineAsset);
  const roof = await inspect(mapId, snapshotId, roofId);
  assert.deepEqual([roof.rect.width, roof.rect.height], [256, 128]);
  const mesh = await call('map_inspect_mesh', { projectId, mapId, snapshotId, meshId });
  const surface = { meshId, topologyHash: mesh.topologyHash, faceId: mesh.faces.find(face => face.normal[2] > 0.99).faceId };
  const resize = { type: 'edit_smartprop', objectId: roofId, size: { width: 288, height: 160 }, surface };
  await assert.rejects(() => plan(mapId, snapshotId, [{ operation: { ...resize, size: { width: 385, height: 100 } } }]),
    { code: 'SMARTPROP_RECT_SIZE_INVALID' });
  await assert.rejects(() => plan(mapId, snapshotId, [{ operation: { ...resize, surface: { ...surface, topologyHash: '0'.repeat(64) } } }]),
    { code: 'MESH_TOPOLOGY_CHANGED' });
  await assert.rejects(() => plan(mapId, snapshotId, [{ operation: route([[1840, 336, 264], [2000, 336, 264], [2120, 456, 264]]) }]),
    { code: 'SMARTPROP_KIT_ROUTE_UNSUPPORTED' });
  await assert.rejects(() => plan(mapId, snapshotId, [{ operation: route([turn[0], turn[1], [2000, 480, 265]]) }]),
    { code: 'SMARTPROP_KIT_ROUTE_UNSUPPORTED' });
  const reversed = await plan(mapId, snapshotId, [{ operation: route(turn.slice().reverse()) }]);
  assert.deepEqual(reversed.steps.map(step => step.operation.fit.kind), ['line', 'point', 'line']);
  near(reversed.steps[1].detail.pointSmartProp.origin, [1992, 336, 264]);
  near(reversed.steps[0].detail.smartProp.end, turn[2]);
  const curved = await plan(mapId, snapshotId, [{ operation: spikes({ kind: 'cubic_bezier',
    points: [points[0], [2296, 280, 256.125], [2320, 324, 256.125], points[2]] }) }]);
  assert.ok(curved.steps[0].detail.pathSmartProp.nodeIds.length > 4);
  assert.ok(curved.steps[0].detail.pathSmartProp.maxDeviation <= 1);
  await assert.rejects(() => plan(mapId, snapshotId, [{ operation: spikes({
    kind: 'polyline', points: Array.from({ length: 17 }, (_, i) => [2260 + i, 280, 256.125]) }) }]));

  const preview = await plan(mapId, snapshotId, [
    { operation: resize },
    { alias: 'spikes', operation: spikes({ kind: 'polyline', points }) },
    { alias: 'rail', operation: route(turn) },
  ]);
  assert.deepEqual(preview.steps.map(step => step.operation.fit?.kind), [undefined, 'path', 'line', 'point', 'line']);
  assert.deepEqual(preview.steps[0].detail.previousSize, { width: 256, height: 128 });
  near(preview.steps[2].detail.smartProp.end, [1992, 336, 264]);
  near(preview.steps[3].detail.pointSmartProp.origin, [1992, 336, 264]);
  near(preview.steps[4].detail.smartProp.start, [2000, 344, 264]);
  const placed = await apply(mapId, preview.planId);
  await assert.rejects(() => call('map_commit_candidate', { projectId, mapId, planId: preview.planId,
    expectedSourceSnapshotId: snapshotId, candidateSnapshotId: placed.candidateSnapshotId, editorClosed: true }),
  { code: 'CANDIDATE_ONLY' });
  await copy(placed.candidatePath, map('placed'));
  const placedSnapshotId = placed.candidateSnapshotId;
  const resized = await inspect('placed', placedSnapshotId, roofId);
  assert.deepEqual([resized.rect.width, resized.rect.height], [288, 160]);
  assert.deepEqual(resized.rect.locatorIds, roof.rect.locatorIds);
  near(resized.rect.center, roof.rect.center);
  assert.deepEqual(resized.instance.parameters, roof.instance.parameters);
  assert.deepEqual(resized.instance.evaluationVersion, roof.instance.evaluationVersion);
  assert.deepEqual(resized.instance.configuration.slice(1), roof.instance.configuration.slice(1));
  const initialPath = await inspect('placed', placedSnapshotId, placed.aliases.spikes);
  assert.equal(initialPath.path.usesTrace, true);
  assert.deepEqual(initialPath.path.points, points);
  const remove = objectIds => ({ operation: { type: 'delete_objects', objectIds } });
  await assert.rejects(() => plan('placed', placedSnapshotId, [remove([initialPath.path.pathId])]),
    { code: 'LAYOUT_DEPENDENCY' });
  await plan('placed', placedSnapshotId, [remove([placed.aliases.spikes, initialPath.path.pathId])]);
  const corner = await inspect('placed', placedSnapshotId, placed.aliases.rail_2);
  assert.equal(corner.instance.asset, cornerAsset);

  const adjusted = [points[0], points[1], [2320, 388, 256.125]];
  const pathEdit = { type: 'edit_smartprop', objectId: placed.aliases.spikes, path: { kind: 'polyline', points: adjusted } };
  await assert.rejects(() => plan('placed', placedSnapshotId, [{ operation: { ...pathEdit, path: { kind: 'polyline', points: adjusted.slice(1) } } }]),
    { code: 'PATH_NOT_SUPPORTED' });
  const edit = await plan('placed', placedSnapshotId, [{ operation: pathEdit }]);
  const review = await apply('placed', edit.planId);
  const candidate = map('review');
  await copy(review.candidatePath, candidate);
  const inspected = await inspect('review', review.candidateSnapshotId, placed.aliases.spikes);
  for (const key of ['pathId', 'nodeIds', 'referenceId']) assert.deepEqual(inspected.path[key], initialPath.path[key]);
  assert.deepEqual(inspected.path.points, adjusted);

  // Use a differently sized supporting face in a separate candidate.
  const fixture = await plan(mapId, snapshotId, [{ alias: 'small_roof', operation: {
    type: 'create_world_box', coordinateSpace: 'local', origin: [2084, 172, 280], size: [224, 192, 16],
    material: 'materials/dev/reflectivity_30.vmat',
  } }]);
  const deck = await apply(mapId, fixture.planId);
  await copy(deck.candidatePath, map('surface_fixture'));
  const deckMesh = await call('map_inspect_mesh', { projectId, mapId: 'surface_fixture',
    snapshotId: deck.candidateSnapshotId, meshId: deck.aliases.small_roof });
  const comparison = await plan('surface_fixture', deck.candidateSnapshotId, [{ alias: 'small_tiles', operation: {
    ...place, asset: roof.instance.asset, fit: { kind: 'rect', center: [2084, 172, 288], width: 192, height: 160,
      surface: { meshId: deck.aliases.small_roof, topologyHash: deckMesh.topologyHash,
        faceId: deckMesh.faces.find(face => face.normal[2] > 0.99).faceId } },
  } }]);
  const small = await apply('surface_fixture', comparison.planId);
  await copy(small.candidatePath, map('comparison'));
  const smallRect = await inspect('comparison', small.candidateSnapshotId, small.aliases.small_tiles);
  assert.deepEqual([smallRect.rect.width, smallRect.rect.height], [192, 160]);
  near(smallRect.rect.center, [2084, 172, 288]);

  assert.equal(await snapshotOf(base), snapshotId);
  assert.equal(await snapshotOf(map(mapId)), snapshotId);
  assert.equal(await snapshotOf(candidate), review.candidateSnapshotId);
  const report = { source: base, snapshotId, candidate, candidateSnapshotId: review.candidateSnapshotId,
    placementPlanId: preview.planId, pathEditPlanId: edit.planId, roofId, surface,
    rect: resized.rect, path: inspected.path, corner: corner.instance, aliases: placed.aliases,
    comparison: { candidate: map('comparison'), snapshotId: small.candidateSnapshotId, planId: comparison.planId,
      supportingFace: comparison.steps[0].detail.rectSmartProp.meshId, rect: smallRect.rect } };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(entry => JSON.stringify(entry)).join('\n') + '\n');
}
