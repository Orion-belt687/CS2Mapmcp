import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [sdk, source] = process.argv.slice(2).map(arg => path.resolve(arg));
assert.ok(sdk && source, 'node tests/sound-tools-smoke.mjs <CS2 game 目录> <现有车库 VMAP>');
const hash = async file => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
const work = await mkdtemp(path.resolve('.local/p9/garage-sound-'));
const staging = path.join(work, 'compile-input');
const map = 'maps/mcp_garage_p9c_v2.vmap';
const entry = 'maps/scripts/p9c_garage_gate_v2.js';
const bank = 'soundevents/soundevents_addon.vsndevts';
const sourceHash = await hash(source);
await mkdir(path.join(staging, 'maps/scripts'), { recursive: true });
await mkdir(path.join(staging, 'soundevents'));
const stockScript = await readFile(path.join(path.dirname(source), 'scripts/p9c_garage_gate_v2.js'), 'utf8');
assert.ok(stockScript.includes('    pair.mover.FireInput({ input: close ? "Close" : "Open" });'));
await writeFile(path.join(staging, entry), stockScript.replace(
  '    pair.mover.FireInput({ input: close ? "Close" : "Open" });',
  '    find("garage_button_click", "point_soundevent")?.FireInput({ input: "StartSound" });\n' +
  '    pair.mover.FireInput({ input: close ? "Close" : "Open" });',
));
const config = path.join(work, 'projects.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{
  projectId: 'base', rootPath: path.dirname(source), maps: [{ mapId: 'garage', path: path.basename(source) }],
  assetSources: [{ kind: 'vpk', directory: path.join(sdk, 'csgo/pak01_dir.vpk') }], soundToolsGameRoot: sdk,
}, {
  projectId: 'output', rootPath: staging, maps: [{ mapId: 'garage', path: map }],
  textFiles: [{ fileId: 'soundevents', path: bank }],
}] }));

const client = new Client({ name: 'garage-sound-smoke', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe',
}));
const trace = [];
async function call(name, args = {}, projectId = 'base', expectedError) {
  const result = await client.callTool({ name, arguments: { projectId, ...args } });
  const data = result.structuredContent ?? result.content;
  trace.push({ name, args, projectId, data });
  if (expectedError) assert.equal(data.code, expectedError, JSON.stringify(data));
  else if (result.isError) throw new Error(JSON.stringify(data));
  return data;
}
const mapId = 'garage';
const worldBank = 'soundevents/game_sounds_world.vsndevts';
const trainBank = 'soundevents/ambience/game_sounds_train.vsndevts';
const create = (alias, className, targetName, origin, fields) => ({
  alias, operation: { type: 'create_entity', coordinateSpace: 'local', className, targetName, origin, ...fields },
});
const update = (entityId, className, fields) => ({
  operation: { type: 'update_entity', coordinateSpace: 'local', entityId, className, ...fields },
});
const customText = `<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:generic:version{7412167c-06e9-4698-aff2-e63eb59037e7} -->
{
    "garage.audio.confirm" =
    {
        base = "Buttons.snd8"
        volume = 0.6
        pitch = 0.95
    }
}
`;

