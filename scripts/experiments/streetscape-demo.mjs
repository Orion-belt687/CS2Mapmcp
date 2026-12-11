import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { generateScene } from './streetscape/generate.mjs';
import { joinExistingPlatformStairs, replaceStockMeshes } from './streetscape/replay.mjs';

const [gameDirectory, ...options] = process.argv.slice(2);
assert.ok(gameDirectory, 'node scripts/experiments/streetscape-demo.mjs <CS2 game 目录> [--replace-stock | --join-platform-stairs | --pool-only] [--no-jet]');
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

try {
  const supported = await call('map_edit_catalog');
  for (const op of ['create_water_surface', 'place_fountain_jet', 'fit_window_trim', 'place_linear_smartprop',
    'place_drainpipe_run', 'place_climbable_ladder', 'place_railing_run', 'import_selection'])
    assert.ok(supported.operations.includes(op), op);
  const context = { call, plan, apply, base, baseSnapshot, directory, outputName, sceneName, hash };
  if (replaceStock) await replaceStockMeshes(context);
  else if (joinPlatformStairs) await joinExistingPlatformStairs(context);
  else await generateScene({ ...context, full, includeJet: !options.includes('--no-jet'),
    garage, garageVersion, bank, scriptAsset, reviewedGateScript });
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(item => JSON.stringify(item)).join('\n') + '\n', { flag: 'wx' });
}
