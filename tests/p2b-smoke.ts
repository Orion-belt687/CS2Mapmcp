import assert from 'node:assert/strict';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig, mapPath, workspace } from '../src/mcp-server/config.js';
import { hashFile } from '../src/mcp-server/patches.js';
import { findOutput, sourceWriteOutput } from '../src/mcp-server/schemas.js';

const config = await loadConfig();
const realSource = await mapPath(config, 'mcp_lab', 'mcp_lab');
const realBefore = await hashFile(realSource);
await mkdir(path.join(workspace, '.local/p2'), { recursive: true });
const run = await mkdtemp(path.join(workspace, '.local/p2/p2b-smoke-'));
const source = path.join(run, 'source.vmap');
await copyFile(realSource, source);
const originalBytes = await readFile(source);
const configPath = path.join(run, 'projects.json');
// The only writable map in this service is this disposable copy. No real source is configured.
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [
  { projectId: 'test', rootPath: run, sourceWritesEnabled: true, maps: [{ mapId: 'copy', path: 'source.vmap' }] },
  { projectId: 'disabled', rootPath: run, maps: [{ mapId: 'copy', path: 'source.vmap' }] }
] }));
const client = new Client({ name: 'p2b-smoke', version: '1.0.0' });
const transport = new StdioClientTransport({ command: process.execPath,
  args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')], cwd: workspace,
  env: { ...Object.fromEntries(Object.entries(process.env).filter((p): p is [string, string] => p[1] !== undefined)), CS2_MCP_CONFIG: configPath }, stderr: 'pipe' });
let calls = 0;
async function call(name: string, args: Record<string, unknown>, expectedError?: string) {
  const result = await client.callTool({ name, arguments: args });
  calls++;
  const data = result.structuredContent as Record<string, unknown>;
  if (expectedError) { assert.equal(result.isError, true); assert.equal(data?.code, expectedError, JSON.stringify(result)); }
  else assert.notEqual(result.isError, true, JSON.stringify(result));
  return data;
}
try {
  await client.connect(transport);
  transport.stderr?.on('data', () => {});
  const discovered = (await client.listTools()).tools;
  for (const name of ['map_commit_candidate', 'map_restore_backup']) {
    assert.equal(discovered.find(t => t.name === name)?.annotations?.destructiveHint, true);
  }
  const map = { projectId: 'test', mapId: 'copy' };
  const found = findOutput.parse(await call('map_find_entities', { ...map, className: 'info_player_counterterrorist', limit: 1 }));
  const first = found.entities[0];
  assert.ok(first.origin);
  const plan = await call('map_plan_patch', { ...map, snapshotId: found.snapshotId, entityId: first.entityId,
    coordinateSpace: 'local', newOrigin: [first.origin[0], first.origin[1], first.origin[2] + 16] });
  const candidate = await call('map_apply_patch', { ...map, planId: plan.planId });
  const commitArgs = { ...map, planId: plan.planId, expectedSourceSnapshotId: found.snapshotId,
    candidateSnapshotId: candidate.candidateSnapshotId, editorClosed: true };
  await call('map_commit_candidate', { ...commitArgs, projectId: 'disabled' }, 'SOURCE_WRITES_DISABLED');
  // Conflict before commit: alter only the disposable copy, then reset it for the successful path.
  await appendFile(source, Buffer.from([0]));
  const changedHash = await hashFile(source);
  await call('map_commit_candidate', commitArgs, 'MAP_CHANGED');
  assert.equal(await hashFile(source), changedHash);
  await writeFile(source, originalBytes);
  const committed = sourceWriteOutput.parse(await call('map_commit_candidate', commitArgs));
  assert.equal(await hashFile(source), candidate.candidateSnapshotId);
  assert.equal(await hashFile(committed.backupPath), found.snapshotId);
  assert.deepEqual(sourceWriteOutput.parse(await call('map_commit_candidate', commitArgs)), committed);
  const restoreArgs = { ...map, planId: plan.planId, expectedSourceSnapshotId: committed.afterSnapshotId, editorClosed: true };
  const committedBytes = await readFile(source);
  // Restore refuses to discard subsequent edits, even if the caller supplies their current hash.
  await appendFile(source, Buffer.from([1]));
  const editedHash = await hashFile(source);
  await call('map_restore_backup', { ...restoreArgs, expectedSourceSnapshotId: editedHash }, 'MAP_CHANGED');
  assert.equal(await hashFile(source), editedHash);
  await writeFile(source, committedBytes);
  const restored = sourceWriteOutput.parse(await call('map_restore_backup', restoreArgs));
  assert.deepEqual(await readFile(source), originalBytes);
  assert.equal(await hashFile(restored.backupPath), candidate.candidateSnapshotId);
  assert.deepEqual(sourceWriteOutput.parse(await call('map_restore_backup', restoreArgs)), restored);
  const realAfter = await hashFile(realSource);
  assert.equal(realAfter, realBefore);
  const report = { status: 'passed', calls, planId: plan.planId, testSource: source, commit: committed, restore: restored,
    checks: ['default disabled', 'commit conflict rejected', 'commit backup', 'commit retry', 'later edit restore rejected', 'byte-exact restore', 'restore backup', 'restore retry'],
    realSourceUnchanged: realBefore === realAfter, realSourceSnapshotId: realAfter };
  await writeFile(path.join(run, 'test-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, testReport: path.join(run, 'test-report.json') }, null, 2));
} finally { await client.close(); }
