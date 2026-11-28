import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [gameDirectory, ...options] = process.argv.slice(2);
assert.ok(gameDirectory, 'node scripts/streetscape-demo.mjs <CS2 game 目录> [--replace-stock | --join-platform-stairs | --pool-only] [--no-jet]');
const replaceStock = options.includes('--replace-stock');
const joinPlatformStairs = options.includes('--join-platform-stairs');
assert.ok(!(replaceStock && joinPlatformStairs), '每次回放只选一个基准版本。');
const game = path.resolve(gameDirectory);
const addon = path.resolve(game, '../content/csgo_addons/mcp_lab');
const gameAddon = path.join(game, 'csgo_addons/mcp_lab');
const sourceName = joinPlatformStairs ? 'mcp_streetscape_stock' : replaceStock ? 'mcp_streetscape' : 'mcp_lab';
const base = path.join(addon, 'maps', sourceName + '.vmap');
const garage = path.join(addon, 'maps/mcp_garage_p9c_v2.vmap');
const bank = 'soundevents/soundevents_addon.vsndevts';
const entry = 'maps/scripts/p9c_garage_gate_v2.js';
const scriptAsset = entry.replace(/\.js$/, '.vjs');
const garageVersion = '8406C289335BDB0D624B692C63C63D836CEDEACD055C21CE39C8407C2BA0BFA7';
const reviewedGateScript = '2235FCECE2AE58E06F1EEEC2F447C2189D6C04A06CC0DC3E6D646D907DE46210';
const hash = async file => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
const directory = await mkdtemp(path.resolve('.local/p9/streetscape-'));
const sceneName = joinPlatformStairs ? 'mcp_streetscape_stairs' : replaceStock ? 'mcp_streetscape_stock' : 'mcp_streetscape';
const outputName = 'maps/' + sceneName + '.vmap';
const config = path.join(directory, 'projects.json');
const baseSnapshot = await hash(base);
const full = !replaceStock && !joinPlatformStairs && !options.includes('--pool-only');
if (replaceStock)
  assert.equal(baseSnapshot, '7C6C66DC95544196A952736EDFC0F80D65ABB104601992B4A1EF3C12EA8E4810',
    '已安装街景与原始候选不同，请重新确认两组网格的 UUID。');
if (joinPlatformStairs)
  assert.equal(baseSnapshot, 'C4191FAED55CDB4168C32E58F9272A75655886FCA3702402C121F5452B34248F',
    '已安装原生资产版与交付快照不同，请重新确认楼梯和平台 UUID。');
