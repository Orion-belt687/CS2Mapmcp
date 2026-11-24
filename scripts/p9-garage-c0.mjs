import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [sourceFile, gameRoot] = process.argv.slice(2);
assert.ok(sourceFile && gameRoot, 'node scripts/p9-garage-c0.mjs <车库候选 VMAP> <CS2 game 目录>');
const source = path.resolve(sourceFile);
const hash = async file => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
const snapshotId = await hash(source);
const directory = await mkdtemp(path.resolve('.local/p9/garage-c0-'));
const candidate = 'maps/mcp_garage_p9c_v2.vmap';
const entry = 'maps/scripts/p9c_garage_gate_v2.js';
const asset = 'maps/scripts/p9c_garage_gate_v2.vjs';
const profileId = 'garage_gate';
const scriptEntityName = 'p9c_garage_script';
const projectId = 'p9c';
const gateModel = 'models/props/de_train/hr_t/garage_door_a/garage_door_a.vmdl';
const moverName = 'p9c_garage_mover';
const gateOpen = [0, 0, 358.125];
const vpkSource = { kind: 'vpk', directory: path.resolve(gameRoot, 'csgo/pak01_dir.vpk') };
const apiDirectory = path.resolve(gameRoot, '../content/csgo_addons/cs_script_demo/maps/scripts');
await mkdir(path.join(directory, 'maps/scripts'), { recursive: true });
await copyFile(source, path.join(directory, 'baseline.vmap'), constants.COPYFILE_EXCL);
await copyFile('tests/fixtures/p9c/p9c_garage_gate.js', path.join(directory, entry), constants.COPYFILE_EXCL);
await writeFile(path.join(directory, 'maps/scripts/tsconfig.json'), JSON.stringify({
  compilerOptions: { module: 'esnext', moduleResolution: 'bundler', allowJs: true, checkJs: true, noEmit: true, strict: true },
  files: [path.basename(entry)],
}), { flag: 'wx' });
const config = path.join(directory, 'projects.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{
  projectId, rootPath: directory,
  maps: [{ mapId: 'base', path: 'baseline.vmap' }, { mapId: 'result', path: candidate }],
  modelAssets: [{ model: gateModel, classes: ['prop_dynamic'], source: vpkSource }],
  scripts: { apiDirectory, files: [], projects: [{ scriptProjectId: profileId, sourceRoot: 'maps/scripts',
    entry, tsconfigPath: 'maps/scripts/tsconfig.json' }] },
  analysisProfiles: [{ profileId, mapId: 'base', scriptProjectId: profileId, scriptEntityName, scriptAsset: asset, resources: [] }],
}] }), { flag: 'wx' });

const client = new Client({ name: 'p9-garage-c0', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe',
}));
const trace = [];
const call = async (name, args = {}) => {
  const { structuredContent: result, isError, content } = await client.callTool({
    name, arguments: { projectId, ...args },
  });
  trace.push({ name, args, result: result ?? content, isError: !!isError });
  if (isError) throw Object.assign(new Error(result?.message ?? JSON.stringify(content)), result);
  return result;
};
const point = (alias, className, targetName, origin, extra) => ({
  alias, operation: { type: 'create_entity', className, targetName, coordinateSpace: 'local', origin, ...extra },
});
const button = (alias, y) => point(alias, 'func_button', 'p9c_' + alias, [449, y, 240],
  { size: [8, 20, 16], movedir: [0, 0, 0], speed: 30, lip: 5, wait: 0.7 });
const label = (alias, origin, message, size = 10) => point(alias, 'point_worldtext', 'p9c_' + alias, origin,
  { angles: [0, 180, 0], message, fontSize: size });
const connect = (sourceName, parameter) => ({
  operation: { type: 'add_connection', sourceEntityId: '@' + sourceName, targetEntityId: '@script', parameter },
});
const frame = (alias, origin, size) => ({
  alias, operation: { type: 'create_world_box', coordinateSpace: 'local', origin, size,
    material: 'materials/dev/reflectivity_30.vmat' },
});

