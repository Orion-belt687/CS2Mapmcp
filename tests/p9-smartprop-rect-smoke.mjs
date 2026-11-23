import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [source, vpk] = process.argv.slice(2).map(file => path.resolve(file));
assert.ok(source && vpk, 'node tests/p9-smartprop-rect-smoke.mjs <streetscape VMAP> <pak01_dir.vpk>');
const directory = await mkdtemp(path.resolve('.local/p9/streetscape-rect-'));
const mapName = 'mcp_streetscape_stock.vmap';
const maps = {
  mcp_streetscape_stock: 'input/maps/' + mapName,
  roof_review: 'review/maps/' + mapName,
  roof_comparison: 'comparison/maps/' + mapName,
};
const map = id => path.join(directory, maps[id]);
const sum = async file => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
async function copy(from, to) {
  await mkdir(path.dirname(to), { recursive: true });
  await copyFile(from, to, constants.COPYFILE_EXCL);
}
const mapId = 'mcp_streetscape_stock';
const snapshotId = await sum(source);
await copy(source, map(mapId));
const projectId = 'mcp_lab';
const config = path.join(directory, 'projects.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{
  projectId, rootPath: directory, assetSources: [{ kind: 'vpk', directory: vpk }],
  maps: Object.entries(maps).map(([mapId, file]) => ({ mapId, path: file })),
}] }), { flag: 'wx' });
const client = new Client({ name: 'p9-smartprop-rect', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe',
}));
const trace = [];
const asset = 'models/generic/roof_shingles_01/roof_shingles_generic_01.vsmart';
const meshId = '3c17d761-8809-215b-4eb8-92bde4dc077b';
async function call(name, args) {
  const { isError, structuredContent, content } = await client.callTool({ name, arguments: args });
  trace.push({ name, args, result: structuredContent ?? content, isError: !!isError });
  if (isError) throw Object.assign(new Error(structuredContent?.message ?? JSON.stringify(content)), structuredContent);
  return structuredContent;
}
const plan = fit => call('map_plan_edit', { projectId, mapId, snapshotId, operation: { type: 'compose', steps: [{
  alias: 'roof_tiles', operation: { type: 'place_smartprop', asset, coordinateSpace: 'local', fit },
}] } });

try {
  const summary = await call('map_summary', { projectId, mapId });
  assert.equal(summary.snapshotId, snapshotId);
  const catalog = await call('map_edit_catalog', { operationType: 'place_smartprop' });
  assert.deepEqual(catalog.assets.find(entry => entry.asset === asset), { asset, fits: ['rect'], level: null });
  const profile = await call('smartprop_describe', { projectId, asset });
  const roof = await call('map_inspect_mesh', { projectId, mapId, snapshotId, meshId });
  const top = roof.faces.find(face => face.normal[2] > 0.99);
  assert.ok(top);
  const surface = { meshId, topologyHash: roof.topologyHash, faceId: top.faceId };
  const fit = { kind: 'rect', surface, center: [2084, 172, 256], width: 256, height: 128 };
  await assert.rejects(() => plan({ ...fit, surface: { ...surface, topologyHash: '0'.repeat(64) } }),
    { code: 'MESH_TOPOLOGY_CHANGED' });
  await assert.rejects(() => plan({ ...fit, center: [2084, 172, 258] }), { code: 'PLACEMENT_OFF_PLANE' });
  await assert.rejects(() => plan({ ...fit, center: [2084, 72, 256] }), { code: 'PLACEMENT_OUTSIDE_FACE' });
  await assert.rejects(() => plan({ ...fit, width: 512 }), { code: 'SMARTPROP_RECT_SIZE_INVALID' });

  const variants = [];
  for (const [id, width, height, minWidth, minHeight] of [
    ['roof_review', 256, 128, 'C3000000', '00000000'],
    ['roof_comparison', 192, 160, 'C2800000', 'C2000000'],
  ]) {
    const preview = await plan({ ...fit, width, height });
    assert.equal(preview.resources.smartProps[asset], profile.sha256);
    const geometry = preview.steps[0].detail.rectSmartProp;
    assert.deepEqual(geometry.origin, [2084 - width / 2, 172 - height / 2, 256.5]);
    assert.deepEqual(geometry.widthDirection, [1, 0, 0]);
    assert.deepEqual(geometry.heightDirection, [0, 1, 0]);
    const applied = await call('map_apply_edit', { projectId, mapId, planId: preview.planId });
    const candidate = map(id);
    await copy(applied.candidatePath, candidate);
    const inspected = await call('map_inspect_smartprop', { projectId, mapId: id,
      snapshotId: applied.candidateSnapshotId, objectId: applied.aliases.roof_tiles });
    assert.equal(inspected.instance.asset, asset);
    assert.deepEqual(inspected.instance.origin, geometry.origin);
    assert.ok(Math.abs(inspected.instance.angles[1] + 90) < 0.001);
    const [configuration] = inspected.instance.configuration;
    const raw = configuration.fields.value.fields;
    assert.deepEqual(raw.elementPath.value.map(entry => entry.value), ['60', '59']);
    const locators = raw.m_LocatorConfig.map(entry => entry.fields.value.fields);
    assert.deepEqual(locators.map(locator => locator.m_LocatorName.value), ['Length', 'Height']);
    assert.equal(locators[0].m_vDeltaMin.value[0].value, minWidth);
    assert.equal(locators[1].m_vDeltaMin.value[1].value, minHeight);
    assert.notEqual(locators[0].m_nReferenceID.value, locators[1].m_nReferenceID.value);
    const diff = JSON.parse(await readFile(path.join(path.dirname(applied.candidatePath), 'semantic-diff.json'), 'utf8'));
    const modified = diff.changes.filter(change => change.before !== null);
    assert.equal(modified.length, 1);
    assert.deepEqual(JSON.parse(modified[0].path), ['element', inspected.parentId, 'attribute', 'children']);
    assert.equal(await sum(candidate), applied.candidateSnapshotId);
    variants.push({ candidate, snapshotId: applied.candidateSnapshotId, planId: preview.planId,
      geometry, objectId: applied.aliases.roof_tiles });
  }
  assert.equal(await sum(source), snapshotId);
  assert.equal(await sum(map(mapId)), snapshotId);
  const report = { source, snapshotId, asset, surface, variants };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(entry => JSON.stringify(entry)).join('\n') + '\n');
}