if (full) {
  assert.equal(await hash(garage), garageVersion, '车库版本变化，请重新审阅源图和选件。');
  assert.equal(await hash(path.join(addon, entry)), reviewedGateScript, '车库脚本变化，请重新审阅实体引用。');
}
await mkdir(path.join(directory, 'maps'), { recursive: true });
await copyFile(base, path.join(directory, 'baseline.vmap'), constants.COPYFILE_EXCL);
await cp(path.join(addon, 'maps/scripts'), path.join(directory, 'maps/scripts'), { recursive: true });
if (full) await copyFile(garage, path.join(directory, 'garage.vmap'), constants.COPYFILE_EXCL);
await writeFile(path.join(directory, 'maps/scripts/tsconfig.streetscape.json'), JSON.stringify({
  compilerOptions: { module: 'esnext', moduleResolution: 'bundler', allowJs: true, checkJs: true, noEmit: true, strict: true },
  files: [path.basename(entry)],
}), { flag: 'wx' });
const stock = ['core', 'csgo'].map(folder => ({ kind: 'vpk', directory: path.join(game, folder, 'pak01_dir.vpk') }));
const profileId = 'garage_gate';
const projectId = 'mcp_lab';
const assetSources = [...stock, { kind: 'addon', gameAddonRoot: gameAddon }];
const gateModel = 'models/props/de_train/hr_t/garage_door_a/garage_door_a.vmdl';
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{
  projectId, rootPath: directory, assetSources, soundToolsGameRoot: game,
  maps: [{ mapId: 'mcp_lab', path: 'baseline.vmap' }, { mapId: 'garage', path: 'garage.vmap' },
    { mapId: 'pool', path: 'pool.vmap' }, { mapId: 'store', path: 'store.vmap' }, { mapId: 'result', path: outputName }],
  modelAssets: [{ model: gateModel, classes: ['prop_dynamic'], source: stock[1] }],
  scripts: { apiDirectory: path.resolve(game, '../content/csgo_addons/cs_script_demo/maps/scripts'), files: [],
    projects: [{ scriptProjectId: profileId, sourceRoot: 'maps/scripts', entry, tsconfigPath: 'maps/scripts/tsconfig.streetscape.json' }] },
  analysisProfiles: [{ profileId, mapId: 'garage', scriptProjectId: profileId, scriptEntityName: 'p9c_garage_script',
    scriptAsset, scriptArtifactRoot: gameAddon, resources: [] }],
}] }), { flag: 'wx' });
const client = new Client({ name: 'streetscape-demo', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath,
  args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe' });
transport.stderr?.pipe(process.stderr);
await client.connect(transport);
const trace = [];
async function call(name, args = {}) {
  const input = { projectId, ...args };
  if (name === 'map_edit_catalog') delete input.projectId;
  const { structuredContent, isError, content } = await client.callTool({ name, arguments: input }, undefined, { timeout: 180_000 });
  const result = structuredContent ?? content;
  trace.push({ name, args: input, result, isError: !!isError });
  if (isError) {
    const detail = structuredContent ?? JSON.parse(content[0].text);
    throw Object.assign(new Error(detail.message), detail);
  }
  return result;
}
const compose = steps => ({ type: 'compose', steps });
const local = (alias, type, fields) => ({ alias, operation: { type, coordinateSpace: 'local', ...fields } });
const wall = 'materials/dev/reflectivity_30.vmat';
const accent = 'materials/dev/dev_measuregeneric01.vmat';
const water = 'materials/de_aztec/hr_aztec/hr_aztec_water_shallow.vmat';
const gutter = 'models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart';
const railing = 'models/generic/trimkit_01/trimkit_01_railing_generic.vsmart';
const box = (alias, origin, size, material = wall) => local(alias, 'create_world_box', { origin, size, material });
async function plan(mapId, snapshotId, steps) {
  return call('map_plan_edit', { mapId, snapshotId, operation: compose(steps) });
}
async function apply(mapId, snapshotId, steps, destination) {
  const preview = await plan(mapId, snapshotId, steps);
  const applied = await call('map_apply_edit', { mapId, planId: preview.planId });
  assert.equal(applied.sourceSnapshotId, snapshotId);
  const file = path.join(directory, destination);
  await copyFile(applied.candidatePath, file, constants.COPYFILE_EXCL);
  assert.equal(await hash(file), applied.candidateSnapshotId);
  return { preview, applied, file };
}
const shopFloorZ = 0;
const shopCeilingZ = shopFloorZ + 168;
const shopCeilingThickness = 6;
const windowSillZ = shopFloorZ + 56;
const windowHeight = 88;
const windowHeadZ = windowSillZ + windowHeight;
const trim = (alias, x, width) => local(alias, 'fit_window_trim', { bottomCenter: [x, 56, windowSillZ], outward: [0, -1, 0],
  width, height: windowHeight, frameWidth: 6, frameDepth: 4, sillProjection: 14, sillDrop: 2, sillThickness: 3, material: accent });
const shopFront = (alias, x, width, bottomZ, topZ) =>
  box(alias, [x, 64, (bottomZ + topZ) / 2], [width, 16, topZ - bottomZ]);
const shape = step => step.detail.streetscape;
const stockLadder = local('ladder', 'place_climbable_ladder', { bottom: [2402, 164, 0], topZ: 256, outward: [1, 0, 0],
  width: 24, standOff: 7, visualAsset: 'train_ladder_a' });
const stockRails = local('handrail', 'place_railing_run', { points: [[2592, 466, 0], [2720, 466, 96],
  [2968, 466, 96], [2968, 574, 96], [2720, 574, 96]], assetKit: 'cbble_metal_railing' });
const platformStairs = local('stairs', 'create_stairs', { origin: [2592, 520, 0], yaw: 0,
  stepCount: 8, treadDepth: 16, width: 112, totalRise: 96, material: wall, sideMaterial: wall });

async function inspectJoinedStairs(mapId, snapshotId, step, landingId) {
  const { rootId, memberIds, stairs } = step.detail;
  assert.equal(step.operation.joinSteps, true);
  assert.equal(stairs.joined, true);
  assert.equal(stairs.steps.length, 8);
  assert.equal(memberIds.length, 1);
  const [meshId] = memberIds;
  assert.ok(stairs.steps.every(tread => tread.meshId === meshId));
  const mesh = await call('map_inspect_mesh', { mapId, snapshotId, meshId });
  assert.equal(mesh.closed, true);
  assert.equal(mesh.boundaryHalfEdgeCount, 0);
  assert.deepEqual(mesh.parentIds, [rootId]);
  assert.equal(mesh.faces.filter(face => Math.abs(face.normal[1]) > 0.99).length, 2);
  const [min, max] = stairs.landingEdge;
  const geometry = await call('map_geometry_catalog', { mapId, spatial: { kind: 'mesh', area: {
    min: [min[0] - 1, min[1], min[2] - 1], max: [max[0] + 1, max[1], max[2] + 1],
  } } });
  const staircase = geometry.objects.find(object => object.objectId === meshId);
  const landing = geometry.objects.find(object => object.objectId === landingId);
  assert.deepEqual(staircase.bounds.max, [max[0], max[1], max[2]]);
  assert.deepEqual([landing.bounds.min[0], landing.bounds.min[1], landing.bounds.max[2]], min);
  assert.equal(landing.bounds.max[1], max[1]);
  return { rootId, meshId, closed: mesh.closed, faceCount: mesh.faces.length, vertexCount: mesh.vertices.length,
    landingId, edge: stairs.landingEdge };
}

async function inspectStock(mapId, snapshotId, ladder, rails) {
  assert.equal(ladder.visualKind, 'prop_static');
  assert.equal(rails.kind, 'prop_static');
  assert.deepEqual(ladder.modelParts.map(p => p.topZ), [128, 256]);
  const slopes = rails.modelParts.filter(part => part.model.endsWith('_stairs_01.vmdl'));
  assert.equal(slopes.length, 3);
  assert.deepEqual(slopes[0].start, stockRails.operation.points[0]);
  assert.deepEqual(slopes.at(-1).end, stockRails.operation.points[1]);
  for (const piece of [ladder.modelParts[0], ladder.modelParts[1], slopes[0],
    rails.modelParts.find(part => part.model.endsWith('_64.vmdl')), rails.modelParts.find(part => part.model.endsWith('_pole.vmdl'))]) {
    const { entity, properties } = await call('map_get_entity', { mapId, snapshotId, entityId: piece.objectId });
    assert.equal(entity.className, 'prop_static');
    assert.equal(properties.model.value, piece.model);
  }
  const brush = await call('map_inspect_mesh', { mapId, snapshotId, meshId: ladder.climbMeshId });
  assert.ok(JSON.stringify(brush).includes(ladder.ladderMaterial));
}

async function replaceStockMeshes() {
  const oldGroups = ['7ca584e6-7624-0733-0fc0-cd1a4f1f6c8e', 'e263d768-457f-1a62-f7b6-34d6bdb38b44'];
  assert.equal((await call('map_summary', { mapId: 'mcp_lab' })).snapshotId, baseSnapshot);
  await assert.rejects(plan('mcp_lab', baseSnapshot, [{ ...stockLadder, operation: { ...stockLadder.operation, topZ: 255 } }]),
    { code: 'INVALID_ARGUMENT' });
  const result = await apply('mcp_lab', baseSnapshot, [
    { operation: { type: 'delete_objects', objectIds: oldGroups } }, stockLadder, stockRails,
  ], outputName);
  const snapshotId = result.applied.candidateSnapshotId;
  const ladder = shape(result.applied.steps[1]), rails = shape(result.applied.steps[2]);
  await inspectStock('result', snapshotId, ladder, rails);
  const groups = await call('map_geometry_catalog', { mapId: 'result' });
  for (const id of oldGroups) assert.ok(!groups.groups.some(group => group.groupId === id));
  for (const targetName of ['p9c_garage_gate', 'p9c_close_gate', 'p9c_open_gate']) {
    const [original, revised] = await Promise.all(['mcp_lab', 'result'].map(mapId => call('map_find_entities', { mapId, targetName })));
    assert.equal(original.total, 1);
    assert.equal(revised.total, 1);
    assert.equal(original.entities[0].entityId, revised.entities[0].entityId);
    if (targetName === 'p9c_garage_gate') continue;
    const runs = await Promise.all([original, revised].map((map, i) => call('map_get_connections', {
      mapId: i ? 'result' : 'mcp_lab', snapshotId: map.snapshotId, entityId: map.entities[0].entityId,
    })));
    assert.deepEqual(runs[0].items, runs[1].items);
  }
  assert.equal(await hash(base), baseSnapshot);
  const report = { directory, base, baseSnapshot, file: result.file, mapName: sceneName,
    planId: result.preview.planId, candidateSnapshotId: snapshotId, removedGroups: oldGroups,
    ladder, rails, gateAndButtonsUnchanged: true, runtime: 'pending' };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ directory, file: report.file, mapName: sceneName, planId: report.planId,
    candidateSnapshotId: snapshotId, ladderParts: ladder.modelParts.length, railingParts: rails.modelParts.length }));
}

