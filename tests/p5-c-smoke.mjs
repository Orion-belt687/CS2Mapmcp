import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { query } from '../.local/dist/src/mcp-server/adapter.js';
import { getOutput } from '../.local/dist/src/mcp-server/schemas.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const client = new Client({ name: 'p5-c-smoke', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath,
  args: [path.join(root, '.local/dist/src/mcp-server/server.js')], stderr: 'pipe' }));
async function call(name, args, error) {
  const r = await client.callTool({ name, arguments: { projectId: 'mcp_lab', mapId: 'mcp_lab', ...args } });
  if (error) { assert.equal(r.isError, true); assert.equal(r.structuredContent.code, error); }
  else assert.ok(!r.isError, JSON.stringify(r.structuredContent));
  return r.structuredContent;
}
try {
  const current = await call('map_find_entities', { className: 'point_script', targetName: 'lab_script' });
  const operation = { type: 'create_point_entity', className: 'point_script', targetName: 'p5c_test_script',
    coordinateSpace: 'local', origin: [512, 576, 32] };
  const request = { snapshotId: current.snapshotId, operation };
  await call('map_plan_edit', { ...request, operation: { ...operation, targetName: 'LAB_SCRIPT' } }, 'NAME_CONFLICT');
  const plan = await call('map_plan_edit', request);
  const result = await call('map_apply_edit', { planId: plan.planId });
  assert.deepEqual(result.ids, plan.ids);
  const entity = await query('get', result.candidatePath, { entityId: plan.ids.entity, snapshotId: result.candidateSnapshotId }, getOutput);
  assert.equal(entity.entity.className, operation.className);
  assert.equal(entity.entity.targetName, operation.targetName);
  assert.deepEqual(entity.entity.origin, operation.origin);
  assert.deepEqual(entity.entity.parentIds, [plan.worldId]);
  assert.equal(entity.properties.cs_script.value, '');
  assert.equal(entity.attributes.nodeID.value, String(plan.nodeId));
  assert.equal(entity.attributes.referenceID.value, plan.referenceId);
  for (const [field, id] of [['entity_properties', plan.ids.properties], ['relayPlugData', plan.ids.plugs], ['transformPin', plan.ids.pin]])
    assert.equal(entity.attributes[field].value, id);
  const diff = JSON.parse(await readFile(path.join(path.dirname(result.candidatePath), 'semantic-diff.json'), 'utf8'));
  const previous = diff.changes.filter(c => c.before !== null);
  assert.equal(previous.length, 1);
  assert.deepEqual(JSON.parse(previous[0].path), ['element', plan.worldId, 'attribute', 'children']);
  const oldChildren = JSON.parse(previous[0].before).value.map(e => e.value);
  const newChildren = JSON.parse(previous[0].after).value.map(e => e.value);
  assert.deepEqual(newChildren, [...oldChildren, plan.ids.entity]);
  assert.deepEqual(new Set(diff.changes.filter(c => c.before === null).map(c => JSON.parse(c.path)[1])), new Set(Object.values(plan.ids)));
  console.log(JSON.stringify({ planId: plan.planId, entityId: plan.ids.entity, nodeId: plan.nodeId, changes: result.changeCount,
    candidatePath: result.candidatePath, calls: 4 }));
} finally { await client.close(); }
