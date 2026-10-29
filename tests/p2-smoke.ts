import assert from 'node:assert/strict';
import { appendFile, copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig, mapPath, workspace } from '../src/mcp-server/config.js';
import { hashFile } from '../src/mcp-server/patches.js';
import { query } from '../src/mcp-server/adapter.js';
import { findOutput, getOutput, previewOutput, candidateOutput } from '../src/mcp-server/schemas.js';

const config = await loadConfig();
const source = await mapPath(config, 'mcp_lab', 'mcp_lab');
const before = await hashFile(source);
await mkdir(path.join(workspace, '.local/p2'), { recursive: true });
const run = await mkdtemp(path.join(workspace, '.local/p2/smoke-'));
const changed = path.join(run, 'conflict.vmap');
await copyFile(source, changed);
const testConfig = path.join(run, 'projects.json');
await writeFile(testConfig, JSON.stringify({ ...config, projects: [...config.projects,
  { projectId: 'p2_conflict', rootPath: run, maps: [{ mapId: 'copy', path: 'conflict.vmap' }] }] }));
const client = new Client({ name: 'p2-smoke', version: '1.0.0' });
const transport = new StdioClientTransport({ command: process.execPath,
  args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')], cwd: workspace,
  env: { ...Object.fromEntries(Object.entries(process.env).filter((p): p is [string, string] => p[1] !== undefined)), CS2_MCP_CONFIG: testConfig }, stderr: 'pipe' });
async function call(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  assert.notEqual(result.isError, true, JSON.stringify(result));
  return result.structuredContent as Record<string, unknown>;
}
try {
  await client.connect(transport);
  transport.stderr?.on('data', () => {});
  const tools = (await client.listTools()).tools;
  assert.equal(tools.find(t => t.name === 'map_plan_patch')?.annotations?.readOnlyHint, false);
  assert.equal(tools.find(t => t.name === 'map_apply_patch')?.annotations?.readOnlyHint, false);
  const map = { projectId: 'mcp_lab', mapId: 'mcp_lab' };
  const found = findOutput.parse(await call('map_find_entities', { ...map, className: 'info_player_counterterrorist', limit: 1 }));
  const entity = found.entities[0];
  assert.ok(entity?.origin);
  const newOrigin = [entity.origin[0], entity.origin[1], entity.origin[2] + 16];
  const input = { ...map, entityId: entity.entityId, snapshotId: found.snapshotId, coordinateSpace: 'local', newOrigin };
  const planned = await call('map_plan_patch', input);
  const preview = previewOutput.parse(planned);
  assert.deepEqual(preview.oldOrigin, entity.origin);
  assert.deepEqual(preview.newOrigin, newOrigin);
  const planId = String(planned.planId);
  const result = await call('map_apply_patch', { ...map, planId });
  const candidate = candidateOutput.parse(result);
  assert.deepEqual(candidate.origin, newOrigin);
  assert.equal(candidate.changes.length, 1);
  assert.deepEqual(JSON.parse(candidate.changes[0].path), ['element', entity.entityId, 'attribute', 'origin']);
  const candidatePath = String(result.candidatePath);
  const detail = await query('get', candidatePath, { entityId: entity.entityId, snapshotId: candidate.candidateSnapshotId }, getOutput);
  assert.deepEqual(detail.entity.origin, newOrigin);
  assert.equal(await hashFile(String(result.baselinePath)), before);
  assert.deepEqual(await call('map_apply_patch', { ...map, planId }), result);
  const conflictMap = { projectId: 'p2_conflict', mapId: 'copy' };
  const conflictPlan = await call('map_plan_patch', { ...input, ...conflictMap });
  await appendFile(changed, Buffer.from([0])); // Only the disposable copy changes.
  const conflict = await client.callTool({ name: 'map_apply_patch', arguments: { ...conflictMap, planId: conflictPlan.planId } });
  assert.equal(conflict.isError, true);
  assert.equal((conflict.structuredContent as Record<string, unknown>)?.code, 'MAP_CHANGED');
  const after = await hashFile(source);
  assert.equal(after, before);
  const report = { status: 'passed', sourceSha256Before: before, sourceSha256After: after, planId,
    entityId: entity.entityId, oldOrigin: preview.oldOrigin, newOrigin, candidatePath,
    semanticChanges: candidate.changes.length, retry: 'passed', staleSnapshot: 'MAP_CHANGED', hammer: 'not_run' };
  await writeFile(path.join(run, 'test-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, testReport: path.join(run, 'test-report.json') }, null, 2));
} finally { await client.close(); }