async function joinExistingPlatformStairs() {
  const oldGroup = '90671c87-1568-70b5-601a-871d6e1e004f';
  const landingId = '7973e404-a375-aff1-d70a-edd60eed380b';
  const catalog = await call('map_edit_catalog', { operationType: 'create_stairs' });
  assert.ok(catalog.variants.some(variant => variant.at === 'operation.steps[].operation'));
  assert.equal((await call('map_summary', { mapId: 'mcp_lab' })).snapshotId, baseSnapshot);
  const before = await call('map_geometry_catalog', { mapId: 'mcp_lab' });
  assert.equal(before.groups.find(group => group.groupId === oldGroup).memberCount, 8);
  const result = await apply('mcp_lab', baseSnapshot, [
    { operation: { type: 'delete_objects', objectIds: [oldGroup] } }, platformStairs,
  ], outputName);
  const snapshotId = result.applied.candidateSnapshotId;
  const stairs = await inspectJoinedStairs('result', snapshotId, result.applied.steps[1], landingId);
  const after = await call('map_geometry_catalog', { mapId: 'result' });
  assert.ok(!after.groups.some(group => group.groupId === oldGroup));
  assert.equal(after.groups.find(group => group.groupId === stairs.rootId).memberCount, 1);
  assert.equal(await hash(base), baseSnapshot);
  const report = { directory, base, baseSnapshot, file: result.file, mapName: sceneName,
    planId: result.preview.planId, candidateSnapshotId: snapshotId, removedGroup: oldGroup, stairs, runtime: 'pending' };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
}

