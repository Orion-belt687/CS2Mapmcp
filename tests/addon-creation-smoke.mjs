import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workspace } from '../.local/dist/src/mcp-server/config.js';

const root = await mkdtemp(path.join(workspace, '.local/addon-creation-'));
const gameRoot = path.join(root, 'game'), gameAddons = path.join(gameRoot, 'csgo_addons');
const contentAddons = path.join(root, 'content/csgo_addons');
const template = path.join(contentAddons, 'cs_script_demo/maps/cs_script_demo.vmap');
await mkdir(path.dirname(template), { recursive: true });
await copyFile('tests/fixtures/editable.vmap', template);
await mkdir(gameAddons, { recursive: true });
await mkdir(path.join(gameAddons, 'taken'));

// Minimal VPK v2 directory with preload-only fixture material entries.
function materialEntry(folder, name) {
  const contents = Buffer.from('fixture material ' + name);
  const entry = Buffer.alloc(18);
  entry.writeUInt16LE(contents.length, 4);
  entry.writeUInt16LE(0x7fff, 6);
  entry.writeUInt16LE(0xffff, 16);
  return Buffer.concat([Buffer.from(folder + '\0' + name + '\0'), entry, contents, Buffer.from([0])]);
}
async function writeVpk(folder, tree) {
  const header = Buffer.alloc(28);
  header.writeUInt32LE(0x55aa1234);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(tree.length, 8);
  await mkdir(path.join(gameRoot, folder));
  await writeFile(path.join(gameRoot, folder, 'pak01_dir.vpk'), Buffer.concat([header, tree]));
}
await writeVpk('csgo', Buffer.concat([Buffer.from('vmat_c\0'),
  materialEntry('materials/dev', 'reflectivity_30'),
  materialEntry('materials/tools', 'toolsskybox'),
  materialEntry('materials/editor', 'toolscene_lighting_sky_dust'),
  Buffer.from([0, 0])]));
await writeVpk('core', Buffer.from([0]));