try {
  const catalog = await call('map_entity_catalog', { className: 'func_movelinear' });
  assert.ok(catalog.classes[0].update.includes('startSound'));
  const search = await call('asset_search', { kind: 'soundevent_bank', query: 'game_sounds_train' });
  assert.ok(search.results.some(item => item.name === trainBank));
  for (const [file, event] of [[trainBank, 'train.Outside'], [trainBank, 'train.Warehouse'],
    [worldBank, 'boxcar_door_move'], [worldBank, 'boxcar_door_stop1'], [worldBank, 'Buttons.snd8']]) {
    const found = await call('sound_list_events', { bank: file, query: event, limit: 100 });
    assert.ok(found.names.includes(event), event);
  }
  const raw = await call('asset_search', { kind: 'sound', query: 'wind_sand_01' });
  assert.ok(raw.results.some(item => item.name.endsWith('/wind_sand_01.vsnd')));
  const sourceSummary = await call('map_summary', { mapId });
  assert.equal(sourceSummary.snapshotId, sourceHash);
  const movers = await call('map_find_entities', { mapId, targetName: 'p9c_garage_mover' });
  assert.equal(movers.total, 1);
  const mover = movers.entities[0].entityId;
  await call('map_plan_edit', { mapId, snapshotId: sourceHash,
    operation: create('bad', 'trigger_soundscape', 'garage_bad_audio', [0, 0, 192],
      { size: [32, 192, 128], soundscapeTarget: 'p9c_garage_mover' }).operation }, 'base', 'SOUND_REFERENCE_INVALID');
  const spatialPlan = await call('map_plan_edit', { mapId, snapshotId: sourceHash, operation: {
    type: 'compose', steps: [
      create('sphere', 'snd_event_sphere', 'garage_audio_sphere', [0, 0, 192],
        { soundName: 'boxcar_door_move', radius: 24, sourceEntityName: 'p9c_garage_mover' }),
      create('box', 'snd_event_orientedbox', 'garage_audio_box', [0, 0, 192],
        { soundName: 'boxcar_door_move', boxMins: [-8, -16, -8], boxMaxs: [8, 16, 8] }),
      create('area', 'env_soundscape_triggerable', 'garage_audio_area', [0, 0, 192],
        { soundEvent: 'train.Warehouse', radius: -1 }),
      create('trigger', 'trigger_soundscape', 'garage_audio_trigger', [0, 0, 192],
        { size: [32, 192, 128], soundscapeTarget: 'garage_audio_area' }),
    ],
  } });
  const spatial = await call('map_apply_edit', { mapId, planId: spatialPlan.planId });
  assert.equal(Object.keys(spatial.aliases).length, 4);
  const plan = await call('map_plan_edit', { mapId, snapshotId: sourceHash, operation: {
    type: 'compose', steps: [
      create('outdoor', 'env_soundscape', 'garage_outdoor_audio', [-600, 0, 96], { soundEvent: 'train.Outside', radius: 740 }),
      create('indoor', 'env_soundscape', 'garage_indoor_audio', [264, 0, 216], { soundEvent: 'train.Warehouse', radius: 360 }),
      create('click', 'point_soundevent', 'garage_button_click', [443, 201, 247], { soundName: 'Buttons.snd8', stopOnNew: true }),
      update(mover, 'func_movelinear', { startSound: 'boxcar_door_move', stopSound: 'boxcar_door_stop1' }),
      update('@click', 'point_soundevent', { soundName: 'garage.audio.confirm' }),
    ],
  } });
  const mapResult = await call('map_apply_edit', { mapId, planId: plan.planId });
  await copyFile(mapResult.candidatePath, path.join(staging, map));
  const snapshotId = mapResult.candidateSnapshotId;
  for (const [entityId, expected] of [
    [mapResult.aliases.outdoor, { enablesoundevent: '1', soundevent: 'train.Outside' }],
    [mapResult.aliases.indoor, { enablesoundevent: '1', soundevent: 'train.Warehouse' }],
    [mapResult.aliases.click, { soundName: 'garage.audio.confirm', startOnSpawn: '0' }],
    [mover, { startsound: 'boxcar_door_move', stopsound: 'boxcar_door_stop1' }],
  ]) {
    const result = await call('map_get_entity', { mapId, snapshotId, entityId }, 'output');
    for (const [key, value] of Object.entries(expected)) assert.equal(result.properties[key].value, value);
  }
  const text = await call('text_create_candidate', { fileId: 'soundevents', snapshotId: 'absent', content: customText }, 'output');
  await copyFile(text.candidatePath, path.join(staging, bank));
  assert.equal(await hash(source), sourceHash);
  console.log(JSON.stringify({ work, mapPlan: plan.planId, mapHash: snapshotId, customBank: text.planId }));
} finally {
  await client.close();
  await writeFile(path.join(work, 'tool-trace.jsonl'), trace.map(item => JSON.stringify(item)).join('\n'));
}