try {
  const summary = await call('map_summary', { mapId: 'base' });
  assert.equal(summary.snapshotId, snapshotId);
  const checked = await call('script_check_project', { scriptProjectId: profileId });
  assert.equal(checked.verdict, 'passed', JSON.stringify(checked.diagnostics));
  const steps = [
    point('mover', 'func_movelinear', moverName, gateOpen,
      { size: [8, 8, 8], movedir: [-90, 0, 0], speed: 110, moveDistance: 154, startPosition: 1, nonSolid: true }),
    point('blocker', 'func_brush', 'p9c_garage_blocker', [0, 0, 204],
      { size: [8, 192, 152], startDisabled: true, material: 'materials/tools/toolsblockbullets_cs.vmat' }),
    point('gate', 'prop_dynamic', 'p9c_garage_gate', gateOpen, { model: gateModel }),
    { operation: { type: 'update_entity', className: 'prop_dynamic', coordinateSpace: 'local',
      entityId: '@gate', parentMoverId: '@mover', solid: 0 } },
    frame('frame_left', [0, -112, 204], [16, 33, 152]),
    frame('frame_right', [0, 112, 204], [16, 33, 152]),
    frame('frame_header', [0, 0, 300], [16, 257, 40]),
    point('finish', 'trigger_multiple', 'p9c_garage_finish', [-80, 0, 126], { size: [32, 192, 112] }),
    button('close_gate', 188),
    button('open_gate', 214),
    label('close_label', [443, 188, 254], 'CLOSE  [E]'),
    label('open_label', [443, 214, 254], 'OPEN  [E]'),
    label('finish_label', [-100, -102, 185], 'P9-C FINISH', 16),
    { alias: 'script', operation: { type: 'create_point_entity', className: 'point_script',
      coordinateSpace: 'local', targetName: scriptEntityName, origin: [435, 172, 256] } },
    { operation: { type: 'set_script_asset', entityId: '@script', oldAsset: '', newAsset: asset } },
    connect('close_gate', 'CloseGarageGate'),
    connect('open_gate', 'OpenGarageGate'),
  ];
  const plan = await call('map_plan_edit', { mapId: 'base', snapshotId, profileId,
    operation: { type: 'compose', steps } });
  const result = await call('map_apply_edit', { mapId: 'base', planId: plan.planId });
  const output = path.join(directory, candidate);
  await copyFile(result.candidatePath, output, constants.COPYFILE_EXCL);
  const final = result.candidateSnapshotId;
  for (const [alias, parameter] of [['close_gate', 'CloseGarageGate'], ['open_gate', 'OpenGarageGate']]) {
    const data = await call('map_get_connections', { mapId: 'result', snapshotId: final, entityId: result.aliases[alias] });
    assert.equal(data.items.length, 1);
    assert.equal(data.items[0].output, 'OnPressed');
    assert.equal(data.items[0].input, 'RunScriptInput');
    assert.equal(data.items[0].target, scriptEntityName);
    assert.equal(data.items[0].parameter, parameter);
    assert.deepEqual(data.items[0].targetEntityIds, [result.aliases.script]);
  }
  const gate = await call('map_get_entity', { mapId: 'result', snapshotId: final, entityId: result.aliases.gate, spatial: {} });
  assert.equal(gate.entity.className, 'prop_dynamic');
  assert.equal(gate.properties.model.value, gateModel);
  assert.equal(gate.properties.solid.value, '0');
  assert.equal(gate.properties.parentname.value, moverName);
  assert.equal(gate.properties.useLocalOffset.value, '0');
  const mover = await call('map_get_entity', { mapId: 'result', snapshotId: final, entityId: result.aliases.mover, spatial: {} });
  assert.equal(mover.entity.className, 'func_movelinear');
  for (const [name, value] of Object.entries({
    movedir: '-90 0 0', movedistance: '154', speed: '110', startposition: '1', authoredposition: '0', spawnflags: '8',
  })) assert.equal(mover.properties[name].value, value);
  assert.equal(plan.resources.models['prop_dynamic/' + gateModel],
    '9ECA5358A7278CBD0D2232E23269F1A78D40FEFD22F59E757E500769F56702BB');
  assert.equal(await hash(output), final);
  assert.equal(await hash(source), snapshotId);
  const report = { source, sourceSnapshotId: snapshotId, output, candidateSnapshotId: final, planId: plan.planId,
    script: path.join(directory, entry), scriptHash: await hash(path.join(directory, entry)), aliases: result.aliases,
    scriptCheck: checked.verdict, runtime: 'pending' };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(event => JSON.stringify(event)).join('\n') + '\n', { flag: 'wx' });
}
