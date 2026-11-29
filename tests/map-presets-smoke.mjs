import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, writeFile, appendFile, access } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = await mkdtemp(path.resolve('.local/map-presets-'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
await mkdir(path.join(root, 'maps'));
await mkdir(path.join(root, 'game'));
await mkdir(path.join(root, 'api'));
await copyFile('tests/fixtures/editable.vmap', path.join(root, 'maps/template.vmap'));
await writeFile(path.join(root, 'api/point_script.d.ts'), 'declare module "cs_script/point_script" { export const Instance: { OnScriptInput(name: string, callback: () => void): void }; }');
await writeFile(path.join(root, 'api/tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'es2022', strict: true, checkJs: true, noEmit: true } }));
const materials = ['materials/sky/day.vmat', 'materials/tools/toolsskybox.vmat', 'materials/dev/reflectivity_30.vmat'];
for (const name of materials) { const file = path.join(root, 'assets', name + '_c'); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, 'fixture resource identity'); }
await writeFile(path.join(root, 'copy.mjs'), `import fs from 'node:fs'; import path from 'node:path'; const [from,to]=process.argv.slice(2); fs.mkdirSync(path.dirname(to),{recursive:true}); fs.copyFileSync(from,to);`);
const projectId = 'presets_' + randomUUID(), gameAddonRoot = path.join(root, 'game');
const task = (kind, entry, artifact, output) => ({ kind, executable: 'node', enabled: true,
  args: ['{work}/copy.mjs', '{work}/' + entry, '{output}/' + artifact],
  inputs: ['{mapDirectory}', 'copy.mjs'], outputDirectory: output, artifacts: [artifact] });
const config = { configVersion: 1, projects: [{ projectId, rootPath: root, sourceWritesEnabled: true, textWritesEnabled: true,
  maps: [{ mapId: 'template', path: 'maps/template.vmap' }],
  scripts: { apiDirectory: path.join(root, 'api'), files: [], projects: [] },
  assetSources: [{ kind: 'addon', gameAddonRoot: path.join(root, 'assets') }],
  mapTemplates: [{ templateId: 'native', mapId: 'template', snapshotId: hash(await readFile(path.join(root, 'maps/template.vmap'))), description: 'Synthetic template' }],
  mapPresets: [{ presetId: 'outdoor_day', description: 'Outdoor starter fixture', templateId: 'native',
    starter: { kind: 'outdoor_day', skyMaterial: materials[0] }, gameAddonRoot,
    mapBuild: task('valve_map', '{mapPath}', 'maps/mcp_created/{mapId}/{mapId}.vpk', 'build/{mapId}/map'),
    scriptBuild: task('valve_resource', '{scriptSource}', '{scriptArtifact}', 'build/{mapId}/script') }],
}] };
const configFile = path.join(root, 'projects.json'), configBytes = JSON.stringify(config);
await writeFile(configFile, configBytes);
let client;
async function connect(file = configFile) {
  if (client) await client.close();
  client = new Client({ name: 'map-presets-smoke', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
    env: { ...process.env, CS2_MCP_CONFIG: file }, stderr: 'pipe' }));
}
let calls = 0;
async function call(name, args = {}, expected) {
  const identity = ['deploy_apply', 'deploy_restore'].includes(name) ? {} : { projectId };
  const result = await client.callTool({ name, arguments: { ...identity, ...args } }, undefined, { timeout: 120000 });
  calls++;
  const data = result.structuredContent;
  assert.equal(Boolean(result.isError), Boolean(expected), name + ' ' + JSON.stringify(data ?? result));
  if (expected) assert.equal(data.code, expected, JSON.stringify(data));
  return data;
}
async function build(taskId) {
  const started = await call('build_start', { taskId });
  assert.equal(started.state, 'queued', JSON.stringify(started));
  const deadline = Date.now() + 30000;
  for (;;) {
    assert.ok(Date.now() < deadline, 'fixture build timed out');
    const status = await call('build_status', { buildId: started.buildId });
    if (status.state === 'succeeded') return started.buildId;
    assert.ok(['queued', 'running'].includes(status.state), JSON.stringify(status));
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
try {
  await connect();
  const initial = await call('project_inspect');
  assert.equal(initial.mapPresets[0].presetId, 'outdoor_day');
  assert.equal(initial.buildTasks.length, 0);
  await call('map_plan_create', { presetId: 'missing', mapId: 'missing' }, 'MAP_PRESET_NOT_FOUND');
  await call('map_plan_create', { presetId: 'outdoor_day', templateId: 'other', mapId: 'mismatch' }, 'INVALID_ARGUMENT');
  const a = await call('map_plan_create', { presetId: 'outdoor_day', mapId: 'plain' });
  assert.equal(a.starter.entities, 8);
  assert.equal(a.starter.removedTemplateChildren, 2);
  assert.equal(a.provisioning.buildTasks.length, 1);
  const candidate = await readFile(a.candidate);
  await writeFile(a.candidate, 'changed');
  await call('map_create_from_template', { mapId: 'plain', planId: a.planId }, 'CANDIDATE_CHANGED');
  await writeFile(a.candidate, candidate);
  const skyFile = path.join(root, 'assets', materials[0] + '_c'), skyBytes = await readFile(skyFile);
  await appendFile(skyFile, 'changed');
  await call('map_create_from_template', { mapId: 'plain', planId: a.planId }, 'RESOURCE_CHANGED');
  await writeFile(skyFile, skyBytes);
  const template = path.join(root, 'maps/template.vmap'), templateBytes = await readFile(template);
  await appendFile(template, Buffer.from([0]));
  await call('map_create_from_template', { mapId: 'plain', planId: a.planId }, 'TEMPLATE_CHANGED');
  await writeFile(template, templateBytes);
  const created = await call('map_create_from_template', { mapId: 'plain', planId: a.planId });
  assert.deepEqual(await call('map_create_from_template', { mapId: 'plain', planId: a.planId }), created);
  await call('map_plan_create', { presetId: 'outdoor_day', mapId: 'plain' }, 'MAP_EXISTS');
  const summary = await call('map_summary', { mapId: 'plain' });
  assert.equal(summary.entityCount, 8);
  assert.equal(summary.entityClasses.info_player_counterterrorist, 1);
  assert.equal(summary.entityClasses.info_player_terrorist, 1);
  assert.equal(summary.entityClasses.info_player_start, 1);
  const playerStart = await call('map_get_entity', { mapId: 'plain', entityId: a.starter.aliases.player_start, snapshotId: summary.snapshotId });
  assert.equal(playerStart.properties.StartDisabled.value, '0');
  assert.equal(playerStart.properties.enabled, undefined);
  const sun = await call('map_get_entity', { mapId: 'plain', entityId: a.starter.aliases.sun, snapshotId: summary.snapshotId });
  assert.equal(sun.properties.targetname, undefined);
  const fog = await call('map_get_entity', { mapId: 'plain', entityId: a.starter.aliases.fog, snapshotId: summary.snapshotId });
  assert.equal(fog.properties.StartDisabled.value, '0');
  const b = await call('map_plan_create', { presetId: 'outdoor_day', mapId: 'scripted', script: true, fog: 'off' });
  await call('map_create_from_template', { mapId: 'scripted', planId: b.planId });
  assert.equal(b.extraFiles.length, 2);
  assert.equal(b.provisioning.buildTasks.length, 2);
  const scriptSummary = await call('map_summary', { mapId: 'scripted' });
  const script = await call('map_get_entity', { mapId: 'scripted', entityId: b.starter.aliases.script, snapshotId: scriptSummary.snapshotId });
  assert.equal(script.properties.cs_script.value, 'maps/scripts/scripted.vjs');
  const disabledFog = await call('map_get_entity', { mapId: 'scripted', entityId: b.starter.aliases.fog, snapshotId: scriptSummary.snapshotId });
  assert.equal(disabledFog.properties.StartDisabled.value, '1');
  assert.equal(await readFile(configFile, 'utf8'), configBytes);
  await connect();
  const reloaded = await call('project_inspect');
  assert.equal(reloaded.buildTasks.length, 3);
  assert.equal(reloaded.deploymentTargets.length, 2);
  assert.equal(reloaded.scriptProjects[0].scriptProjectId, 'scripted.script');
  assert.equal(reloaded.registrationIssues.length, 0);
  const checked = await call('script_check_project', { scriptProjectId: 'scripted.script' });
  assert.equal(checked.verdict, 'passed', JSON.stringify(checked));
  const mapBuildId = await build('plain.map');
  const one = await call('deploy_preview', { mapId: 'plain', mapBuildId });
  assert.equal(one.items.length, 1);
  await call('deploy_preview', { mapId: 'plain', mapBuildId, scriptBuildId: mapBuildId }, 'DEPLOY_BUILD_MISMATCH');
  assert.equal((await call('deploy_apply', { deploymentId: one.deploymentId })).readyToLoad, true);
  await call('deploy_restore', { deploymentId: one.deploymentId });
  await assert.rejects(access(path.join(gameAddonRoot, one.items[0].artifact)), { code: 'ENOENT' });
  const scriptedMap = await build('scripted.map'), scriptedSource = await build('scripted.script');
  await call('deploy_preview', { mapId: 'scripted', mapBuildId: scriptedMap }, 'DEPLOY_BUILD_MISMATCH');
  const two = await call('deploy_preview', { mapId: 'scripted', mapBuildId: scriptedMap, scriptBuildId: scriptedSource });
  assert.equal(two.items.length, 2);
  assert.equal((await call('deploy_apply', { deploymentId: two.deploymentId })).readyToLoad, true);
  await call('deploy_restore', { deploymentId: two.deploymentId });
  const changed = structuredClone(config); changed.projects[0].mapPresets[0].description = 'Changed preset';
  const changedFile = path.join(root, 'changed.json'); await writeFile(changedFile, JSON.stringify(changed));
  await connect(changedFile);
  const stale = await call('project_inspect');
  assert.ok(stale.registrationIssues.some(issue => issue.code === 'MAP_PRESET_CHANGED'));
  assert.equal(stale.buildTasks.length, 0);
  console.log(JSON.stringify({ status: 'passed', calls, root, maps: ['plain', 'scripted'], singleVpk: true, configUnchanged: true, restartRegistration: true }));
} finally { if (client) await client.close(); }
