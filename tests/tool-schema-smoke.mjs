import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { patchVector } from '../.local/dist/src/mcp-server/schemas.js';
import { createEntity } from '../.local/dist/src/mcp-server/point-entities.js';
import { wiringOperation } from '../.local/dist/src/mcp-server/wiring-edits.js';
import materialProfiles from '../src/MapAdapter/SurfaceMaterialProfiles.json' with { type: 'json' };

const compose = { type: 'compose', steps: [
  { type: 'create_point_entity', alias: 'script', targetName: 'lab_script', origin: [0, 0, 0] },
  { type: 'set_script_asset', entityAlias: 'script', newAsset: 'maps/scripts/lab_io.vjs' },
  { type: 'add_connection', sourceEntityId: '11111111-1111-4111-8111-111111111111',
    parameter: 'LabA', targetAlias: 'script' }
] };

const client = new Client({ name: 'tool-schema-smoke', version: '1' });
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ['.local/dist/src/mcp-server/server.js'], env: process.env, stderr: 'pipe'
  }));
  const { tools } = await client.listTools();
  const directory = 'src/mcp-server/tools';
  const files = (await readdir(directory)).filter(file => file.endsWith('-tools.ts'));
  const sources = await Promise.all(files.map(file => readFile(`${directory}/${file}`, 'utf8')));
  const expected = sources.flatMap(source => [...source.matchAll(/register\('([^']+)'/g)].map(match => match[1])).sort();
  assert.deepEqual(tools.map(tool => tool.name).sort(), expected);
  assert.ok(expected.includes('map_plan_patch') && expected.includes('map_plan_edit'));
  function checkSchema(value, path) {
    if (!value || typeof value !== 'object') return;
    assert.equal(Array.isArray(value.items), false, path + ' has tuple-valued items');
    for (const [key, child] of Object.entries(value)) checkSchema(child, path + '.' + key);
  }
  async function catalog(args) {
    const result = await client.callTool({ name: 'map_edit_catalog', arguments: args });
    assert.equal(Boolean(result.isError), false, JSON.stringify(result.content));
    return result.structuredContent;
  }
  const { variants } = await catalog({ operationType: 'compose' });
  const batch = variants.find(variant => variant.wrapper);
  const fixed = variants.find(variant => variant.parameters);
  assert.equal(fixed.parameters.properties.steps.minItems, 3);
  assert.equal(fixed.parameters.properties.steps.maxItems, 3);
  assert.deepEqual(batch.stepLimits, { min: 1, max: 32 });
  assert.equal(batch.alias.at, 'operation.steps[].alias');
  assert.equal(batch.alias.reference, '@<alias>');
  assert.ok(new RegExp(batch.alias.parameters.pattern).test('point_1'));
  const children = new Map(batch.childOperations.map(child => [child.operationType, child]));
  assert.equal(children.size, batch.childOperations.length);
  assert.deepEqual(children.get('create_world_box').at, ['operation', 'operation.steps[].operation']);
  assert.equal(children.get('create_world_box').aliasAllowed, true);
  assert.deepEqual(children.get('cut_rectangular_opening').at, ['operation.steps[].operation']);
  assert.equal(children.get('cut_rectangular_opening').aliasAllowed, false);
  assert.equal(children.get('place_linear_smartprop').aliasAllowed, true);
  assert.ok(!children.has('remove_connection'));
  const prop = await catalog({ operationType: 'create_entity', className: 'prop_static' });
  assert.deepEqual(prop.variants.map(v => v.at), children.get('create_entity').at);
  assert.ok(prop.variants.every(v => v.parameters.properties.model));
  console.log('Compose catalog exposes ' + children.size + ' general steps and the fixed wiring variant.');
  const parameterSchema = parameters =>
    parameters.$ref ? parameters.$defs[parameters.$ref.split('/').at(-1)] : parameters;
  const devNames = Object.keys(materialProfiles.development);
  const verifiedNames = Object.keys(materialProfiles.verified);
  const blendNames = verifiedNames.filter(name => materialProfiles.verified[name].blend);
  for (const [operationType, names] of [
    ['create_world_wedge', devNames],
    ['create_world_face', devNames],
    ['create_world_cylinder', devNames],
    ['create_world_arch', devNames],
    ['edit_mesh_faces', [...devNames, ...verifiedNames]],
    ['paint_mesh_blend', blendNames],
  ]) {
    const { variants: operations } = await catalog({ operationType });
    assert.ok(operations.length > 0, operationType);
    for (const { parameters } of operations) {
      const material = parameterSchema(parameters).properties.material;
      assert.deepEqual(material.enum ?? material.description.match(/materials\/[^、。 ，]+\.vmat/g), names, operationType);
      if (names.includes(blendNames[0])) assert.ok(material.description.includes('selectedMaterials'), operationType);
    }
  }
  const { variants: boxes } = await catalog({ operationType: 'create_world_box' });
  for (const { parameters } of boxes) {
    const { description } = parameterSchema(parameters).properties.material;
    assert.match(description, /map_geometry_catalog/);
    assert.match(description, /selectedMaterials/);
  }
  assert.ok(prop.variants.every(v => v.parameters.properties.model.description.includes('asset_search')));

  const instructions = client.getInstructions();
  assert.ok(instructions);
  const instructionLength = [...instructions].length;
  // Clients can repeat the initialize instructions beside every exposed tool.
  const instructionLimit = 140;
  assert.ok(instructionLength <= instructionLimit, `instructions has ${instructionLength} characters; limit is ${instructionLimit}.`);
  for (const guard of ['候选', '写回', '用户授权', '关闭 CS2/Hammer', '部署', '游戏验收'])
    assert.ok(instructions.includes(guard), 'missing workflow guard: ' + guard);
  assert.ok(tools.every(tool => tool.description && !tool.description.includes(instructions)));
  console.log(`instructions: ${instructionLength} characters (limit ${instructionLimit}).`);
  for (const [operationType, coordinateSpace] of [
    ['create_world_box', 'local'],
    ['transform_objects', 'world'],
    ['cut_rectangular_opening', 'world'],
    ['paint_mesh_blend', 'mesh_local'],
  ]) {
    const { variants: operations } = await catalog({ operationType });
    assert.ok(operations.length > 0, operationType);
    for (const { parameters, guidance } of operations) {
      assert.equal(parameterSchema(parameters).properties.coordinateSpace.const, coordinateSpace, operationType);
      assert.ok(guidance.some(line => line.includes('坐标使用 ' + coordinateSpace)), operationType);
    }
  }
  assert.ok(boxes.every(variant => variant.guidance.some(line => line.includes('root.world'))));
  assert.match(tools.find(tool => tool.name === 'map_inspect_mesh').description, /顶点使用 mesh_local/);
  for (const tool of tools) checkSchema(tool.inputSchema, tool.name);
  console.log('tools/list exposes all ' + tools.length + ' tools with object-valued array items.');

  const planSchema = tools.find(tool => tool.name === 'map_plan_edit').inputSchema;
  const bytes = Buffer.byteLength(JSON.stringify(planSchema), 'utf8');
  assert.ok(bytes <= 4096, `map_plan_edit schema is ${bytes} UTF-8 bytes; limit is 4096.`);
  assert.deepEqual(planSchema.required, ['projectId', 'mapId', 'snapshotId', 'operation']);
  console.log('map_plan_edit inputSchema: ' + bytes + ' UTF-8 bytes (limit 4096).');

  // A valid operation reaches the registry and gets PROJECT_NOT_FOUND. Invalid operations stop at validation.
  const identity = { projectId: 'missing-' + randomUUID(), mapId: 'draft', snapshotId: 'A'.repeat(64) };
  async function rejectedPlan(operation, code) {
    const result = await client.callTool({ name: 'map_plan_edit', arguments: { ...identity, operation } });
    assert.ok(result.isError);
    assert.equal(result.structuredContent?.code, code, JSON.stringify(result.content));
    return result.structuredContent;
  }
  const wall = { type: 'create_world_box', coordinateSpace: 'local', origin: [0, 0, 128],
    size: [128, 16, 96], material: 'materials/dev/reflectivity_30.vmat' };
  const invalidToolCalls = [
    { name: 'map_plan_edit', args: { projectId: identity.projectId, mapId: identity.mapId, operation: wall },
      field: 'snapshotId', hint: /map_summary/ },
    { name: 'project_inspect', args: { projectId: 42 }, field: 'projectId', hint: /tools\/list/ },
  ];
  for (const { name, args, field, hint } of invalidToolCalls) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true);
    const response = result.structuredContent;
    assert.equal(response?.code, 'INVALID_ARGUMENT', JSON.stringify(result.content));
    assert.equal(response.status, 'error');
    assert.equal(response.operation, name);
    assert.ok(response.message.includes(field), response.message);
    assert.match(response.hint, hint);
    assert.match(result.content[0].text, /MCP error -32602/);
    assert.equal(result.content[1].text, response.hint);
  }
  const unknown = await client.callTool({ name: 'unregistered_for_schema_smoke', arguments: {} });
  assert.equal(unknown.isError, true);
  assert.equal(unknown.structuredContent, undefined);
  assert.match(unknown.content[0].text, /Tool unregistered_for_schema_smoke not found/);
  const legacy = { type: 'place_linear_smartprop', coordinateSpace: 'local',
    asset: 'models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart', start: [0, 0, 0], end: [320, 0, 0] };
  const step = { alias: 'wall_1', operation: wall };
  for (const operation of [wall, compose, { type: 'compose', steps: [step, { operation: legacy }] }])
    await rejectedPlan(operation, 'PROJECT_NOT_FOUND');
  const { size: _, ...incomplete } = wall;
  for (const [operation, field] of [
    [{ ...wall, origin: [0, 'bad', 128] }, 'operation.origin[1]'],
    [{ type: 'compose', steps: [{ operation: { ...wall, origin: [0, 'bad', 128] } }] }, 'operation.steps[0].operation.origin[1]'],
    [{ ...wall, extra: true }, 'operation.extra'],
    [{ ...wall, origin: ['bad', 'bad', 'bad'], size: ['bad', 'bad', 'bad'] }, 'operation.origin[0]'],
  ]) {
    const invalid = await rejectedPlan(operation, 'INVALID_ARGUMENT');
    assert.ok(invalid.message.includes(field), invalid.message);
    assert.ok(invalid.message.split('\n').length <= 4, invalid.message);
    assert.match(invalid.hint, /map_edit_catalog/);
  }
  for (const operation of [incomplete, { ...wall, extra: true }, { type: 'compose', steps: [] },
    { type: 'compose', steps: Array(33).fill(step) }, { ...compose, steps: [...compose.steps].reverse() },
    { type: 'compose', steps: [{ ...step, alias: '@wall' }] }, { type: 'unregistered' }]) {
    const invalid = await rejectedPlan(operation, 'INVALID_ARGUMENT');
    assert.match(invalid.hint, /map_edit_catalog/);
  }
  console.log('The compact envelope forwards legacy fields and preserves strict operation validation.');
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
assert.equal(wiringOperation.safeParse(compose).success, true);
for (const steps of [compose.steps.slice(0, 2), [...compose.steps, compose.steps[2]],
  [compose.steps[1], compose.steps[0], compose.steps[2]],
  [compose.steps[0], compose.steps[0], compose.steps[2]]]) {
  assert.equal(wiringOperation.safeParse({ ...compose, steps }).success, false);
}
console.log('Vector, RGB and ordered compose validation preserved.');
