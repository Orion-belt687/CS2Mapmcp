import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [seed, vpk, zoo] = process.argv.slice(2).map(file => path.resolve(file));
assert.ok(seed && vpk && zoo, 'node tests/p9-smartprop-profiles-smoke.mjs <seed.vmap> <pak01_dir.vpk> <smartprop_zoo.vmap>');
const directory = await mkdtemp(path.resolve('.local/p9/smartprop-profiles-'));
const maps = { base: 'base.vmap', placed: 'p9_a9_placed.vmap', review: 'p9_a9_smartprop.vmap', zoo: 'zoo.vmap' };
const map = id => path.join(directory, maps[id]);
const sum = async file => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
const baseline = await sum(seed);
await copyFile(seed, map('base'), constants.COPYFILE_EXCL);
await copyFile(zoo, map('zoo'), constants.COPYFILE_EXCL);
const gutter = 'models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart';
const railing = 'models/generic/trimkit_01/trimkit_01_railing_generic.vsmart';
const bollard = 'models/generic/bollard_kit_01/bollard_kit_01.vsmart';
const birdSpikes = 'models/generic/bird_spikes_01/bird_spikes_01.vsmart';
const addon = path.join(directory, 'different-resource');
const changedResource = path.join(addon, bollard + '_c');
await mkdir(path.dirname(changedResource), { recursive: true });
await writeFile(changedResource, 'different compiled bytes');
const config = path.join(directory, 'projects.json');
const registration = { rootPath: directory, sourceWritesEnabled: true };
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [
  { ...registration, projectId: 'smartprop_lab', assetSources: [{ kind: 'vpk', directory: vpk }],
    maps: Object.entries(maps).map(([mapId, file]) => ({ mapId, path: file })) },
  { ...registration, projectId: 'smartprop_bad_hash', assetSources: [{ kind: 'addon', gameAddonRoot: addon }],
    maps: [{ mapId: 'base', path: maps.base }] },
] }));

const client = new Client({ name: 'p9-smartprop-profiles', version: '1' });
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
const projectId = 'smartprop_lab';
const plan = (mapId, snapshotId, steps, project = projectId) =>
  call('map_plan_edit', { projectId: project, mapId, snapshotId, operation: { type: 'compose', steps } });
const apply = (mapId, planId) => call('map_apply_edit', { projectId, mapId, planId });
const inspect = (mapId, snapshotId, objectId) => call('map_inspect_smartprop', { projectId, mapId, snapshotId, objectId });
const line = (asset, start, end) => ({ type: 'place_smartprop', asset, coordinateSpace: 'local',
  fit: { kind: 'line', start, end } });
const box = (origin, size) => ({ type: 'create_world_box', coordinateSpace: 'local', origin, size,
  material: 'materials/dev/dev_measuregeneric01.vmat' });
const spawn = (className, origin) => ({ type: 'create_entity', coordinateSpace: 'local', className, origin });
const bollards = line(bollard, [-224, -128, 0], [32, -128, 0]);

