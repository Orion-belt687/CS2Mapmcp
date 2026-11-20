import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workspace, loadConfig, mapPath } from '../src/mcp-server/config.js';
import { summaryOutput, findOutput, getOutput } from '../src/mcp-server/schemas.js';
import { runProcess } from '../src/mcp-server/adapter.js';

const digest = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
const config = await loadConfig();
const real = await mapPath(config, 'mcp_lab', 'mcp_lab');
const before = await digest(real);
await mkdir(path.join(workspace, '.local/p1'), { recursive: true });
const run = await mkdtemp(path.join(workspace, '.local/p1/smoke-'));
const fixture = path.join(run, 'fixture.vmap');
await writeFile(fixture, await readFile(path.join(workspace, 'tests/fixtures/graph.vmap')));
const bad = path.join(run, 'bad.vmap');
await writeFile(bad, 'not a map');
const testConfig = path.join(run, 'projects.json');
await writeFile(testConfig, JSON.stringify({ configVersion: 1, projects: [...config.projects,
  { projectId: 'fixture', rootPath: run, maps: [{ mapId: 'fixture', path: 'fixture.vmap' }, { mapId: 'bad', path: 'bad.vmap' },
    { mapId: 'escape', path: path.join(workspace, 'tests/fixtures/graph.vmap') }] }] }));
const client = new Client({ name: 'p1-smoke', version: '1.0.0' });
const transport = new StdioClientTransport({ command: process.execPath,
  args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')], cwd: run,
  env: { ...Object.fromEntries(Object.entries(process.env).filter((p): p is [string, string] => p[1] !== undefined)), CS2_MCP_CONFIG: testConfig }, stderr: 'pipe' });
let calls = 0;
async function call(name: string, args: Record<string, unknown>, expectedError?: string) {
  const result = await client.callTool({ name, arguments: args });
  calls++;
  if (expectedError) {
    assert.equal(result.isError, true);
    assert.equal((result.structuredContent as Record<string, unknown>)?.code, expectedError);
  } else assert.notEqual(result.isError, true, JSON.stringify(result));
  return result.structuredContent;
}
try {
  await client.connect(transport);
  // Consume stderr so diagnostics cannot fill the pipe during error tests.
  transport.stderr?.on('data', () => {});
  const names = new Set((await client.listTools()).tools.map(tool => tool.name));
  for (const name of ['map_apply_patch', 'map_commit_candidate', 'map_find_entities', 'map_get_entity', 'map_plan_patch', 'map_restore_backup', 'map_summary', 'project_inspect', 'script_api_lookup', 'script_check', 'script_check_project', 'script_api_capture', 'script_api_list', 'script_api_read', 'map_get_connections', 'script_check_bindings', 'asset_inspect_declarations'])
    assert.ok(names.has(name), '缺少原有入口：' + name);
  const input = { projectId: 'mcp_lab', mapId: 'mcp_lab' };
  assert.equal((await call('project_inspect', { projectId: 'mcp_lab' }) as { adapterAvailable: boolean }).adapterAvailable, true);
  const summary = summaryOutput.parse(await call('map_summary', input));
  assert.equal(summary.snapshotId, before);
  const found = findOutput.parse(await call('map_find_entities', { ...input, className: 'info_player_counterterrorist' }));
  assert.ok(found.entities.length > 0, '真实地图必须包含 CT 出生点');
  const first = found.entities[0];
  const detail = getOutput.parse(await call('map_get_entity', { ...input, entityId: first.entityId, snapshotId: found.snapshotId }));
  assert.deepEqual(detail.entity, first);
  assert.equal(detail.properties.classname.value, 'info_player_counterterrorist');
  const named = findOutput.parse(await call('map_find_entities', { ...input, className: first.className, targetName: first.targetName ?? undefined }));
  assert.ok(named.entities.every(e => e.className === first.className && (first.targetName === null || e.targetName === first.targetName)));
  assert.equal(findOutput.parse(await call('map_find_entities', { ...input, className: '__missing_class__' })).total, 0);
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = findOutput.parse(await call('map_find_entities', { ...input, limit: 10, ...(cursor ? { cursor } : {}) }));
    ids.push(...page.entities.map(e => e.entityId));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  assert.equal(ids.length, summary.entityCount);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, [...ids].sort());
  const page = findOutput.parse(await call('map_find_entities', { ...input, limit: 1 }));
  assert.ok(page.nextCursor);
  await call('map_find_entities', { ...input, limit: 2, cursor: page.nextCursor }, 'INVALID_CURSOR');
  const staleCursor = JSON.parse(Buffer.from(page.nextCursor!, 'base64').toString('utf8'));
  staleCursor.SnapshotId = '0'.repeat(64);
  await call('map_find_entities', { ...input, limit: 1, cursor: Buffer.from(JSON.stringify(staleCursor)).toString('base64') }, 'MAP_CHANGED');
  await call('map_find_entities', { ...input, cursor: 'invalid' }, 'INVALID_CURSOR');
  await call('map_get_entity', { ...input, entityId: '00000000-0000-0000-0000-000000000000', snapshotId: summary.snapshotId }, 'ENTITY_NOT_FOUND');
  await call('map_get_entity', { ...input, entityId: first.entityId, snapshotId: '0'.repeat(64) }, 'MAP_CHANGED');
  await call('map_summary', { ...input, projectId: 'missing' }, 'PROJECT_NOT_FOUND');
  await call('map_summary', { ...input, mapId: 'missing' }, 'MAP_NOT_FOUND');
  await call('map_summary', { projectId: 'fixture', mapId: 'escape' }, 'PATH_NOT_ALLOWED');
  await call('map_summary', { projectId: 'fixture', mapId: 'bad' }, 'MAP_PARSE_FAILED');
  const f = { projectId: 'fixture', mapId: 'fixture' };
  const old = findOutput.parse(await call('map_find_entities', f));
  const fd = getOutput.parse(await call('map_get_entity', { ...f, entityId: old.entities[0].entityId, snapshotId: old.snapshotId }));
  assert.deepEqual(fd.entity.parentIds, ['20000000-0000-0000-0000-000000000001']);
  assert.equal(fd.attributes.back_reference.value, fd.entity.parentIds[0]);
  await writeFile(fixture, (await readFile(fixture, 'utf8')).replace('fixture-child', 'changed-child'));
  await call('map_get_entity', { ...f, entityId: old.entities[0].entityId, snapshotId: old.snapshotId }, 'MAP_CHANGED');
  const invalid = await client.callTool({ name: 'map_find_entities', arguments: { ...input, limit: 51 } });
  assert.equal(invalid.isError, true);
  await assert.rejects(runProcess(['capabilities'], 1), { code: 'ADAPTER_TIMEOUT' });
  await assert.rejects(runProcess(['capabilities'], 15000, 1), { code: 'ADAPTER_OUTPUT_LIMIT' });
  await assert.rejects(runProcess(['--help']), { code: 'ADAPTER_INVALID_OUTPUT' });
  const after = await digest(real);
  assert.equal(after, before, '源地图哈希必须保持不变');
  const report = { status: 'passed', calls, sourceSha256Before: before, sourceSha256After: after,
    elements: summary.elements, entities: summary.entityCount, ctSpawns: found.total, example: detail.entity,
    checks: ['stdio discovery', 'real CT query/detail', 'pagination', 'typed references', 'snapshot change', 'invalid IDs', 'path boundary', 'parse error', 'input limit', 'timeout', 'output limit'] };
  await writeFile(path.join(run, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, reportDirectory: run }, null, 2));
} finally { await client.close(); }
