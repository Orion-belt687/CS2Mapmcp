import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [source, vpk] = process.argv.slice(2);
assert(source && vpk, 'node tests/p9-smartprop-hammer-smoke.mjs <Hammer-saved VMAP> <pak01_dir.vpk>');
await mkdir('.local/p9', { recursive: true });
const directory = await mkdtemp(path.resolve('.local/p9/smartprop-hammer-'));
const projectId = 'mcp_lab';
const config = path.join(directory, 'projects.json');
const input = path.join(directory, 'base.vmap');
await copyFile(source, input);
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{ projectId, rootPath: directory,
  assetSources: [{ kind: 'vpk', directory: path.resolve(vpk) }], maps: [
    { mapId: 'base', path: 'base.vmap' }, { mapId: 'edited', path: 'edited.vmap' },
  ] }] }));
const client = new Client({ name: 'p9-smartprop-hammer', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath,
  args: [path.resolve('.local/dist/src/mcp-server/server.js')], env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe' }));
async function call(name, args) {
  const { structuredContent, content, isError } = await client.callTool({ name, arguments: { projectId, ...args } });
  assert(!isError, JSON.stringify(structuredContent ?? content));
  return structuredContent;
}
const inspect = (mapId, snapshotId, objectId) => call('map_inspect_smartprop', { mapId, snapshotId, objectId });

try {
  const { snapshotId } = await call('map_summary', { mapId: 'base' });
  const objects = await call('map_geometry_catalog', { mapId: 'base', spatial: { kind: 'smartprop' }, limit: 50 });
  const lamp = objects.objects.find(object => object.asset?.endsWith('/interior_lamp_kit_03.vsmart'));
  assert(lamp, 'Expected the saved lamp comparison');
  const saved = await inspect('base', snapshotId, lamp.objectId);
  const version = saved.instance.evaluationVersion.fields;
  assert.equal(version.m_ClassNames.value.length, 8);
  assert.deepEqual(version.m_ClassVersions.value.map(field => Number(field.value)), Array(8).fill(0));
  const spikeAsset = 'models/generic/bird_spikes_01/bird_spikes_01.vsmart';
  const props = await Promise.all(objects.objects.filter(object => object.asset === spikeAsset)
    .map(object => inspect('base', snapshotId, object.objectId)));
  const before = props.find(prop => prop.path?.points.length === 3);
  assert(before, 'Expected the saved three-node path');
  const points = before.path.points.map((point, i) => i === 2 ? [point[0], point[1] - 8, point[2]] : point);
  const plan = await call('map_plan_edit', { mapId: 'base', snapshotId, operation: { type: 'compose', steps: [
    { operation: { type: 'edit_smartprop', objectId: before.instance.objectId, path: { kind: 'polyline', points } } },
  ] } });
  const candidate = await call('map_apply_edit', { mapId: 'base', planId: plan.planId });
  await copyFile(candidate.candidatePath, path.join(directory, 'edited.vmap'));
  const after = await inspect('edited', candidate.candidateSnapshotId, before.instance.objectId);
  assert.deepEqual(after.path.points, points);
  for (const key of ['pathId', 'nodeIds', 'referenceId']) assert.deepEqual(after.path[key], before.path[key]);
  assert.deepEqual(after.instance.evaluationVersion, before.instance.evaluationVersion);
  const report = { snapshotId, lampId: lamp.objectId, path: after.path, planId: plan.planId,
    candidate: path.join(directory, 'edited.vmap'), candidateSnapshotId: candidate.candidateSnapshotId };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  await client.close();
}
