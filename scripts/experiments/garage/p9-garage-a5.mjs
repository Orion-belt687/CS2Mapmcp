import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const [a4Report, baseVpk] = process.argv.slice(2);
assert.ok(a4Report && baseVpk, '依次传入 A4 report.json 与 CS2 pak01_dir.vpk');
const load = async file => JSON.parse(await readFile(file, 'utf8'));
const baseline = (await load(a4Report)).reports.find(entry => entry.variant === 'hill');
const directory = await mkdtemp(path.resolve('.local/p9/garage-a5-'));
const source = path.join(directory, 'baseline.vmap');
const placed = path.join(directory, 'mcp_garage_a5_short.vmap');
const resized = path.join(directory, 'mcp_garage_a5.vmap');
await copyFile(baseline.map, source, constants.COPYFILE_EXCL);
const snapshotOf = async file => (await query('summary', file, {}, z.any())).snapshotId;
assert.equal(await snapshotOf(source), baseline.snapshotId);
const projectId = 'p9_garage_a5';
const configPath = path.join(directory, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{
  projectId, rootPath: directory, sourceWritesEnabled: true,
  maps: [
    { mapId: 'garage', path: path.basename(source) },
    { mapId: 'short', path: path.basename(placed) },
    { mapId: 'long', path: path.basename(resized) },
  ],
  assetSources: [{ kind: 'vpk', directory: path.resolve(baseVpk) }],
}] }), { flag: 'wx' });
const client = new Client({ name: 'p9-garage-a5', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe',
}));
const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: { projectId, ...args } });
  if (result.isError) throw Object.assign(
    new Error(result.structuredContent?.message ?? JSON.stringify(result.content)), result.structuredContent);
  return result.structuredContent;
};
const plan = (mapId, snapshotId, operation) => call('map_plan_edit', {
  mapId, snapshotId, operation: { type: 'compose', steps: [{ operation }] },
});
const apply = (mapId, planId) => call('map_apply_edit', { mapId, planId });
const inspect = (mapId, snapshotId, objectId) => call('map_inspect_smartprop', { mapId, snapshotId, objectId });
const fails = code => error => error.code === code;
const asset = 'models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart';
const start = [32, -280, 452];
const end = [352, -280, 452];
const placement = { type: 'place_linear_smartprop', asset, start, end, coordinateSpace: 'local' };
let preview, short, shortState, long, longState;
try {
  const found = await call('asset_search', { kind: 'smartprop', query: 'gutter_kit_gutters_01' });
  assert.deepEqual(found.results.map(entry => entry.name), [asset]);
  assert.equal(found.results[0].source.kind, 'vpk');
  await assert.rejects(() => plan('garage', baseline.snapshotId, { ...placement, end: [48, -280, 452] }),
    fails('SMARTPROP_LENGTH_INVALID'));
  await assert.rejects(() => plan('garage', baseline.snapshotId, { ...placement, end: [352, -280, 493] }),
    fails('INVALID_ARGUMENT'));
  preview = await plan('garage', baseline.snapshotId, placement);
  const objectId = preview.steps[0].objectId;
  assert.deepEqual(preview.steps[0].detail.smartProp.end, end);
  short = await apply('garage', preview.planId);
  await copyFile(short.candidatePath, placed, constants.COPYFILE_EXCL);
  shortState = await inspect('short', short.candidateSnapshotId, objectId);
  assert.deepEqual(shortState.prop.start, start);
  assert.deepEqual(shortState.prop.end, end);
  assert.equal(shortState.prop.length, 320);
  assert.equal(shortState.prop.locatorDeltaMaxY, 192);
  assert.equal(shortState.evaluationLocked, false);
  await assert.rejects(() => inspect('short', baseline.snapshotId, objectId), fails('MAP_CHANGED'));

  const resize = { type: 'resize_linear_smartprop', objectId, length: 576 };
  await assert.rejects(() => plan('short', short.candidateSnapshotId, { ...resize, length: 320 }), fails('NO_CHANGE'));
  const edit = await plan('short', short.candidateSnapshotId, resize);
  assert.deepEqual(edit.resources.smartProps, preview.resources.smartProps);
  assert.equal(edit.steps[0].detail.previousLength, 320);
  long = await apply('short', edit.planId);
  await assert.rejects(() => call('map_commit_candidate', { mapId: 'short', planId: edit.planId,
    expectedSourceSnapshotId: short.candidateSnapshotId, candidateSnapshotId: long.candidateSnapshotId,
    editorClosed: true }), fails('CANDIDATE_ONLY'));
  await copyFile(long.candidatePath, resized, constants.COPYFILE_EXCL);
  longState = await inspect('long', long.candidateSnapshotId, objectId);
  assert.deepEqual(longState.prop.start, start);
  assert.deepEqual(longState.prop.end, [608, -280, 452]);
  assert.equal(longState.prop.length, 576);
  assert.equal(longState.prop.locatorDeltaMaxY, 448);
  assert.equal(longState.parentId, shortState.parentId);
  assert.equal(longState.locatorId, shortState.locatorId);
  assert.equal(longState.locatorReferenceId, shortState.locatorReferenceId);
  assert.equal(longState.evaluationLocked, false);
  const changed = await load(path.join(path.dirname(long.candidatePath), 'semantic-diff.json'));
  assert.deepEqual(changed.changes.map(change => JSON.parse(change.path)),
    [['element', longState.locatorId, 'attribute', 'm_vDeltaMax']]);
} finally {
  await client.close();
}
assert.equal(await snapshotOf(source), baseline.snapshotId);
assert.equal(await snapshotOf(baseline.map), baseline.snapshotId);
assert.equal(await snapshotOf(placed), short.candidateSnapshotId);
assert.equal(await snapshotOf(resized), long.candidateSnapshotId);
const report = { source: baseline.map, sourceSnapshotId: baseline.snapshotId, asset, resources: preview.resources.smartProps,
  variants: [
    { map: placed, snapshotId: short.candidateSnapshotId, planId: short.planId, ...shortState },
    { map: resized, snapshotId: long.candidateSnapshotId, planId: long.planId, ...longState },
  ], hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' };
await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ directory, maps: report.variants.map(({ map, snapshotId, prop }) => ({ map, snapshotId, prop })) }));
