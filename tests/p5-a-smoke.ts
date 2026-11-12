import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig, mapPath, project, workspace } from '../src/mcp-server/config.js';
import { hashFile } from '../src/mcp-server/patches.js';

const config = await loadConfig();
const original = project(config, 'mg_hachimi');
const run = await mkdtemp(path.join(workspace, '.local/p5-a-'));
const map = path.join(run, 'map.vmap');
await cp(await mapPath(config, original.projectId, 'main'), map);
await mkdir(path.join(run, 'src'));
await writeFile(path.join(run, 'src/main.ts'), `import { Instance, Console } from "cs_script/point_script";
Instance.OnScriptInput("HachimiStart", () => Console.Log("P5-A/${path.basename(run)}/A"));
Instance.OnScriptInput("P5B", () => Console.Log("P5-A/${path.basename(run)}/B"));`);
await writeFile(path.join(run, 'tsconfig.json'), '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler"},"include":["src"]}');
const configPath = path.join(run, 'projects.json');
const ids = { projectId: 'isolated', mapId: 'test' };
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{ projectId: ids.projectId, rootPath: run,
  maps: [{ mapId: ids.mapId, path: 'map.vmap' }], scripts: { apiDirectory: original.scripts!.apiDirectory, files: [],
    projects: [{ scriptProjectId: 'test', sourceRoot: 'src', entry: 'src/main.ts', tsconfigPath: 'tsconfig.json' }] },
  analysisProfiles: [{ profileId: 'test', mapId: ids.mapId, scriptProjectId: 'test', scriptEntityName: 'scriptent', scriptAsset: 'maps/scripts/main.vjs' }]
}] }));
const client = new Client({ name: 'p5-a-smoke', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')],
  env: { ...process.env as Record<string, string>, CS2_MCP_CONFIG: configPath }, stderr: 'pipe' }));
async function call(name: string, args: Record<string, unknown>, error?: string) {
  const r = await client.callTool({ name, arguments: args });
  const output = r.structuredContent as Record<string, unknown>;
  if (error) { assert.equal(r.isError, true); assert.equal(output?.code, error); }
  else assert.ok(!r.isError, JSON.stringify(r.structuredContent));
  return output;
}
try {
  const snapshotId = await hashFile(map);
  const graph = await call('map_get_connections', { ...ids, snapshotId });
  const edge = (graph.items as { parameter: string; sourceEntityId: string; connectionId: string }[]).find(c => c.parameter === 'HachimiStart')!;
  const operation = { type: 'update_connection', sourceEntityId: edge.sourceEntityId, connectionId: edge.connectionId, oldParam: edge.parameter, newParam: 'P5B' };
  const request = { ...ids, profileId: 'test', snapshotId, operation };
  await call('map_plan_edit', { ...request, operation: { ...operation, oldParam: 'incorrect' } }, 'OLD_VALUE_MISMATCH');
  const plan = await call('map_plan_edit', request);
  const result = await call('map_apply_edit', { ...ids, planId: plan.planId });
  const changes = result.changes as { path: string; before: string; after: string }[];
  assert.equal(changes.length, 1);
  assert.deepEqual(JSON.parse(changes[0].path), ['element', edge.connectionId, 'attribute', 'overrideParam']);
  assert.equal(JSON.parse(changes[0].before).value, edge.parameter);
  assert.equal(JSON.parse(changes[0].after).value, 'P5B');
  assert.equal(await hashFile(map), snapshotId);
  await call('map_plan_edit', { ...request, snapshotId: result.candidateSnapshotId }, 'MAP_CHANGED');
  console.log(JSON.stringify({ status: 'passed', calls: 5, planId: plan.planId, candidatePath: result.candidatePath, testProject: run }));
} finally { await client.close(); }
