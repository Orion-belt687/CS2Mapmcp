import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workspace } from '../src/mcp-server/config.js';
import { environmentResourceNames } from '../src/mcp-server/environment.js';
import { textPage } from '../src/mcp-server/text-files.js';

const root = await mkdtemp(path.join(workspace, '.local/basic-tools-'));
async function file(name: string, contents: string) {
  const dest = path.join(root, name);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, contents);
}
await file('empty.js', '');
await file('unicode.js', 'A😀B');
await file('good.vmap', ''); // Registration only.
await file('maps/mcp_created/broken/.mcp-map.json', '{');
const source = (name: string) => ({ kind: 'addon', gameAddonRoot: path.join(root, name) });
for (const name of ['a', 'b']) await file(name + '/models/box.vmdl_c', 'model');
await file('private/models/registered.vmdl_c', 'model');
await file('private/models/other.vmdl_c', 'model');
await file('private/soundevents/private.vsndevts_c', 'bank');
await file('projects.json', JSON.stringify({ configVersion: 1, projects: [{
  projectId: 'basic', rootPath: root, textWritesEnabled: true, maps: [{ mapId: 'good', path: 'good.vmap' }],
  textFiles: ['empty', 'unicode'].map(fileId => ({ fileId, path: fileId + '.js' })),
  assetSources: [source('a'), source('b')], modelAssets: [
    { model: 'models/registered.vmdl', classes: ['prop_static'], source: source('private') },
  ],
}] }));

const client = new Client({ name: 'basic-tools', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath,
  args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')],
  env: { ...process.env as Record<string,string>, CS2_MCP_CONFIG: path.join(root, 'projects.json') }, stderr: 'pipe' }));
async function call(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, JSON.stringify(result.content));
  return result.structuredContent as Record<string, any>;
}
try {
  const projectId = 'basic';
  const inspected = await call('project_inspect', { projectId });
  assert.deepEqual(inspected.maps, [{ mapId: 'good' }]);
  assert.equal(inspected.registrationIssues[0].mapId, 'broken');
  if (inspected.adapterAvailable) assert.ok(inspected.querySupport.includes('connections'));
  const lamp = await call('map_entity_catalog', { className: 'light_omni2' });
  assert.equal(lamp.classes[0].create, 'create_entity');
  assert.deepEqual(lamp.classes[0].required, ['origin']);
  for (const [operationType, className, at] of [
    ['create_entity', 'prop_static', 'operation'], ['cut_rectangular_opening', undefined, 'operation.steps[].operation'],
  ]) {
    const catalog = await call('map_edit_catalog', { operationType, className });
    assert.ok(catalog.variants.some((v: { at: string }) => v.at === at));
  }
  const search = (kind: string, query: string) => call('asset_search', { projectId, kind, query });
  assert.deepEqual((await search('soundevent_bank', 'private')).results, []);
  assert.deepEqual((await search('model', 'other')).results, []);
  assert.deepEqual((await search('model', 'registered')).results[0].classes, ['prop_static']);
  const boxes = await search('model', 'box');
  assert.equal(boxes.total, 2);
  for (const box of boxes.results) { assert.deepEqual(box.classes, []); assert.equal(box.placementIssue, 'ASSET_AMBIGUOUS'); }

  const empty = await call('text_read', { projectId, fileId: 'empty' });
  const candidate = await call('text_create_candidate', { projectId, fileId: 'empty', snapshotId: empty.snapshotId, content: 'x\n' });
  assert.equal(candidate.newline, 'lf');
  const target = { projectId, fileId: 'empty', planId: candidate.planId, editorClosed: true };
  await call('text_commit_candidate', { ...target, expectedSourceSnapshotId: empty.snapshotId,
    candidateSnapshotId: candidate.candidateSnapshotId });
  assert.equal((await call('text_read', { projectId, fileId: 'empty' })).text, 'x\n');
  await call('text_restore_backup', { ...target, expectedSourceSnapshotId: candidate.candidateSnapshotId });
  assert.equal((await call('text_read', { projectId, fileId: 'empty' })).snapshotId, empty.snapshotId);
  await file('empty.js', 'x\r\n');
  const before = await call('text_read', { projectId, fileId: 'empty' });
  const single = await call('text_create_candidate', { projectId, fileId: 'empty', snapshotId: before.snapshotId,
    edits: [{ oldText: 'x\n', newText: 'x' }] });
  assert.equal(single.newline, 'none');
  const page = await call('text_read', { projectId, fileId: 'unicode', limit: 2 });
  assert.equal(page.text, 'A');
  const second = await call('text_read', { projectId, fileId: 'unicode', limit: 1, offset: page.nextOffset, expectedSnapshotId: page.snapshotId });
  assert.equal(second.text, '😀');
  assert.equal(second.nextOffset, 3);
  assert.throws(() => textPage('A😀B', 2, 1), { code: 'INVALID_ARGUMENT' });
  assert.deepEqual(environmentResourceNames({ type: 'compose', steps: [{ type: 'create_point_entity' }] }), []);
  assert.deepEqual(environmentResourceNames({ type: 'compose', steps: [{ operation: { type: 'update_entity',
    className: 'env_sky', settings: { skyname: 'materials/sky.vmat' } } }] }), ['materials/sky.vmat']);
  console.log('Basic MCP regressions passed.');
} finally { await client.close(); }
