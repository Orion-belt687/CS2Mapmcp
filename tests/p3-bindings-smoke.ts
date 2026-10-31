import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig, workspace } from '../src/mcp-server/config.js';

// One combined scenario: reuse the registered map as read-only input, stage all files under .local.
const original = (await loadConfig()).projects.find(p => p.projectId === 'mg_hachimi')!;
await mkdir(path.join(workspace, '.local/p3'), { recursive: true });
const run = await mkdtemp(path.join(workspace, '.local/p3/bindings-smoke-'));
await mkdir(path.join(run, 'src'));
await cp(path.join(original.rootPath, 'maps/mg_hachimi.vmap'), path.join(run, 'map.vmap'));
await cp(path.join(original.rootPath, 'scripts/vscripts/maodie_animgraph_control.vpulse'), path.join(run, 'pulse.vpulse'));
await cp(path.join(original.rootPath, 'models/song_monitor_01.vmdl'), path.join(run, 'monitor.vmdl'));
await writeFile(path.join(run, 'tsconfig.json'), '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler"},"include":["src/**/*.ts"]}');
await writeFile(path.join(run, 'src/main.ts'), `import { Instance } from "cs_script/point_script";
Instance.OnScriptInput("HachimiGreenNumPlus", () => {});
Instance.EntFireAtName({name:"pulseent", input:"SetSongItemProgress", value:"1"});
Instance.EntFireAtName({name:"pulseent", input:"MissingEntryForTest"});
Instance.EntFireAtName({name:"hachimi_monitor", input:"SetMaterialGroup", value:"0"});
const dynamic = "pulseent"; Instance.EntFireAtName({name:dynamic, input:"SetSongItemProgress"});
throw new Error("SOURCE_MUST_NOT_EXECUTE");`);
// Resource mapping follows actual map fields, so stage at those exact relative locations.
await mkdir(path.join(run, 'scripts/vscripts'), { recursive: true });
await mkdir(path.join(run, 'models'));
await cp(path.join(run, 'pulse.vpulse'), path.join(run, 'scripts/vscripts/maodie_animgraph_control.vpulse'));
await cp(path.join(run, 'monitor.vmdl'), path.join(run, 'models/song_monitor_01.vmdl'));
const config = { configVersion: 1, projects: [{ projectId: 'test', rootPath: run, maps: [{ mapId: 'main', path: 'map.vmap' }],
  scripts: { apiDirectory: original.scripts!.apiDirectory, files: [], projects: [{ scriptProjectId: 'main', sourceRoot: 'src', entry: 'src/main.ts', tsconfigPath: 'tsconfig.json' }] },
  analysisProfiles: [{ profileId: 'main', mapId: 'main', scriptProjectId: 'main', scriptEntityName: 'scriptent', scriptAsset: 'maps/scripts/main.vjs', resourceRoot: '.', resources: [{ resourceId: 'monitor', path: 'monitor.vmdl' }] }] }] };
await writeFile(path.join(run, 'config.json'), JSON.stringify(config));
const client = new Client({ name: 'p3d-combined', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')],
  env: { ...process.env as Record<string, string>, CS2_MCP_CONFIG: path.join(run, 'config.json') }, stderr: 'pipe' }));
try {
  const result = await client.callTool({ name: 'script_check_bindings', arguments: { projectId: 'test', profileId: 'main', limit: 100 } });
  assert.ok(!result.isError, JSON.stringify(result));
  const r = result.structuredContent as any;
  assert.ok(r.items.some((x: any) => x.rule === 'script_input' && x.resolution === 'resolved'));
  assert.ok(r.items.some((x: any) => x.rule === 'pulse_entry' && x.resolution === 'resolved'));
  assert.ok(r.items.some((x: any) => x.rule === 'pulse_entry' && x.resolution === 'not_found_in_scope'));
  assert.ok(r.items.some((x: any) => x.rule === 'material_group' && x.resolution === 'resolved'));
  assert.ok(r.items.some((x: any) => x.rule === 'script_call' && x.resolution === 'unresolved'));
  const missing = await client.callTool({ name: 'asset_inspect_declarations', arguments: { projectId: 'test', profileId: 'main', resourceId: 'monitor', kind: 'material_group', name: 'MissingForTest' } });
  assert.ok(!missing.isError); assert.equal((missing.structuredContent as any).matchResolution, 'not_found_in_scope');
  await writeFile(path.join(run, 'report.json'), JSON.stringify({ status: 'passed', calls: 2, result: r }, null, 2));
  console.log(JSON.stringify({ status: 'passed', calls: 2, report: path.join(run, 'report.json') }));
} finally { await client.close(); }