const configFile = path.join(root, 'projects.json');
const config = JSON.stringify({ configVersion: 1, addonCreation: { gameRoot }, projects: [] });
await writeFile(configFile, config);
const originalTemplate = await readFile(template);
const projectId = 'new_addon', mapId = 'first_map';
const identity = { projectId, mapId };
const hash = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
let client;
async function connect() {
  if (client) await client.close();
  client = new Client({ name: 'addon-creation-smoke', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')],
    env: { ...process.env, CS2_MCP_CONFIG: configFile }, stderr: 'pipe',
  }));
}
async function call(name, args, expected) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
  const data = result.structuredContent;
  assert.equal(Boolean(result.isError), Boolean(expected), name + ' ' + JSON.stringify(data ?? result));
  if (expected) assert.equal(data.code, expected, JSON.stringify(data));
  return data;
}
async function edit(snapshotId, targetName) {
  const plan = await call('map_plan_edit', { ...identity, snapshotId,
    operation: { type: 'create_entity', className: 'info_target', coordinateSpace: 'local', origin: [0, 0, 128], targetName } });
  const candidate = await call('map_apply_edit', { ...identity, planId: plan.planId });
  return call('map_preview_commit', { ...identity, candidatePlanId: candidate.planId });
}
async function commit(preview) {
  return call('map_commit_candidate', { ...preview.commitArguments, editorClosed: true });
}
async function restore(preview) {
  return call('map_restore_backup', { ...identity, planId: preview.planId,
    expectedSourceSnapshotId: preview.candidateSnapshotId, editorClosed: true });
}
try {
  await connect();
  await call('addon_create', { addonId: 'taken', editorClosed: true }, 'ADDON_EXISTS');
  await mkdir(path.join(contentAddons, 'other'));
  await call('addon_create', { addonId: 'other', editorClosed: true }, 'ADDON_EXISTS');
  const defaultMap = await call('addon_create', { addonId: 'default_map', editorClosed: true });
  assert.equal(defaultMap.mapId, 'default_map');
  await rename(defaultMap.gameAddonRoot, path.join(root, 'interrupted_game'));
  await connect();
  const resumed = await call('addon_create', { addonId: 'default_map', editorClosed: true });
  assert.deepEqual(resumed, defaultMap);
  const created = await call('addon_create', { addonId: projectId, mapId, editorClosed: true });
  assert.equal(created.projectId, projectId);
  assert.equal(created.sourcePath, path.join(contentAddons, projectId, 'maps', mapId + '.vmap'));
  assert.deepEqual(await readdir(path.dirname(created.sourcePath)), [mapId + '.vmap']);
  assert.ok((await readFile(path.join(created.gameAddonRoot, 'addoninfo.txt'), 'utf8')).includes('kv3 encoding:text'));
  const initial = await call('map_summary', identity);
  assert.equal(initial.snapshotId, created.snapshotId);
  assert.equal(initial.header.formatVersion, 40);
  assert.equal(initial.entityCount, 8);
  const first = await edit(initial.snapshotId, 'first_marker');
  assert.equal(first.backupMode, 'existing_baseline');
  const committed = await commit(first);
  assert.equal(committed.backupPath, first.baselinePath);
  await assert.rejects(access(path.join(path.dirname(first.baselinePath), 'commit-backup.vmap')), { code: 'ENOENT' });
  assert.equal(hash(await readFile(created.sourcePath)), first.candidateSnapshotId);
  assert.deepEqual(await commit(first), committed);
  await connect();
  const inspected = await call('project_inspect', { projectId });
  assert.deepEqual(inspected.maps, [{ mapId }]);
  assert.equal(inspected.buildTasks[0].taskId, created.mapBuildTaskId);
  assert.equal(inspected.deploymentTargets[0].gameAddonRoot, created.gameAddonRoot);
  await call('addon_create', { addonId: projectId, editorClosed: true }, 'ADDON_EXISTS');
  const second = await edit(first.candidateSnapshotId, 'second_marker');
  assert.equal(second.backupMode, 'new_backup');
  const secondCommit = await commit(second);
  assert.equal(hash(await readFile(secondCommit.backupPath)), first.candidateSnapshotId);
  await restore(second);
  await restore(first);
  assert.equal(hash(await readFile(created.sourcePath)), initial.snapshotId);
  // File.Replace must reject a handle that denies delete sharing, even after
  // the process check succeeds. Keep the source and recovery data intact.
  const locked = await edit(initial.snapshotId, 'locked_marker');
  const locker = spawn('powershell.exe', ['-NoProfile', '-Command',
    '$f = [IO.File]::Open($env:MCP_LOCKED_MAP, "Open", "Read", "Read"); try { [Console]::WriteLine("ready"); [Console]::ReadLine() | Out-Null } finally { $f.Dispose() }'],
    { env: { ...process.env, MCP_LOCKED_MAP: created.sourcePath }, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = once(locker, 'close');
  try {
    const ready = await Promise.race([once(locker.stdout, 'data'), closed.then(() => { throw new Error('Fixture file locker exited early'); })]);
    assert.match(String(ready[0]), /ready/);
    const error = await call('map_commit_candidate', { ...locked.commitArguments, editorClosed: true }, 'RECOVERY_REQUIRED');
    assert.match(error.message, /占用/);
    assert.equal(hash(await readFile(created.sourcePath)), initial.snapshotId);
    assert.equal(hash(await readFile(locked.baselinePath)), initial.snapshotId);
  } finally {
    locker.stdin.end('\n');
    await closed;
  }
  assert.deepEqual(await readFile(template), originalTemplate);
  assert.equal(await readFile(configFile, 'utf8'), config);
  console.log(JSON.stringify({ status: 'passed', root, projectId, mapId, starterBackupReused: true, restored: true }));
} finally { if (client) await client.close(); }
