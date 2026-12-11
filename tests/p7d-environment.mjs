import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { query } from '../.local/dist/src/mcp-server/adapter.js';
import { getOutput } from '../.local/dist/src/mcp-server/schemas.js';
import { hashFile } from '../.local/dist/src/mcp-server/patches.js';
import { loadConfig, mapPath } from '../.local/dist/src/mcp-server/config.js';

await mkdir('.local/p7d', { recursive: true });
const root = await mkdtemp(path.resolve('.local/p7d/test-'));
const map = path.join(root, 'environment.vmap');
const sourceMap = process.env.P7D_TEST_MAP ?? await mapPath(await loadConfig(), 'mcp_lab', 'mcp_lab');
const sourceHash = await hashFile(sourceMap);
await copyFile(sourceMap, map);
const assets = path.join(root, 'game');
await mkdir(path.join(assets, 'materials/dev'), { recursive: true });
await mkdir(path.join(assets, 'postprocessing'), { recursive: true });
const skyFile = path.join(assets, 'materials/dev/default_sky.vmat_c');
await writeFile(skyFile, 'fixture resource identity, not a Valve compile artifact');
await writeFile(path.join(assets, 'postprocessing/test.vpost_c'), 'fixture postprocessing identity');
const configPath = path.join(root, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId: 'p7d', rootPath: root, sourceWritesEnabled: true,
  maps: [{ mapId: 'environment', path: 'environment.vmap' }],
  assetSources: [{ kind: 'addon', gameAddonRoot: assets }]
}] }));
const client = new Client({ name: 'p7d-environment', version: '1' });
let calls = 0;
await client.connect(new StdioClientTransport({ command: process.execPath,
  args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe' }));
async function call(name, args, code) {
  calls++;
  const response = await client.callTool({ name, arguments: { projectId: 'p7d', mapId: 'environment', ...args } });
  const out = response.structuredContent;
  if (code) { assert.equal(response.isError, true, JSON.stringify(out)); assert.equal(out?.code, code); }
  else assert.ok(!response.isError, JSON.stringify(out ?? response));
  return out;
}
const create = (className, settings, extra = {}) => ({ type: 'create_entity', className,
  coordinateSpace: 'local', origin: [0,0,64], settings, ...extra });
const update = (className, entityId, settings) => ({ type: 'update_entity', className, entityId, coordinateSpace: 'local', settings });
try {
  const snapshotId = await hashFile(map);
  const catalog = await client.callTool({ name: 'map_entity_catalog', arguments: {} });
  assert.ok(catalog.structuredContent.classes.find(c => c.className === 'env_gradient_fog').settings.farz);
  const omni = catalog.structuredContent.classes.find(c => c.className === 'light_omni2');
  assert.equal(omni.settings.brightness_lumens.default, 600);
  const lampPlan = await call('map_plan_edit', { snapshotId, operation: {
    type: 'create_entity', className: 'light_omni2', coordinateSpace: 'local', origin: [32,0,64], targetName: 'p7d_default_omni',
  } });
  const lampCandidate = await call('map_apply_edit', { planId: lampPlan.planId });
  const lamps = await call('map_find_entities', { candidatePlanId: lampPlan.planId, targetName: 'p7d_default_omni' });
  assert.equal(lamps.entities.length, 1);
  const lamp = await query('get', lampCandidate.candidatePath, { entityId: lamps.entities[0].entityId,
    snapshotId: lampCandidate.candidateSnapshotId }, getOutput);
  assert.equal(lamp.properties.brightness_lumens.value, '600');
  assert.equal(lamp.properties.range.value, '256');
  assert.deepEqual(lamp.entity.origin, [32,0,64]);
  const resources = await client.callTool({ name: 'asset_search', arguments: { projectId: 'p7d', kind: 'postprocessing', query: 'test' } });
  assert.equal(resources.structuredContent.results[0].name, 'postprocessing/test.vpost');
  // Exercise updates on the native Hammer-authored objects in the copied map.
  const nativeEdits = [];
  for (const [className, field, value] of [
    ['env_sky', 'brightnessscale', 1.125], ['light_environment', 'brightness', 2.125],
    ['env_cubemap_fog', 'cubemapfogmaxopacity', .75], ['post_processing_volume', 'fadetime', 1.125],
    ['env_combined_light_probe_volume', 'indoor_outdoor_level', 1]
  ]) {
    const found = await call('map_find_entities', { className, limit: 50 });
    if (!found.entities.length) continue;
    const entityId = found.entities[0].entityId;
    const detail = await query('get', map, { entityId, snapshotId }, getOutput);
    if (String(detail.properties[field]?.value) !== String(value))
      nativeEdits.push({ operation: update(className, entityId, { [field]: value }) });
  }
  if (nativeEdits.length) {
    const nativePlan = await call('map_plan_edit', { snapshotId, operation: { type: 'compose', steps: nativeEdits } });
    await call('map_apply_edit', { planId: nativePlan.planId });
  }
  const steps = [
    { alias: 'sky', operation: create('env_sky', {}, { targetName: 'p7d_sky' }) },
    { alias: 'sun', operation: create('light_environment', { skytexture: 'p7d_sky', brightness: 2 }, { angles: [45,60,0] }) },
    { alias: 'fog', operation: create('env_gradient_fog', { fogstart: 32, fogend: 1024, farz: 4096 }) },
    { alias: 'skyfog', operation: create('env_cubemap_fog', { cubemapfogskyentity: 'p7d_sky' }) },
    { alias: 'exposure', operation: create('post_processing_volume', { master: true, minexposure: .5, maxexposure: 2,
      postprocessing: 'postprocessing/test.vpost' }, { size: [256,256,128] }) },
    { alias: 'probe', operation: create('env_combined_light_probe_volume', { box_mins: [-128,-128,-64], box_maxs: [128,128,64] }) },
    { alias: 'lamp', operation: { type: 'create_entity', className: 'light_omni2', coordinateSpace: 'local', origin: [32,0,64], lumens: 200 } },
    { alias: 'ceiling', operation: create('light_barn', { color: [255,224,188] }, { angles: [90,0,0] }) },
    { operation: update('env_gradient_fog', '@fog', { fogend: 2048 }) },
    { operation: update('light_omni2', '@lamp', { brightness_lumens: 800 }) }
  ];
  const existing = await call('map_find_entities', { className: 'post_processing_volume', limit: 50 });
  for (const entity of existing.entities) {
    const detail = await query('get', map, { entityId: entity.entityId, snapshotId }, getOutput);
    if (detail.properties.master?.value === '1')
      steps.unshift({ operation: update('post_processing_volume', entity.entityId, { master: false }) });
  }
  const planned = await call('map_plan_edit', { snapshotId, operation: { type: 'compose', steps } });
  assert.equal(Object.keys(planned.environmentResources).length, 2);
  const candidate = await call('map_apply_edit', { planId: planned.planId });
  assert.equal((await call('map_apply_edit', { planId: planned.planId })).candidateSnapshotId, candidate.candidateSnapshotId);
  assert.equal(await hashFile(map), snapshotId);
  async function readEntity(id, file = candidate.candidatePath, hash = candidate.candidateSnapshotId) {
    return query('get', file, { entityId: id, snapshotId: hash }, getOutput);
  }
  const fog = await readEntity(planned.aliases.fog);
  assert.equal(fog.properties.fogend.value, '2048');
  assert.equal(fog.properties.farz.value, '4096');
  const exposure = await readEntity(planned.aliases.exposure);
  assert.equal(exposure.properties.master.value, '1');
  assert.ok(exposure.attributes.children.value.length);
  assert.equal((await readEntity(planned.aliases.lamp)).properties.brightness_lumens.value, '800');
  const ceiling = await readEntity(planned.aliases.ceiling);
  assert.equal(ceiling.entity.className, 'light_barn');
  assert.deepEqual(ceiling.entity.angles, [90,0,0]);
  assert.deepEqual(['brightness_lumens', 'directlight', 'luminaire_shape', 'color', 'size_params'].map(key =>
    ceiling.properties[key].value), ['224', '1', '1', '255 224 188', '16 16 0.0625']);
  const rejected = [
    create('env_gradient_fog', { fogstart: 100, fogend: 50 }),
    create('env_gradient_fog', { farz: 0 }),
    create('env_cubemap_fog', { cubemapfogsource: 2 }),
    create('env_combined_light_probe_volume', { box_mins: [10,0,0], box_maxs: [0,64,64] }),
    create('post_processing_volume', { minexposure: 2, maxexposure: 1 }, { size: [32,32,32] }),
    create('light_barn', { luminaire_shape: 0 })
  ];
  for (const operation of rejected) await call('map_plan_edit', { snapshotId, operation }, 'INVALID_ARGUMENT');
  await call('map_plan_edit', { snapshotId, operation: create('light_environment', { skytexture: 'missing' }) }, 'ENVIRONMENT_REFERENCE_INVALID');
  await call('map_plan_edit', { snapshotId, operation: create('env_sky', { skyname: 'materials/dev/missing.vmat' }) }, 'ASSET_NOT_FOUND');
  // A resource changed after planning must block apply and source commit.
  const bytes = await readFile(skyFile);
  await writeFile(skyFile, 'changed');
  await call('map_apply_edit', { planId: planned.planId }, 'RESOURCE_CHANGED');
  await call('map_commit_candidate', { planId: planned.planId, expectedSourceSnapshotId: snapshotId,
    candidateSnapshotId: candidate.candidateSnapshotId, editorClosed: true }, 'RESOURCE_CHANGED');
  await writeFile(skyFile, bytes);
  if (process.argv.includes('--transactions')) {
    await call('map_commit_candidate', { planId: planned.planId, expectedSourceSnapshotId: snapshotId,
      candidateSnapshotId: candidate.candidateSnapshotId, editorClosed: true });
    await call('map_plan_edit', { snapshotId: candidate.candidateSnapshotId,
      operation: create('post_processing_volume', { master: true }, { size: [32,32,32] }) }, 'ENVIRONMENT_MASTER_CONFLICT');
    // Validate partial updates against the existing other half of a range.
    await call('map_plan_edit', { snapshotId: candidate.candidateSnapshotId,
      operation: update('env_gradient_fog', planned.aliases.fog, { fogstart: 3000 }) }, 'INVALID_ARGUMENT');
    const edit = await call('map_plan_edit', { snapshotId: candidate.candidateSnapshotId,
      operation: update('env_gradient_fog', planned.aliases.fog, { fogcolor: [64,96,128], farz: -1 }) });
    const edited = await call('map_apply_edit', { planId: edit.planId });
    const value = await readEntity(planned.aliases.fog, edited.candidatePath, edited.candidateSnapshotId);
    assert.equal(value.properties.fogcolor.value, '64 96 128');
    assert.equal(value.properties.fogend.value, '2048');
    await call('map_restore_backup', { planId: planned.planId, expectedSourceSnapshotId: candidate.candidateSnapshotId, editorClosed: true });
    assert.equal(await hashFile(map), snapshotId);
  }
  assert.equal(await hashFile(sourceMap), sourceHash);
  const report = { root, calls, planId: planned.planId, candidatePath: candidate.candidatePath,
    snapshotId, candidateSnapshotId: candidate.candidateSnapshotId, transactions: process.argv.includes('--transactions') };
  await writeFile(path.join(root, 'test-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { await client.close(); }
