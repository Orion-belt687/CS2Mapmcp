import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workspace } from '../src/mcp-server/config.js';
import { digest } from '../src/mcp-server/script-project-fs.js';

await mkdir(path.join(workspace, '.local/closeout'), { recursive: true });
const run = await mkdtemp(path.join(workspace, '.local/closeout/workflow-')), root = path.join(run, 'project'), api = path.join(run, 'api');
await mkdir(path.join(root, 'src'), { recursive: true }); await mkdir(api);
const original = ['import { value } from "./b"; export const n: number = value;\n', 'export const value: number = 1;\n'];
const sources = [path.join(root, 'src/a.ts'), path.join(root, 'src/b.ts')];
for (let i = 0; i < 2; i++) await writeFile(sources[i], original[i]);
await writeFile(path.join(api, 'point_script.d.ts'), 'declare module "cs_script/point_script" { export const Instance: {}; }');
await writeFile(path.join(api, 'tsconfig.json'), '{"compilerOptions":{"target":"es2022","strict":true,"checkJs":true,"noEmit":true}}');
await writeFile(path.join(root, 'tsconfig.json'), '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler","strict":true}}');
const config = path.join(run, 'config.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{ projectId: 'test', rootPath: root, maps: [], textWritesEnabled: true,
  textFiles: [{ fileId: 'a', path: 'src/a.ts' }, { fileId: 'b', path: 'src/b.ts' }], scripts: { apiDirectory: api, files: [],
    projects: [{ scriptProjectId: 'main', sourceRoot: 'src', entry: 'src/a.ts', tsconfigPath: 'tsconfig.json' }] } },
  { projectId: 'other', rootPath: root, maps: [] }] }));
const client = new Client({ name: 'candidate-workflows-smoke', version: '1' }); let calls = 0;
async function call(name: string, args: object, error?: string) {
  calls++; const r = await client.callTool({ name, arguments: { projectId: 'test', ...args } }); const v = r.structuredContent as any;
  if (error) { assert.ok(r.isError, JSON.stringify(v)); assert.equal(v.code, error, JSON.stringify(v)); } else assert.ok(!r.isError, JSON.stringify(v)); return v;
}
const reports: Record<string, unknown> = {};
try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')], env: { ...process.env as Record<string, string>, CS2_MCP_CONFIG: config }, stderr: 'pipe' }));
  async function create() {
    return call('text_create_batch', { files: [
      { fileId: 'a', snapshotId: digest(original[0]), edits: [{ oldText: '= value', newText: '= value + 1' }] },
      { fileId: 'b', snapshotId: digest(original[1]), edits: [{ oldText: '= 1', newText: '= 2' }] }
    ] });
  }
  const batch = await create(), input = { batchId: batch.batchId, batchSnapshotId: batch.batchSnapshotId, editorClosed: true };
  assert.equal(batch.reviews.length, 2); assert.ok(batch.reviews[0].diff.includes('+'));
  await call('text_commit_candidate', { fileId: 'a', planId: batch.members[0].planId, expectedSourceSnapshotId: batch.members[0].sourceSnapshotId,
    candidateSnapshotId: batch.members[0].candidateSnapshotId, editorClosed: true }, 'TEXT_BATCH_MEMBER');
  const checked = await call('text_check_candidates', { scriptProjectId: 'main', planIds: batch.members.map((m: any) => m.planId) }); reports.static = checked;
  assert.equal(checked.validation.static.verdict, 'passed', JSON.stringify(checked));
  for (const m of batch.members) assert.ok(checked.validation.static.inputs.some((v: any) => v.sha256 === m.candidateSnapshotId));
  const bad = await call('text_create_candidate', { fileId: 'b', snapshotId: digest(original[1]), edits: [{ oldText: '= 1', newText: '= "wrong"' }] });
  const badCheck = await call('text_check_candidates', { scriptProjectId: 'main', planIds: [bad.planId] }); assert.equal(badCheck.validation.static.verdict, 'errors_found');
  for (let i = 0; i < 2; i++) assert.equal(await readFile(sources[i], 'utf8'), original[i]);
  await call('text_check_candidates', { projectId: 'other', scriptProjectId: 'main', planIds: [bad.planId] }, 'SCRIPT_PROJECT_NOT_FOUND');
  const committed = await call('text_commit_batch', input); assert.equal(committed.status, 'committed');
  assert.equal((await call('text_commit_batch', input)).reused, true);
  const after = await Promise.all(sources.map(v => readFile(v, 'utf8')));
  await writeFile(sources[1], after[1] + '// user change');
  await call('text_restore_batch', input, 'TEXT_CHANGED'); assert.equal(await readFile(sources[0], 'utf8'), after[0]);
  await writeFile(sources[1], after[1]);
  assert.equal((await call('text_restore_batch', input)).status, 'restored'); assert.equal((await call('text_restore_batch', input)).reused, true);
  for (let i = 0; i < 2; i++) assert.equal(await readFile(sources[i], 'utf8'), original[i]);
  // Simulate power loss after member 0 was replaced, before its progress journal update.
  const interrupted = await create(), directory = path.join(workspace, '.local/p2/text-batches', interrupted.batchId);
  for (let i = 0; i < 2; i++) await writeFile(path.join(directory, `backup-${i}.ts`), original[i]);
  const first = interrupted.members[0];
  await writeFile(sources[0], await readFile(path.join(workspace, '.local/p2/text', first.planId, 'candidate.ts')));
  await writeFile(path.join(directory, 'journal.json'), JSON.stringify({ schemaVersion: 1, batchId: interrupted.batchId, manifestHash: interrupted.batchSnapshotId, status: 'committing', action: 'commit', completed: 0, updatedAtUtc: new Date().toISOString() }));
  const recover = { batchId: interrupted.batchId, batchSnapshotId: interrupted.batchSnapshotId, editorClosed: true };
  await call('text_commit_batch', recover, 'RECOVERY_REQUIRED');
  await writeFile(sources[1], original[1] + '// later');
  await call('text_recover_batch', recover, 'TEXT_CHANGED');
  assert.notEqual(await readFile(sources[0], 'utf8'), original[0]);
  await writeFile(sources[1], original[1]);
  assert.equal((await call('text_recover_batch', recover)).status, 'recovered'); assert.equal((await call('text_recover_batch', recover)).reused, true);
  for (let i = 0; i < 2; i++) assert.equal(await readFile(sources[i], 'utf8'), original[i]);
  await call('text_commit_batch', { ...input, batchSnapshotId: '0'.repeat(64) }, 'BATCH_CHANGED');
  await writeFile(sources[1], original[1] + '// stale');
  await call('text_check_candidates', { scriptProjectId: 'main', planIds: [bad.planId] }, 'TEXT_CHANGED');
  await writeFile(sources[1], original[1]);
  await writeFile(path.join(run, 'report.json'), JSON.stringify({ status: 'passed', calls, reports }, null, 2));
  console.log(JSON.stringify({ status: 'passed', calls, report: path.join(run, 'report.json') }));
} finally { await client.close(); }
