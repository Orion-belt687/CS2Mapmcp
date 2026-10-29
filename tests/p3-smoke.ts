import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig, workspace } from '../src/mcp-server/config.js';
import type { lookupApi, checkScript } from '../src/mcp-server/scripts.js';

const config = await loadConfig();
const apiDirectory = config.projects.find(p => p.scripts)?.scripts?.apiDirectory;
assert.ok(apiDirectory, '先在本机配置中设置 scripts.apiDirectory。');
const digest = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
const declaration = path.join(apiDirectory, 'point_script.d.ts');
const before = await digest(declaration);
const companionBefore = await digest(path.join(apiDirectory, 'tsconfig.json'));
const helloBefore = await digest(path.join(apiDirectory, 'hello.js'));
await mkdir(path.join(workspace, '.local/p3'), { recursive: true });
const run = await mkdtemp(path.join(workspace, '.local/p3/smoke-'));
const testRoot = path.join(run, 'scripts');
await mkdir(testRoot);
const ids = ['valid', 'invalid-api', 'invalid-environment', 'invalid-import'];
for (const name of ids) await copyFile(path.join(workspace, `tests/fixtures/scripts/${name}.js`), path.join(testRoot, `${name}.js`));
await writeFile(path.join(testRoot, 'outside.js'), 'export function secret() {}');
await writeFile(path.join(testRoot, 'syntax.js'), 'const broken = ;');
await writeFile(path.join(testRoot, 'never-run.js'), 'throw new Error("MUST_NOT_EXECUTE");');
const allIds = [...ids, 'syntax', 'never-run'];
const originalHashes = await Promise.all(allIds.map(id => digest(path.join(testRoot, `${id}.js`))));
const configPath = path.join(run, 'projects.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [
  { projectId: 'test', rootPath: testRoot, maps: [], scripts: { apiDirectory, files: [
    ...allIds.map(scriptId => ({ scriptId, path: `${scriptId}.js` })),
    { scriptId: 'escape', path: '../outside.js' }
  ] } },
  { projectId: 'disabled', rootPath: testRoot, maps: [] },
  { projectId: 'demo', rootPath: apiDirectory, maps: [], scripts: { apiDirectory,
    files: [{ scriptId: 'hello', path: 'hello.js' }] } }
] }));
await writeFile(path.join(run, 'outside.js'), 'export const secret = 1;');
const client = new Client({ name: 'p3-smoke', version: '1.0.0' });
const transport = new StdioClientTransport({ command: process.execPath,
  args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')], cwd: run,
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
  transport.stderr?.on('data', chunk => process.stderr.write(chunk));
  const tools = (await client.listTools()).tools;
  for (const name of ['script_api_lookup', 'script_check']) assert.equal(tools.find(t => t.name === name)?.annotations?.readOnlyHint, true);
  const lookup = await call('script_api_lookup', { projectId: 'test', query: 'Instance.OnActivate' }) as Awaited<ReturnType<typeof lookupApi>>;
  assert.equal(lookup.total, 1);
  assert.equal(lookup.entries[0]?.symbol, 'IPointScript.OnActivate');
  assert.match(lookup.entries[0]!.signature, /OnActivate/);
  const sourceLines = (await readFile(declaration, 'utf8')).split('\n');
  assert.match(sourceLines[lookup.entries[0]!.line - 1]!, /OnActivate/);
  const check = async (scriptId: string) => await call('script_check', { projectId: 'test', scriptId,
    expectedBaselineId: lookup.baseline.baselineId }) as Awaited<ReturnType<typeof checkScript>>;
  const good = await check('valid');
  assert.equal(good.status, 'passed', JSON.stringify(good));
  assert.equal(good.totalDiagnostics, 0);
  const hello = await call('script_check', { projectId: 'demo', scriptId: 'hello' });
  assert.equal(hello.status, 'passed', JSON.stringify(hello));
  const bad = await check('invalid-api');
  assert.equal(bad.status, 'failed');
  assert.ok(bad.diagnostics.some(d => d.code === 'TS2339' && d.line === 2 && d.column === 10 && d.file === path.join(testRoot, 'invalid-api.js')), JSON.stringify(bad));
  const environment = await check('invalid-environment');
  assert.equal(environment.status, 'failed');
  for (const line of [1, 3, 4]) assert.ok(environment.diagnostics.some(d => d.line === line), JSON.stringify(environment));
  const dependency = await check('invalid-import');
  assert.equal(dependency.status, 'failed');
  assert.ok(dependency.diagnostics.some(d => d.code === 'TS2307' && d.line === 1), JSON.stringify(dependency));
  const syntax = await check('syntax');
  assert.equal(syntax.status, 'failed');
  assert.ok(syntax.diagnostics.some(d => d.code === 'TS1109' && d.line === 1));
  assert.equal((await check('never-run')).status, 'passed');
  await call('script_check', { projectId: 'test', scriptId: 'escape' }, 'PATH_NOT_ALLOWED');
  await call('script_check', { projectId: 'test', scriptId: 'missing' }, 'SCRIPT_NOT_FOUND');
  await call('script_check', { projectId: 'test', scriptId: 'valid', expectedBaselineId: '0'.repeat(64) }, 'API_BASELINE_CHANGED');
  await call('script_api_lookup', { projectId: 'disabled', query: 'Instance' }, 'SCRIPTS_NOT_CONFIGURED');
  assert.equal(await digest(declaration), before);
  assert.equal(await digest(path.join(apiDirectory, 'tsconfig.json')), companionBefore);
  assert.equal(await digest(path.join(apiDirectory, 'hello.js')), helloBefore);
  assert.deepEqual(await Promise.all(allIds.map(id => digest(path.join(testRoot, `${id}.js`)))), originalHashes);
  const report = { status: 'passed', calls, lookup, good, hello, bad, environment, dependency, syntax, inputsUnchanged: true,
    checks: ['API source line and alias', 'valid script', 'installed hello.js', 'missing API location', 'Node/DOM excluded', 'imports blocked',
      'syntax diagnostic', 'no script execution', 'path escape rejected', 'missing ID', 'baseline mismatch', 'optional config compatible'] };
  await writeFile(path.join(run, 'test-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: report.status, calls, baseline: lookup.baseline, badDiagnostics: bad.diagnostics,
    checks: report.checks, testReport: path.join(run, 'test-report.json') }, null, 2));
} finally { await client.close(); }
