import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workspace } from '../src/mcp-server/config.js';
import { supervisedCheck } from '../src/mcp-server/script-projects.js';
import { scriptProjectConfig, scriptProjectOutput } from '../src/mcp-server/script-project-schemas.js';
import { digest } from '../src/mcp-server/script-project-fs.js';

await mkdir(path.join(workspace, '.local/p3'), { recursive: true });
const run = await mkdtemp(path.join(workspace, '.local/p3/project-smoke-'));
const root = path.join(run, 'project');
await cp(path.join(workspace, 'tests/fixtures/script-project'), root, { recursive: true });
const apiDirectory = path.join(run, 'api');
await mkdir(apiDirectory);
await writeFile(path.join(apiDirectory, 'point_script.d.ts'), 'declare module "cs_script/point_script" { interface IInstance { Log(text: string): void; } export const Instance: IInstance; }');
await writeFile(path.join(apiDirectory, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'es2022', strict: true, checkJs: true, noEmit: true } }));
const source = path.join(root, 'src/main.ts'), helper = path.join(root, 'src/helper.ts');
const original = await readFile(source, 'utf8'), originalHelper = await readFile(helper, 'utf8');
const configPath = path.join(run, 'config.json');
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{ projectId: 'test', rootPath: root, maps: [], scripts: {
  apiDirectory, files: [{ scriptId: 'value', path: 'src/value.js' }], projects: [{ scriptProjectId: 'main', sourceRoot: 'src', entry: 'src/main.ts', tsconfigPath: 'tsconfig.json',
    replacedApiDeclarations: ['src/old-api.d.ts'], ambientDeclarations: [], allowedPackages: [{ name: 'tiny-package', root: 'vendor/tiny-package' }] }]
} }] }));
const client = new Client({ name: 'p3b-smoke', version: '1.0.0' });
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')],
  env: { ...Object.fromEntries(Object.entries(process.env).filter((p): p is [string, string] => p[1] !== undefined)), CS2_MCP_CONFIG: configPath }, stderr: 'pipe' });
