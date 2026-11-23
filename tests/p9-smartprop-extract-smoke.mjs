import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [vpk, map] = process.argv.slice(2);
assert(vpk, 'node tests/p9-smartprop-extract-smoke.mjs <pak01_dir.vpk> [seed.vmap]');
await mkdir('.local/p9', { recursive: true });
const directory = await mkdtemp(path.resolve('.local/p9/smartprop-extract-'));
const config = path.join(directory, 'projects.json');
const projectId = 'mcp_lab';
const lamp = 'models/generic/interior_lamp_kit_03/interior_lamp_kit_03.vsmart';
const maps = map ? ['base', 'placed', 'edited'].map(mapId => ({ mapId, path: mapId + '.vmap' })) : [];
const projects = [{ projectId, rootPath: directory, sourceWritesEnabled: !!map,
  assetSources: [{ kind: 'vpk', directory: path.resolve(vpk) }], maps }];
if (map) {
  await copyFile(map, path.join(directory, 'base.vmap'));
  const alternate = path.join(directory, 'different-resource');
  const fake = path.join(alternate, lamp + '_c');
  await mkdir(path.dirname(fake), { recursive: true });
  await writeFile(fake, 'different bytes');
  projects.push({ projectId: 'wrong_hash', rootPath: directory, assetSources: [{ kind: 'addon', gameAddonRoot: alternate }], maps });
}
await writeFile(config, JSON.stringify({ configVersion: 1, projects }));
const client = new Client({ name: 'smartprop-extract-smoke', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath,
  args: [path.resolve('.local/dist/src/mcp-server/server.js')], env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe' }));
async function call(name, args) {
  const { structuredContent, content, isError } = await client.callTool({ name, arguments: { projectId, ...args } });
  if (isError) throw Object.assign(new Error(structuredContent?.message ?? JSON.stringify(content)), structuredContent);
  return structuredContent;
}
const profiles = JSON.parse(await readFile('src/MapAdapter/SmartPropProfiles.json', 'utf8'));
const unregistered = [
  'models/generic/ladder_01/ladder_01.vsmart',
  'models/generic/gutter_kit_01/gutter_kit_pipes_generic_01.vsmart',
  'models/cs_italy/italy_windowkit_01/italy_windowkit01_window_01.vsmart',
];
try {
  const drafts = [];
  for (const asset of [...profiles.map(profile => profile.asset), ...unregistered])
    drafts.push(await call('smartprop_extract', { asset }));
  await writeFile(path.join(directory, 'drafts.json'), JSON.stringify(drafts, null, 2));
  console.log(path.join(directory, 'drafts.json'));
  for (const profile of profiles) {
    const draft = drafts.find(entry => entry.asset === profile.asset);
    assert.equal(draft.sha256, profile.sha256, profile.asset);
    assert.deepEqual(draft.classNames, profile.classNames, profile.asset);
    assert.equal(draft.pathReference, profile.pathReference ?? null, profile.asset);
    for (const [key, control] of Object.entries(profile.controls)) {
      const evidence = draft.controls[key];
      assert(evidence, `${profile.asset} ${key}`);
      for (const field of ['elementPath', 'locator', 'field', 'component', 'default'])
        assert.deepEqual(evidence[field], control[field], `${profile.asset} ${key}.${field}`);
    }
  }
  for (const asset of unregistered) {
    const draft = drafts.find(entry => entry.asset === asset);
    assert.equal(draft.level, null);
    assert.equal(draft.frame, null);
    assert(draft.evidence.needsReview.includes('fits'));
    assert(draft.evidence.models.length > 0);
  }
  const discovered = await call('smartprop_describe', { asset: unregistered[0] });
  assert.equal(discovered.sha256, drafts.find(entry => entry.asset === unregistered[0]).sha256);
  assert.equal(discovered.sourceWrite, false);
  const pipe = 'smartprops/pipes/nuke_pipe_kit_01.vsmart';
  const search = await call('asset_search', { kind: 'smartprop', query: pipe });
  assert(search.results.some(asset => asset.name === pipe));

  if (map) {
    const plan = (mapId, snapshotId, steps, project = projectId) => call('map_plan_edit', {
      projectId: project, mapId, snapshotId, operation: { type: 'compose', steps },
    });
    const apply = (mapId, planId) => call('map_apply_edit', { mapId, planId });
    const inspect = (mapId, snapshotId, objectId) => call('map_inspect_smartprop', { mapId, snapshotId, objectId });
    const readBool = prop => prop.instance.parameters.fields.values[0].fields.value.fields.value.value;
    const base = (await call('map_summary', { mapId: 'base' })).snapshotId;
    const point = { type: 'place_smartprop', asset: lamp, coordinateSpace: 'local', fit: { kind: 'point', origin: [128, 128, 128] } };
    const configured = { ...point, parameters: { Enable_Glass: false }, seed: 42 };
    for (const invalid of [{ parameters: { NotExposed: true } }, { parameters: { Enable_Glass: 1 } }])
      await assert.rejects(() => plan('base', base, [{ operation: { ...point, ...invalid } }]), { code: 'SMARTPROP_PARAMETER_INVALID' });
    await assert.rejects(() => plan('base', base, [{ operation: { ...point, variant: 'unknown' } }]), { code: 'SMARTPROP_VARIANT_INVALID' });
    await assert.rejects(() => plan('base', base, [{ operation: { ...point, asset: 'models/unknown.vsmart' } }]),
      { code: 'SMARTPROP_PROFILE_NOT_FOUND' });
    await assert.rejects(() => plan('base', base, [{ operation: configured }], 'wrong_hash'), { code: 'SMARTPROP_RESOURCE_CHANGED' });
    const place = await plan('base', base, [{ alias: 'configured', operation: configured },
      { alias: 'defaults', operation: { ...point, fit: { ...point.fit, origin: [192, 128, 128] } } }]);
    const placed = await apply('base', place.planId);
    await copyFile(placed.candidatePath, path.join(directory, 'placed.vmap'));
    await assert.rejects(() => call('map_commit_candidate', { mapId: 'base', planId: place.planId, expectedSourceSnapshotId: base,
      candidateSnapshotId: placed.candidateSnapshotId, editorClosed: true }), { code: 'CANDIDATE_ONLY' });
    const before = await inspect('placed', placed.candidateSnapshotId, placed.aliases.configured);
    assert.equal(readBool(before), false);
    assert.equal(before.instance.randomSeed, 42);
    const edit = await plan('placed', placed.candidateSnapshotId, [
      { operation: { type: 'edit_smartprop', objectId: placed.aliases.configured, parameters: { Enable_Glass: true }, seed: 43 } },
      { operation: { type: 'edit_smartprop', objectId: placed.aliases.defaults, parameters: { Enable_Glass: false } } },
    ]);
    const edited = await apply('placed', edit.planId);
    await copyFile(edited.candidatePath, path.join(directory, 'edited.vmap'));
    const after = await inspect('edited', edited.candidateSnapshotId, placed.aliases.configured);
    assert.equal(readBool(after), true);
    assert.equal(after.instance.randomSeed, 43);
    assert.equal(after.instance.parameters.fields.values[0].id, before.instance.parameters.fields.values[0].id);
    assert.equal(readBool(await inspect('edited', edited.candidateSnapshotId, placed.aliases.defaults)), false);
    console.log('Point parameter placement, edit, seed and rejection checks passed.');
  }
} finally {
  await client.close();
}