async function run() {
  const supported = await call('map_edit_catalog');
  for (const op of ['create_water_surface', 'place_fountain_jet', 'fit_window_trim', 'place_linear_smartprop',
    'place_drainpipe_run', 'place_climbable_ladder', 'place_railing_run', 'import_selection'])
    assert.ok(supported.operations.includes(op), op);
  if (replaceStock) return replaceStockMeshes();
  if (joinPlatformStairs) return joinExistingPlatformStairs();
  assert.equal((await call('map_summary', { mapId: 'mcp_lab' })).snapshotId, baseSnapshot);
  const waterStep = local('water', 'create_water_surface', { min: [1536, -400, 8], max: [1760, -216, 26], material: water });
  const narrow = await plan('mcp_lab', baseSnapshot, [local('water', 'create_water_surface',
    { min: [1536, -400, 8], max: [1632, -216, 24], material: water })]);
  assert.deepEqual(shape(narrow.steps[0]).max, [1632, -216, 24]);
  await assert.rejects(plan('mcp_lab', baseSnapshot, [local('invalid_water', 'create_water_surface',
    { min: [1536, -400, 8], max: [1535, -216, 24], material: water })]));
  await assert.rejects(plan('mcp_lab', baseSnapshot, [local('invalid_slope', 'place_linear_smartprop',
    { asset: railing, start: [2600, 430, 0], end: [2728, 430, 30] })]), { code: 'INVALID_ARGUMENT' });
  const poolSteps = [
    box('foundation', [2192, 0, -16], [1840, 1536, 32]),
    box('pool_bottom', [1648, -308, 4], [248, 208, 8], accent),
    box('pool_near', [1648, -406, 20], [248, 12, 40]),
    box('pool_far', [1648, -210, 20], [248, 12, 40]),
    box('pool_west', [1530, -308, 20], [12, 184, 40]),
    box('pool_east', [1766, -308, 20], [12, 184, 40]),
    box('nozzle', [1648, -308, 19], [12, 12, 22], accent),
    waterStep,
  ];
  if (!options.includes('--no-jet')) poolSteps.push(local('jet', 'place_fountain_jet', {
    origin: [1648, -308, 30], angles: [0, 0, 0], effect: 'particles/maps/de_inferno/inferno_fountain_top_spout.vpcf',
  }));
  const pool = await apply('mcp_lab', baseSnapshot, poolSteps, full ? 'pool.vmap' : outputName);
  const poolSnapshot = pool.applied.candidateSnapshotId;
  const poolMap = full ? 'pool' : 'result';
  const waterShape = shape(pool.applied.steps.find(s => s.operation.type === 'create_water_surface'));
  assert.deepEqual(waterShape.min, [1536, -400, 8]);
  assert.deepEqual(waterShape.max, [1760, -216, 26]);
  assert.equal((await call('map_get_entity', { mapId: poolMap, snapshotId: poolSnapshot,
    entityId: waterShape.entityId })).entity.className, 'func_water');
  const mesh = await call('map_inspect_mesh', { mapId: poolMap, snapshotId: poolSnapshot, meshId: waterShape.meshId });
  assert.ok(JSON.stringify(mesh).includes(water));

  let current = pool;
  if (full) {
    const shop = [
      box('roof', [2084, 280, 250], [636, 456, 12]),
      box('interior_ceiling', [2084, 284, shopCeilingZ + shopCeilingThickness / 2], [600, 424, shopCeilingThickness],
        'materials/dev/reflectivity_30.vmat'),
      local('interior_light', 'create_entity', { className: 'light_omni2', targetName: 'streetscape_shop_interior_light',
        origin: [2084, 272, shopCeilingZ - 24], lumens: 1800, range: 512, color: [255, 244, 228] }),
      box('back', [2084, 504, 122], [616, 16, 244]),
      box('west', [1776, 284, 122], [16, 424, 244]),
      box('side_front', [2392, 139, 122], [16, 166, 244]),
      box('side_back', [2392, 459, 122], [16, 74, 244]),
      box('gate_lintel', [2392, 320, 198], [16, 196, 92]),
      box('gate_housing', [2392, 320, 286], [30, 208, 84]),
      shopFront('base_left', 1998, 444, shopFloorZ, windowSillZ),
      shopFront('front_header', 2084, 616, windowHeadZ, 244),
      shopFront('front_west', 1808, 64, windowSillZ, windowHeadZ),
      shopFront('front_middle', 1970, 60, windowSillZ, windowHeadZ),
      shopFront('front_east', 2184, 72, windowSillZ, windowHeadZ),
      shopFront('front_end', 2356, 72, shopFloorZ, windowHeadZ),
      trim('small_window', 1890, 100),
      trim('large_window', 2074, 148),
      local('shop_sign', 'create_entity', { className: 'point_worldtext', targetName: 'streetscape_shop',
        origin: [2270, 55, 197], angles: [0, 270, 0], message: 'STREET SHOP', fontSize: 12 }),
      local('gutter', 'place_linear_smartprop', { asset: gutter, start: [1776, 34, 253], end: [2352, 34, 247] }),
      local('pipe', 'place_drainpipe_run', { outlet: [2352, 34, 247], foot: [2352, 40, 0], offsetBaseZ: 208 }),
      stockLadder,
      platformStairs,
      box('landing', [2848, 520, 88], [256, 112, 16]),
      box('button_support', [2848, 520, 111], [8, 72, 30]),
      stockRails,
    ];
    await assert.rejects(plan('pool', poolSnapshot, [trim('invalid_trim', 1890, 8)]), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(plan('pool', poolSnapshot, [local('invalid_ladder', 'place_climbable_ladder', {
      bottom: [2402, 164, 0], topZ: 20, outward: [1, 0, 0], width: 32, standOff: 7, rungSpacing: 16, material: accent,
    })]), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(plan('pool', poolSnapshot, [local('invalid_pipe', 'place_drainpipe_run', {
      outlet: [2352, 34, 247], foot: [2352, 34, 0], offsetBaseZ: 208,
    })]), { code: 'INVALID_ARGUMENT' });
    const store = await apply('pool', poolSnapshot, shop, 'store.vmap');
    const storeSnapshot = store.applied.candidateSnapshotId;
    const details = Object.fromEntries(store.applied.steps.map((step, i) => [shop[i].alias, shape(step)]));
    await inspectJoinedStairs('store', storeSnapshot,
      store.applied.steps.find(step => step.operation.type === 'create_stairs'), store.applied.aliases.landing);
    assert.deepEqual([details.small_window.clearWidth, details.large_window.clearWidth], [88, 136]);
    assert.ok(details.small_window.sillFront[1] < details.small_window.sillBack[1]);
    assert.ok(details.small_window.sillFront[2] < details.small_window.sillBack[2]);
    await inspectStock('store', storeSnapshot, details.ladder, details.handrail);
    const g = await call('map_inspect_smartprop', { mapId: 'store', snapshotId: storeSnapshot, objectId: store.applied.aliases.gutter });
    assert.ok(Math.abs(g.prop.end[2] - 247) < 0.001);
    for (const piece of details.pipe.pieces)
      assert.equal((await call('map_get_entity', { mapId: 'store', snapshotId: storeSnapshot, entityId: piece.objectId })).properties.model.value, piece.model);

    const entityNames = ['p9c_garage_mover', 'p9c_garage_gate', 'p9c_garage_blocker', 'p9c_garage_finish', 'garage_button_click',
      'p9c_garage_script', 'p9c_close_gate', 'p9c_open_gate', 'p9c_close_label', 'p9c_open_label'];
    const selected = await Promise.all(entityNames.map(targetName => call('map_find_entities', { mapId: 'garage', targetName })));
    const ids = selected.map(result => {
      assert.equal(result.total, 1);
      assert.equal(result.snapshotId, garageVersion);
      return result.entities[0].entityId;
    });
    const importStep = { alias: 'side_gate', operation: { type: 'import_selection', coordinateSpace: 'world',
      sourceMapId: 'garage', sourceSnapshotId: garageVersion, objectIds: ids, translation: [2392, 320, -128],
      scriptEntityNames: { [scriptAsset]: entityNames.slice(0, 5) },
      reviewedScriptHashes: { [scriptAsset]: reviewedGateScript },
      soundEventBanks: [{ bank, sourceKind: 'addon' }, { bank: 'soundevents/game_sounds_world.vsndevts', sourceKind: 'vpk' }] } };
    await assert.rejects(plan('store', storeSnapshot, [{ ...importStep, operation: { ...importStep.operation,
      sourceSnapshotId: '0'.repeat(64) } }]), { code: 'IMPORT_SOURCE_CHANGED' });
    await assert.rejects(plan('store', storeSnapshot, [{ ...importStep, operation: { ...importStep.operation,
      objectIds: ids.slice(1) } }]), { code: 'IMPORT_DEPENDENCY' });
    current = await apply('store', storeSnapshot, [importStep], outputName);
    const final = current.applied.candidateSnapshotId;
    const imported = current.applied.steps[0].detail;
    assert.notEqual(imported.copies[ids[1]], ids[1]);
    const importedGate = await call('map_get_entity', { mapId: 'result', snapshotId: final, entityId: imported.copies[ids[1]] });
    assert.equal(importedGate.properties.parentname.value, 'p9c_garage_mover');
    for (const [index, parameter] of [[6, 'CloseGarageGate'], [7, 'OpenGarageGate']]) {
      const connections = await call('map_get_connections', { mapId: 'result', snapshotId: final, entityId: imported.copies[ids[index]] });
      assert.equal(connections.items[0].parameter, parameter);
      assert.deepEqual(connections.items[0].targetEntityIds, [imported.copies[ids[5]]]);
    }
    assert.equal(await hash(garage), garageVersion);
  }
  assert.equal(await hash(base), baseSnapshot);
  const report = { directory, base, baseSnapshot, sourceGarage: full ? garage : undefined,
    garageSnapshot: full ? garageVersion : undefined, file: current.file, candidateSnapshotId: current.applied.candidateSnapshotId,
    planId: current.preview.planId, poolSnapshot, waterShape, mapName: sceneName, compiled: 'pending', runtime: 'pending' };
  console.log(JSON.stringify(report));
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
}

try {
  await run();
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(item => JSON.stringify(item)).join('\n') + '\n', { flag: 'wx' });
}
