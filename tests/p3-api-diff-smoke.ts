import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workspace } from '../src/mcp-server/config.js';

await mkdir(path.join(workspace, '.local/p3'), { recursive: true });
const run = await mkdtemp(path.join(workspace, '.local/p3/api-diff-smoke-'));
await mkdir(path.join(run, 'api')); await mkdir(path.join(run, 'src'));
const declaration = path.join(run, 'api/point_script.d.ts');
const before = `declare module "cs_script/point_script" {
  interface IInstance { Removed(): void; Narrow(value: string | number): void; /** @deprecated old */ Old(): void; }
  export const Instance: IInstance;
  export type Payload = { value?: number };
  export enum Mode { A, B }
}`;
const after = `declare module "cs_script/point_script" {
  interface IInstance { Narrow(value: string): void; Old(): void; Added(): void; }
  export const Instance: IInstance;
  export type Payload = { value: number };
  export enum Mode { A, B, C }
}`;
await writeFile(declaration, before);
await writeFile(path.join(run, 'api/tsconfig.json'), '{"compilerOptions":{"strict":true,"target":"es2022","checkJs":true,"noEmit":true}}');
await writeFile(path.join(run, 'tsconfig.json'), '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler"},"include":["src/**/*.ts"]}');
const source = 'import { Instance as API } from "cs_script/point_script";\nAPI.Removed(); API.Narrow(7); const existing: number = "wrong";\nthrow new Error("MUST_NOT_EXECUTE");';
await writeFile(path.join(run, 'src/main.ts'), source);
const configFile = path.join(run, 'config.json');
// Unique project ID prevents altering or colliding with user API history.
const projectId = `diff_${path.basename(run).replaceAll('-', '_')}`;
await writeFile(configFile, JSON.stringify({ configVersion: 1, projects: [{ projectId, rootPath: run, maps: [], scripts: {
  apiDirectory: path.join(run, 'api'), files: [], projects: [{ scriptProjectId: 'main', sourceRoot: 'src', entry: 'src/main.ts', tsconfigPath: 'tsconfig.json' }]
} }] }));
const client = new Client({ name: 'p3-api-diff-smoke', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')],
  env: { ...process.env as Record<string, string>, CS2_MCP_CONFIG: configFile }, stderr: 'pipe' });
let calls = 0;
async function call(name: string, args: object) {
  calls++; const r = await client.callTool({ name, arguments: { projectId, ...args } }, undefined, { timeout: 90000 });
  assert.ok(!r.isError, JSON.stringify(r)); return r.structuredContent as any;
}
try {
  await client.connect(transport);
  transport.stderr?.on('data', c => process.stderr.write(c));
  const a = await call('script_api_capture', {});
  await writeFile(declaration, after);
  const b = await call('script_api_capture', {});
  const diff = await call('script_api_diff', { beforeBaselineId: a.baseline.baselineId, afterBaselineId: b.baseline.baselineId, scriptProjectId: 'main' });
  assert.equal(diff.coverage, 'complete');
  assert.ok(diff.changes.some((c: any) => c.symbol.endsWith('.Removed') && c.change === 'removed'));
  assert.ok(diff.changes.some((c: any) => c.symbol.endsWith('.Narrow') && c.change === 'signature_changed'));
  assert.ok(diff.changes.some((c: any) => c.symbol.endsWith('.Old') && c.change === 'deprecation_changed'));
  assert.ok(diff.changes.some((c: any) => c.symbol.endsWith('.Added') && c.change === 'added'));
  assert.ok(diff.changes.some((c: any) => c.symbol.endsWith('Payload') && c.change === 'signature_changed'));
  assert.equal(diff.impact.introduced.length, 2);
  assert.ok(diff.impact.introduced.every((d: any) => d.line === 2 && d.file.endsWith('/src/main.ts')));
  assert.ok(diff.impact.unchanged.some((d: any) => d.code === 'TS2322'));
  assert.ok(diff.impact.affectedReferences.before.some((r: any) => r.symbol.endsWith('.Removed') && r.line === 2));
  assert.deepEqual(diff.impact.before.inputs, diff.impact.after.inputs);
  await writeFile(declaration, '// docs only\n' + after.replaceAll('; ', ';\n'));
  const c = await call('script_api_capture', {});
  const trivia = await call('script_api_diff', { beforeBaselineId: b.baseline.baselineId, afterBaselineId: c.baseline.baselineId });
  assert.equal(trivia.triviaOnly, true); assert.equal(trivia.changes.length, 0);
  const missing = await client.callTool({ name: 'script_api_diff', arguments: { projectId, beforeBaselineId: '0'.repeat(64), afterBaselineId: b.baseline.baselineId } }); calls++;
  assert.equal(missing.isError, true); assert.equal((missing.structuredContent as any).code, 'API_SNAPSHOT_NOT_FOUND');
  assert.equal(await readFile(path.join(run, 'src/main.ts'), 'utf8'), source);
  await writeFile(path.join(run, 'report.json'), JSON.stringify({ calls, diff, trivia }, null, 2));
  console.log(JSON.stringify({ status: 'passed', calls, report: path.join(run, 'report.json') }));
} finally { await client.close(); }
