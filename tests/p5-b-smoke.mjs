import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = await mkdtemp(path.join(root, '.local/p5b-'));
const config = JSON.parse(await readFile(process.env.CS2_MCP_CONFIG ?? path.join(root, 'config/projects.local.json'), 'utf8'));
const project = config.projects.find(p => p.projectId === 'mcp_lab');
const profile = project.analysisProfiles.find(p => p.profileId === 'lab_io_alt');
const missingAsset = 'maps/scripts/' + path.basename(run) + '_missing.vjs';
project.analysisProfiles.push({ ...profile, profileId: 'missing_test', scriptAsset: missingAsset });
const configPath = path.join(run, 'config.json');
await writeFile(configPath, JSON.stringify(config));
const client = new Client({ name: 'p5-b-smoke', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath,
  args: [path.join(root, '.local/dist/src/mcp-server/server.js')], env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe' }));
async function call(name, args, expectedError) {
  const r = await client.callTool({ name, arguments: { projectId: 'mcp_lab', mapId: 'mcp_lab', ...args } });
  if (expectedError) { assert.equal(r.isError, true); assert.equal(r.structuredContent?.code, expectedError); }
  else assert.ok(!r.isError, JSON.stringify(r.structuredContent));
  return r.structuredContent;
}
try {
  const script = await call('map_find_entities', { className: 'point_script', targetName: 'lab_script' });
  const buttons = await call('map_find_entities', { className: 'func_button', limit: 1 });
  const operation = { type: 'set_script_asset', entityId: script.entities[0].entityId,
    oldAsset: 'maps/scripts/lab_io.vjs', newAsset: profile.scriptAsset };
  const request = { profileId: profile.profileId, snapshotId: script.snapshotId, operation };
  await call('map_plan_edit', { ...request, operation: { ...operation, entityId: buttons.entities[0].entityId } }, 'ENTITY_NOT_SUPPORTED');
  await call('map_plan_edit', { ...request, profileId: 'missing_test', operation: { ...operation, newAsset: missingAsset } }, 'SCRIPT_RESOURCE_INVALID');
  const plan = await call('map_plan_edit', request);
  assert.ok(plan.assets.incoming.some(c => c.parameter === 'LabA' && c.registration === 'matched'));
  assert.ok(plan.assets.registrations.some(r => r.name === 'LabA'));
  assert.ok(plan.assets.oldResource.compiled.sha256 && plan.assets.newResource.compiled.sha256);
  const report = await call('map_apply_edit', { planId: plan.planId });
  assert.equal(report.changes.length, 1);
  const [change] = report.changes;
  assert.deepEqual(JSON.parse(change.path), ['element', plan.propertiesId, 'attribute', 'cs_script']);
  assert.equal(JSON.parse(change.before).value, operation.oldAsset);
  assert.equal(JSON.parse(change.after).value, operation.newAsset);
  assert.equal(report.sourceUnchanged, true);
  console.log(JSON.stringify({ calls: 6, incoming: plan.assets.incoming.length, registrations: plan.assets.registrations.map(r => r.name),
    candidatePath: report.candidatePath, changes: report.changes.length }));
} finally { await client.close(); }