const reports: Record<string, unknown> = {};
let calls = 0;
async function call(name: string, args: Record<string, unknown>, error?: string) {
  const r = await client.callTool({ name, arguments: args }); calls++;
  const value = r.structuredContent as Record<string, unknown>;
  if (error) { assert.equal(r.isError, true, JSON.stringify(r)); assert.equal(value.code, error, JSON.stringify(r)); }
  else assert.notEqual(r.isError, true, JSON.stringify(r));
  return value;
}
async function check(label: string) {
  const r = scriptProjectOutput.parse(await call('script_check_project', { projectId: 'test', scriptProjectId: 'main' }));
  reports[label] = r;
  return r;
}
try {
  assert.equal(scriptProjectConfig.safeParse({ scriptProjectId: 'main', sourceRoot: 'src', entry: 'src/main.ts', tsconfigPath: 'tsconfig.json', replacedApiDeclarations: ['src/main.ts'] }).success, false);
  await client.connect(transport);
  transport.stderr?.on('data', chunk => process.stderr.write(chunk));
  assert.equal((await client.listTools()).tools.find(t => t.name === 'script_check_project')?.annotations?.readOnlyHint, true);
  const good = await check('multiFile');
  assert.equal(good.verdict, 'passed', JSON.stringify(good));
  assert.equal(good.coverage.fileCount, 3);
  assert.ok(good.coverage.files.some(f => f.endsWith('/helper.ts')), 'exclude must not remove imported helper');
  assert.ok(good.configAdjustments.some(a => a.option === 'target' && a.before === 'esnext' && a.after === 'es2022'));
  assert.ok(!good.inputs.some(f => f.file.endsWith('old-api.d.ts')), 'old declaration bytes must never enter compiler');
  // No emit or source execution; checking does not change input hashes.
  assert.equal(digest(await readFile(source)), good.inputs.find(f => f.file.endsWith('/main.ts'))!.sha256);
  await writeFile(helper, 'import { Instance } from "cs_script/point_script";\nexport function run(value: number) { Instance.ThisApiDoesNotExist(); }\n');
  const bad = await check('oldDeclarationReplaced');
  assert.equal(bad.verdict, 'errors_found');
  const apiError = bad.diagnostics.find(d => d.code === 'TS2339');
  assert.equal(apiError?.line, 2); assert.equal(apiError?.classification, 'api_mismatch_candidate', JSON.stringify(bad));
  assert.ok(apiError?.evidence[0]?.file.endsWith('point_script.d.ts'));
  await writeFile(helper, originalHelper);
  await writeFile(source, 'declare module "cs_script/point_script" { interface IInstance { Fake(): void; } }\nexport {};');
  await call('script_check_project', { projectId: 'test', scriptProjectId: 'main' }, 'API_DECLARATION_CONFLICT');
  await writeFile(source, 'import { value } from "tiny-package"; export const x: number = value;');
  const missing = await check('missingPackage');
  assert.equal(missing.verdict, 'incomplete'); assert.ok(missing.coverage.reasons.some(r => r.code === 'DEPENDENCY_UNRESOLVED'));
  const packageRoot = path.join(root, 'vendor/tiny-package');
  await mkdir(packageRoot, { recursive: true });
  await writeFile(path.join(packageRoot, 'package.json'), JSON.stringify({ name: 'tiny-package', version: '1.2.3', exports: { '.': { types: './index.d.ts', default: './index.js' } } }));
  await writeFile(path.join(packageRoot, 'index.d.ts'), 'export declare const value: number;');
  await writeFile(path.join(packageRoot, 'index.js'), 'throw new Error("PACKAGE_MUST_NOT_EXECUTE");');
  assert.equal((await check('allowedPackage')).verdict, 'passed');
  await writeFile(source, 'import fs from "node:fs"; document.title = "x"; process.exit(9);');
  const node = await check('noNodeOrDom'); assert.equal(node.verdict, 'incomplete');
  assert.ok(node.diagnostics.some(d => d.message.includes('document'))); assert.ok(node.diagnostics.some(d => d.message.includes('process')));
  await writeFile(source, 'const name = "./helper"; import(name);');
  assert.ok((await check('dynamicImport')).coverage.reasons.some(r => r.code === 'DYNAMIC_IMPORT_UNRESOLVED'));
  await writeFile(path.join(root, 'outside.ts'), 'export const x = 1;');
  await writeFile(source, 'import { x } from "../outside"; export { x };');
  await call('script_check_project', { projectId: 'test', scriptProjectId: 'main' }, 'PATH_NOT_ALLOWED');
  const outDir = path.join(run, 'outside'); await mkdir(outDir); await writeFile(path.join(outDir, 'secret.ts'), 'export const x = 1;');
  await symlink(outDir, path.join(root, 'src/link'), process.platform === 'win32' ? 'junction' : 'dir');
  await writeFile(source, 'import { x } from "./link/secret"; export { x };');
  await call('script_check_project', { projectId: 'test', scriptProjectId: 'main' }, 'PATH_NOT_ALLOWED');
  // Do not retain the junction in the parser's include traversal for later cases.
  const { unlink } = await import('node:fs/promises'); await unlink(path.join(root, 'src/link'));
  await writeFile(source, original);
  await writeFile(path.join(root, 'src/global.d.ts'), 'declare const gameFlag: boolean;');
  assert.ok((await check('unregisteredAmbient')).coverage.reasons.some(r => r.code === 'AMBIENT_NOT_REGISTERED'));
  await unlink(path.join(root, 'src/global.d.ts'));
  const cfg = path.join(root, 'tsconfig.json'), originalCfg = await readFile(cfg, 'utf8');
  await writeFile(cfg, '{"extends":"./tsconfig.json"}');
  await call('script_check_project', { projectId: 'test', scriptProjectId: 'main' }, 'SCRIPT_CONFIG_INVALID');
  await writeFile(cfg, '{"extends":"../outside.json"}');
  await call('script_check_project', { projectId: 'test', scriptProjectId: 'main' }, 'PATH_NOT_ALLOWED');
  await writeFile(cfg, originalCfg);
  await call('script_check_project', { projectId: 'test', scriptProjectId: 'main', expectedBaselineId: '0'.repeat(64) }, 'API_BASELINE_CHANGED');
  await writeFile(source, ' '.repeat(1024 * 1024 + 1));
  await call('script_check_project', { projectId: 'test', scriptProjectId: 'main' }, 'SCRIPT_INPUT_LIMIT');
  await writeFile(source, Array.from({ length: 120 }, (_, i) => `const error${i}: number = "wrong";`).join('\n'));
  const many = await check('diagnosticTruncation'); assert.equal(many.verdict, 'errors_found');
  assert.equal(many.diagnostics.length, 100); assert.equal(many.summary.totalDiagnostics, 120); assert.equal(many.coverage.status, 'complete');
  await writeFile(source, original);
  const simultaneous = await Promise.all([client.callTool({ name: 'script_check_project', arguments: { projectId: 'test', scriptProjectId: 'main' } }), client.callTool({ name: 'script_check_project', arguments: { projectId: 'test', scriptProjectId: 'main' } })]);
  calls += 2; assert.ok(simultaneous.some(r => r.isError && (r.structuredContent as any).code === 'SCRIPT_CHECK_BUSY'));
  // P3-A compatibility: baseline ID and single-JS verdict are still available.
  const lookup = await call('script_api_lookup', { projectId: 'test', query: 'Instance.Log' });
  assert.equal((lookup.baseline as any).baselineId, good.baseline.baselineId);
  assert.equal((await call('script_check', { projectId: 'test', scriptId: 'value' })).status, 'passed');
  await writeFile(path.join(root, 'src/value.js'), 'const = ;');
  assert.equal((await call('script_check', { projectId: 'test', scriptId: 'value' })).status, 'failed');

  // Supervision test: timeout must terminate the spawned native-child-equivalent, not just return early.
  const sleeper = path.join(run, 'sleep.mjs'), pidPath = path.join(run, 'child-pid.txt');
  const guardModule = pathToFileURL(path.join(workspace, '.local/dist/src/mcp-server/script-compiler.js')).href;
  await writeFile(sleeper, `import {installCompilerProcessGuard} from ${JSON.stringify(guardModule)}; import {spawn} from 'node:child_process'; import fs from 'node:fs'; installCompilerProcessGuard(); const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{windowsHide:true,stdio:'ignore'}); fs.writeFileSync(${JSON.stringify(pidPath)},String(child.pid)); setInterval(()=>{},1000);`);
  const started = Date.now();
  await assert.rejects(supervisedCheck(sleeper, {}, 1500), (e: any) => e.code === 'SCRIPT_CHECK_TIMEOUT');
  const pid = Number(await readFile(pidPath, 'utf8'));
  assert.throws(() => process.kill(pid, 0), 'child process must be gone');
  assert.ok(Date.now() - started < 6000, 'timeout cleanup must be bounded without external intervention');
  const report = { status: 'passed', calls, tests: Object.keys(reports), timeoutChildTerminated: true, reports };
  await writeFile(path.join(run, 'test-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: report.status, calls, tests: report.tests, timeoutChildTerminated: true, report: path.join(run, 'test-report.json') }, null, 2));
} finally { await client.close(); }

