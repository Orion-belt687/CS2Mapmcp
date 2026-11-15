import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { patchVector } from '../.local/dist/src/mcp-server/schemas.js';
import { createEntity } from '../.local/dist/src/mcp-server/point-entities.js';
import { wiringOperation } from '../.local/dist/src/mcp-server/wiring-edits.js';

const client = new Client({ name: 'tool-schema-smoke', version: '1' });
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ['.local/dist/src/mcp-server/server.js'], stderr: 'pipe'
  }));
  const { tools } = await client.listTools();
  const source = await readFile('src/mcp-server/server.ts', 'utf8');
  const expected = [...source.matchAll(/register\('([^']+)'/g)].map(match => match[1]).sort();
  assert.deepEqual(tools.map(tool => tool.name).sort(), expected);
  assert.ok(expected.includes('map_plan_patch') && expected.includes('map_plan_edit'));
  function checkSchema(value, path) {
    if (!value || typeof value !== 'object') return;
    assert.equal(Array.isArray(value.items), false, path + ' has tuple-valued items');
    for (const [key, child] of Object.entries(value)) checkSchema(child, path + '.' + key);
  }
  for (const tool of tools) checkSchema(tool.inputSchema, tool.name);
  console.log('tools/list exposes all ' + tools.length + ' tools with object-valued array items.');
} finally {
  await client.close();
}

assert.deepEqual(patchVector.parse([1, 2, 3]), [1, 2, 3]);
for (const value of [[1, 2], [1, 2, 3, 4], [1, '2', 3], [1e100, 2, 3]]) {
  assert.equal(patchVector.safeParse(value).success, false);
}
const light = { type: 'create_entity', className: 'light_omni2', coordinateSpace: 'local',
  origin: [0, 0, 0], color: [0, 128, 255] };
assert.equal(createEntity.safeParse(light).success, true);
for (const color of [[0, 1], [0, 1, 2, 3], [-1, 0, 0], [0, 0, 256], [0, 0, 0.5]]) {
  assert.equal(createEntity.safeParse({ ...light, color }).success, false);
}
const compose = { type: 'compose', steps: [
  { type: 'create_point_entity', alias: 'script', targetName: 'lab_script', origin: [0, 0, 0] },
  { type: 'set_script_asset', entityAlias: 'script', newAsset: 'maps/scripts/lab_io.vjs' },
  { type: 'add_connection', sourceEntityId: '11111111-1111-4111-8111-111111111111',
    parameter: 'LabA', targetAlias: 'script' }
] };
assert.equal(wiringOperation.safeParse(compose).success, true);
for (const steps of [compose.steps.slice(0, 2), [...compose.steps, compose.steps[2]],
  [compose.steps[1], compose.steps[0], compose.steps[2]],
  [compose.steps[0], compose.steps[0], compose.steps[2]]]) {
  assert.equal(wiringOperation.safeParse({ ...compose, steps }).success, false);
}
console.log('Vector, RGB and ordered compose validation preserved.');