try {
  const catalog = await call('map_edit_catalog', { operationType: 'place_smartprop' });
  assert.deepEqual(catalog.assets.find(entry => entry.asset === bollard), { asset: bollard, level: 'fit_verified', fits: ['line'] });
  const legacy = await call('map_edit_catalog', { operationType: 'place_linear_smartprop' });
  assert.deepEqual(legacy.variants[0].parameters.properties.asset.enum, [gutter, railing]);
  const profile = await call('smartprop_describe', { projectId, asset: bollard });
  assert.deepEqual(profile.controls.length, { elementPath: [466], locator: '', field: 'm_vDeltaMax', component: 1,
    default: 128, min: 256, max: 420 });
  await assert.rejects(() => plan('base', baseline, [{ operation: { ...bollards, asset: birdSpikes } }]),
    { code: 'SMARTPROP_PROFILE_NOT_FOUND' });
  await assert.rejects(() => plan('base', baseline, [{ operation: bollards }], 'smartprop_bad_hash'),
    { code: 'SMARTPROP_RESOURCE_CHANGED' });
  await assert.rejects(() => plan('base', baseline, [{ operation: line(bollard, [-224, -128, 0], [0, -128, 0]) }]),
    { code: 'SMARTPROP_LENGTH_INVALID' });
  const stock = await inspect('zoo', await sum(zoo), '25bcb17e-5beb-4de3-80c4-0126d7741d51');
  assert.equal(stock.instance.asset, birdSpikes);
  assert.equal(stock.instance.supportLevel, null);
  assert.equal(stock.instance.shapeReferences.length, 1);

  const planned = await plan('base', baseline, [
    { operation: box([0, 0, -16], [896, 608, 32]) },
    { operation: box([-64, 152, 44], [320, 32, 88]) },
    { operation: box([-160, 24, 16], [128, 48, 32]) },
    { operation: spawn('info_player_counterterrorist', [-352, -224, 8]) },
    { operation: spawn('info_player_terrorist', [-352, 224, 8]) },
    { alias: 'gutter', operation: line(gutter, [-224, 128, 96], [96, 128, 96]) },
    { alias: 'railing', operation: line(railing, [-224, 0, 32], [-96, 0, 32]) },
    { alias: 'bollard', operation: bollards },
  ]);
  assert.equal(planned.resources.smartProps[bollard], profile.sha256);
  const placed = await apply('base', planned.planId);
  await copyFile(placed.candidatePath, map('placed'), constants.COPYFILE_EXCL);
  const before = await inspect('placed', placed.candidateSnapshotId, placed.aliases.bollard);
  assert.equal(before.prop.length, 256);
  const edited = await plan('placed', placed.candidateSnapshotId, [
    { operation: { type: 'edit_smartprop', objectId: placed.aliases.bollard, length: 384 } },
    { operation: { type: 'edit_smartprop', objectId: placed.aliases.gutter, start: [-224, 128, 96], end: [96, 128, 88] } },
  ]);
  assert.equal(edited.steps[0].detail.previousLength, 256);
  const review = await apply('placed', edited.planId);
  await assert.rejects(() => call('map_commit_candidate', { projectId, mapId: 'placed', planId: edited.planId,
    expectedSourceSnapshotId: placed.candidateSnapshotId, candidateSnapshotId: review.candidateSnapshotId,
    editorClosed: true }), { code: 'CANDIDATE_ONLY' });
  await copyFile(review.candidatePath, map('review'), constants.COPYFILE_EXCL);
  const props = {};
  for (const [name, id] of Object.entries(placed.aliases))
    props[name] = await inspect('review', review.candidateSnapshotId, id);
  const after = props.bollard;
  assert.equal(after.prop.length, 384);
  assert.equal(after.prop.locatorDeltaMaxY, 256);
  assert.deepEqual(after.prop.start, before.prop.start);
  assert.deepEqual(after.prop.end, [160, -128, 0]);
  assert.equal(after.locatorId, before.locatorId);
  assert.equal(after.locatorReferenceId, before.locatorReferenceId);
  const diff = JSON.parse(await readFile(path.join(path.dirname(review.candidatePath), 'semantic-diff.json'), 'utf8'));
  assert.deepEqual(diff.changes.map(change => JSON.parse(change.path)).filter(field => field[1] === after.locatorId),
    [['element', after.locatorId, 'attribute', 'm_vDeltaMax']]);
  assert.equal(props.railing.prop.length, 128);
  assert.ok(props.gutter.prop.roll < 0);
  assert.ok(props.gutter.prop.end.every((coordinate, index) => Math.abs(coordinate - [96, 128, 88][index]) < 0.001));
  assert.equal(await sum(seed), baseline);
  assert.equal(await sum(map('base')), baseline);
  assert.equal(await sum(map('review')), review.candidateSnapshotId);
  await writeFile(path.join(directory, 'report.json'), JSON.stringify({ map: map('review'),
    snapshotId: review.candidateSnapshotId, baseSnapshotId: baseline, props }, null, 2));
  console.log(JSON.stringify({ directory, candidate: map('review'), snapshotId: review.candidateSnapshotId,
    objectIds: placed.aliases }));
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(entry => JSON.stringify(entry)).join('\n') + '\n');
}
