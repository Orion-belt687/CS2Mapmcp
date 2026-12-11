import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, writeFile, appendFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { renderOverview } from '../.local/dist/src/mcp-server/overview-svg.js';
import { overviewInput } from '../.local/dist/src/mcp-server/map-overview.js';

const root = await mkdtemp(path.resolve('.local/overview-smoke-'));
const source = path.join(root, 'source.vmap');
await copyFile('tests/fixtures/editable.vmap', source);
const before = await readFile(source), hash = b => createHash('sha256').update(b).digest('hex').toUpperCase();
const config = path.join(root, 'projects.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{ projectId: 'overview', rootPath: root,
  maps: [{ mapId: 'sample', path: 'source.vmap' }], sourceWritesEnabled: false }] }));
const client = new Client({ name: 'overview-smoke', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ['.local/dist/src/mcp-server/server.js'],
  env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe' }));
let calls = 0;
async function call(name, args = {}, error) {
  calls++;
  const response = await client.callTool({ name, arguments: { projectId: 'overview', mapId: 'sample', ...args } });
  assert.equal(Boolean(response.isError), Boolean(error), JSON.stringify(response.structuredContent ?? response));
  if (error) assert.equal(response.structuredContent.code, error);
  return response.structuredContent;
}
try {
  const { snapshotId } = await call('map_summary');
  const a = await call('map_overview', { snapshotId });
  assert.equal(a.snapshotId, hash(before));
  const json = JSON.parse(await readFile(a.artifacts.json.path, 'utf8'));
  const svg = await readFile(a.artifacts.svg.path, 'utf8');
  assert.equal(hash(svg), a.artifacts.svg.sha256);
  assert.ok(svg.includes('STRUCTURE ONLY') && !svg.includes('<script'));
  const entity = json.objects.find(o => o.className === 'info_player_counterterrorist');
  const spatial = await call('map_find_entities', { className: 'info_player_counterterrorist', spatial: {} });
  assert.deepEqual(entity.worldOrigin, spatial.objects[0].world.origin);
  await call('map_overview', { snapshotId: 'F'.repeat(64) }, 'MAP_CHANGED');
  await call('map_overview', { snapshotId, zRange: { min: 100, max: 10 } }, 'INVALID_ARGUMENT');
  const empty = await call('map_overview', { snapshotId, zRange: { min: 10000, max: 11000 } });
  assert.equal(empty.objectCount, 0);
  const plan = await call('map_plan_edit', { snapshotId, operation: { type: 'compose', steps: [
    { alias: 'wall', operation: { type: 'create_world_box', coordinateSpace: 'local', origin: [300,0,64], size: [32,128,128], material: 'materials/dev/reflectivity_30.vmat' } },
    { alias: 'upper', operation: { type: 'create_world_box', coordinateSpace: 'local', origin: [300,0,320], size: [128,128,32], material: 'materials/dev/reflectivity_30.vmat' } },
    { alias: 't', operation: { type: 'create_entity', className: 'info_player_terrorist', coordinateSpace: 'local', origin: [300,0,272] } },
  ] } });
  await call('map_overview', { candidatePlanId: plan.planId, snapshotId }, 'CANDIDATE_NOT_READY');
  const candidate = await call('map_apply_edit', { planId: plan.planId });
  const select = { candidatePlanId: plan.planId, snapshotId: candidate.candidateSnapshotId };
  const low = await call('map_overview', { ...select, area: { min: [200,-100], max: [400,100] }, zRange: { min: 16, max: 64 } });
  const lowJson = JSON.parse(await readFile(low.artifacts.json.path, 'utf8'));
  assert.equal(low.candidatePlanId, plan.planId);
  assert.ok(lowJson.objects.some(o => o.objectId === plan.aliases.wall));
  assert.ok(!lowJson.objects.some(o => o.objectId === plan.aliases.upper || o.objectId === plan.aliases.t));
  for (const object of lowJson.objects) for (const face of object.faces) for (const point of face.points) assert.ok(point[2] >= 16 && point[2] <= 64);
  const high = await call('map_overview', { ...select, zRange: { min: 256, max: 350 } });
  const highJson = JSON.parse(await readFile(high.artifacts.json.path, 'utf8'));
  assert.ok(highJson.objects.some(o => o.objectId === plan.aliases.upper));
  assert.ok(!highJson.objects.some(o => o.objectId === plan.aliases.wall));
  assert.equal((await call('map_overview', { ...select, maxObjects: 1 })).truncated, true);
  await call('map_overview', { ...select, snapshotId }, 'MAP_CHANGED');
  const bytes = await readFile(candidate.candidatePath);
  await appendFile(candidate.candidatePath, Buffer.from([0]));
  await call('map_overview', select, 'CANDIDATE_CHANGED');
  await writeFile(candidate.candidatePath, bytes);
  assert.deepEqual(await readFile(source), before);
  const evil = structuredClone(json); evil.objects[0].targetName = '<script>alert("x")</script>&';
  const escaped = renderOverview(evil, overviewInput.parse({ projectId: '<P>', mapId: '<script>', snapshotId }));
  assert.ok(!escaped.svg.includes('<script>') && escaped.svg.includes('&lt;script&gt;'));
  const large = renderOverview(json, overviewInput.parse({ projectId: 'overview', mapId: 'sample', snapshotId,
    area: { min: [-500,-500], max: [4000,3000] } }));
  assert.ok(large.gridSize >= 512, 'Wide views must retain readable tick spacing.');
  console.log(JSON.stringify({ status: 'passed', calls, root, sourceUnchanged: true, candidate: plan.planId,
    checks: ['snapshot', 'candidate identity/tamper', 'spatial agreement', 'floor and region filtering', 'clipping', 'limits', 'XML escaping'] }));
} finally { await client.close(); }
