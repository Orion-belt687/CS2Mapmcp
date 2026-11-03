import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, appendFile, rename, symlink } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workspace } from '../src/mcp-server/config.js';
import { digest } from '../src/mcp-server/script-project-fs.js';
import { decodeText, encodeText, readTextBytes } from '../src/mcp-server/text-files.js';
import { textFileConfig } from '../src/mcp-server/text-schemas.js';

await mkdir(path.join(workspace, '.local/p2'), { recursive: true });
const run = await mkdtemp(path.join(workspace, '.local/p2/text-smoke-'));
const source = path.join(run, 'main.ts'), utf16 = path.join(run, 'chart.cfg');
const text = '// 中文候选\r\nconst index = 0;\r\nif (index > 0) { console.log(index); }\r\n';
const original = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]);
await writeFile(source, original);
await writeFile(utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('SetOffset -0.35\r\n', 'utf16le')]));
await writeFile(path.join(run, 'plain.json'), '{"value":1}\n');
const files = [{ fileId: 'main', path: 'main.ts' }, { fileId: 'cfg', path: 'chart.cfg' }, { fileId: 'json', path: 'plain.json' }, { fileId: 'link', path: 'link/main.ts' }];
// Deliberate junction escape, all created and retained inside .local.
const outside = path.join(run, 'outside'); await mkdir(outside);
await writeFile(path.join(outside, 'main.ts'), 'untouched');
const projectRoot = path.join(run, 'project'); await mkdir(projectRoot);
await symlink(outside, path.join(projectRoot, 'link'), 'junction');
const configFile = path.join(run, 'config.json');
await writeFile(configFile, JSON.stringify({ configVersion: 1, projects: [
  { projectId: 'test', rootPath: run, maps: [], textWritesEnabled: true, textFiles: files.slice(0, 3) },
  { projectId: 'disabled', rootPath: run, maps: [], textFiles: files.slice(0, 3) },
  { projectId: 'escape', rootPath: projectRoot, maps: [], textFiles: [files[3]] }
] }));
const git = (args: string[]) => execFileSync('git', args, { cwd: workspace, encoding: 'utf8', windowsHide: true });
const head = git(['rev-parse', 'HEAD']), index = git(['diff', '--cached', '--raw']);
const client = new Client({ name: 'p2c-text-smoke', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')],
  env: { ...process.env as Record<string, string>, CS2_MCP_CONFIG: configFile }, stderr: 'pipe' });
let calls = 0;
const reports: Record<string, unknown> = {};
async function call(name: string, args: object, error?: string) {
  calls++;
  const r = await client.callTool({ name, arguments: { projectId: 'test', fileId: 'main', ...args } });
  const v = r.structuredContent as any;
  if (error) { assert.equal(r.isError, true, JSON.stringify(r)); assert.equal(v.code, error, JSON.stringify(r)); }
  else assert.ok(!r.isError, JSON.stringify(r));
  return v;
}
try {
  await client.connect(transport);
  const tools = (await client.listTools()).tools;
  assert.ok(tools.some(t => t.name === 'text_create_candidate'));
  assert.equal(tools.find(t => t.name === 'text_read')?.annotations?.readOnlyHint, true);
  assert.equal(tools.find(t => t.name === 'text_commit_candidate')?.annotations?.destructiveHint, true);
  const before = await call('text_read', {});
  assert.equal(before.text, text); assert.equal(before.encoding, 'utf8_bom'); assert.equal(before.newline, 'crlf');
  const edits = [{ oldText: 'index > 0', newText: 'index >= 0' }];
  const candidate = await call('text_create_candidate', { snapshotId: before.snapshotId, edits }); reports.candidate = candidate;
  assert.ok(candidate.diff.includes('-if (index > 0)')); assert.ok(candidate.diff.includes('+if (index >= 0)'));
  const changedBytes = await readFile(candidate.candidatePath);
  assert.deepEqual(changedBytes.subarray(0, 3), original.subarray(0, 3));
  assert.equal(changedBytes.subarray(3).toString('utf8'), text.replace('index > 0', 'index >= 0'));
  assert.deepEqual(await readFile(source), original);
  const args = { planId: candidate.planId, expectedSourceSnapshotId: before.snapshotId, candidateSnapshotId: candidate.candidateSnapshotId, editorClosed: true };
  await call('text_commit_candidate', { ...args, projectId: 'disabled' }, 'TEXT_WRITES_DISABLED');
  await call('text_commit_candidate', { ...args, candidateSnapshotId: '0'.repeat(64) }, 'CANDIDATE_CHANGED');
  await appendFile(source, '\r\n// later editor write');
  await call('text_commit_candidate', args, 'TEXT_CHANGED');
  await writeFile(source, original);
  // A tampered candidate/diff must not reach the source transaction.
  await appendFile(candidate.candidatePath, '\r\n// tampered');
  await call('text_commit_candidate', args, 'CANDIDATE_CHANGED');
  await writeFile(candidate.candidatePath, changedBytes);
  const diffBytes = await readFile(candidate.diffPath); await appendFile(candidate.diffPath, 'tampered');
  await call('text_commit_candidate', args, 'TEXT_DIFF_CHANGED'); await writeFile(candidate.diffPath, diffBytes);
  const committed = await call('text_commit_candidate', args); reports.commit = committed;
  assert.deepEqual(await readFile(committed.backupPath), original);
  assert.deepEqual(await readFile(source), changedBytes);
  assert.deepEqual(await call('text_commit_candidate', args), committed);
  const restore = { planId: candidate.planId, expectedSourceSnapshotId: candidate.candidateSnapshotId, editorClosed: true };
  await appendFile(source, '\r\n// user later change'); const later = await readFile(source);
  await call('text_restore_backup', { ...restore, expectedSourceSnapshotId: digest(later) }, 'TEXT_CHANGED');
  assert.deepEqual(await readFile(source), later);
  await writeFile(source, changedBytes);
  // Restore uses the persistent commit backup; candidate loss cannot destroy undo.
  await rename(candidate.candidatePath, candidate.candidatePath + '.removed');
  const restored = await call('text_restore_backup', restore); reports.restore = restored;
  assert.deepEqual(await readFile(source), original);
  assert.deepEqual(await readFile(restored.backupPath), changedBytes);
  assert.deepEqual(await call('text_restore_backup', restore), restored);
  // Restore must not discard a later edit on retry either.
  await appendFile(source, '// edit after restoration');
  await call('text_restore_backup', restore, 'TEXT_CHANGED'); await writeFile(source, original);
  await rename(candidate.candidatePath + '.removed', candidate.candidatePath);
  await call('text_commit_candidate', args, 'PLAN_ALREADY_RESTORED');

  await call('text_create_candidate', { snapshotId: before.snapshotId, edits: [{ oldText: 'index', newText: 'i' }] }, 'TEXT_MATCH_AMBIGUOUS');
  await call('text_create_candidate', { snapshotId: before.snapshotId, edits: [{ oldText: 'not present', newText: 'x' }] }, 'TEXT_MATCH_NOT_FOUND');
  await call('text_create_candidate', { snapshotId: before.snapshotId, edits: [{ oldText: 'index > 0', newText: 'x' }, { oldText: '> 0', newText: 'y' }] }, 'TEXT_EDITS_OVERLAP');
  await call('text_create_candidate', { snapshotId: '0'.repeat(64), edits }, 'TEXT_CHANGED');
  await call('text_read', { projectId: 'escape', fileId: 'link' }, 'PATH_NOT_ALLOWED');
  await call('text_read', { fileId: 'unregistered' }, 'TEXT_FILE_NOT_CONFIGURED');
  await call('text_read', { offset: 1 }, 'SNAPSHOT_REQUIRED');
  await call('text_read', { offset: 1, expectedSnapshotId: '0'.repeat(64) }, 'TEXT_CHANGED');
  const page = await call('text_read', { offset: 1, expectedSnapshotId: before.snapshotId, limit: 5 }); assert.equal(page.text, text.slice(1, 6));

  const cfgBefore = await call('text_read', { fileId: 'cfg' });
  const cfgCandidate = await call('text_create_candidate', { fileId: 'cfg', snapshotId: cfgBefore.snapshotId, edits: [{ oldText: 'SetOffset -0.35', newText: 'SetOffset -0.16' }] });
  const cfgArgs = { fileId: 'cfg', planId: cfgCandidate.planId, expectedSourceSnapshotId: cfgBefore.snapshotId, candidateSnapshotId: cfgCandidate.candidateSnapshotId, editorClosed: true };
  await call('text_commit_candidate', cfgArgs);
  const cfgAfter = await readFile(utf16); assert.deepEqual(cfgAfter.subarray(0, 2), Buffer.from([0xff, 0xfe]));
  assert.equal(cfgAfter.subarray(2).toString('utf16le'), 'SetOffset -0.16\r\n');
  await call('text_restore_backup', { fileId: 'cfg', planId: cfgCandidate.planId, expectedSourceSnapshotId: cfgCandidate.candidateSnapshotId, editorClosed: true });
  reports.utf16 = cfgCandidate;
  // Interruption intent: a fresh candidate must stop rather than replay an uncertain write.
  const plain = await call('text_read', { fileId: 'json' });
  const pending = await call('text_create_candidate', { fileId: 'json', snapshotId: plain.snapshotId, edits: [{ oldText: '1', newText: '2' }] });
  await writeFile(path.join(path.dirname(pending.candidatePath), 'commit-intent.json'), '{}');
  await call('text_commit_candidate', { fileId: 'json', planId: pending.planId, expectedSourceSnapshotId: plain.snapshotId, candidateSnapshotId: pending.candidateSnapshotId, editorClosed: true }, 'RECOVERY_REQUIRED');
  assert.equal(await readFile(path.join(run, 'plain.json'), 'utf8'), '{"value":1}\n');
  assert.equal(git(['rev-parse', 'HEAD']), head); assert.equal(git(['diff', '--cached', '--raw']), index);

  // Pure format/path limits do not need more MCP launches.
  for (const s of ['../secret.ts', '.git/state.json', 'node_modules/pkg/file.js', 'file.vmap', 'x:stream.ts']) assert.equal(textFileConfig.safeParse({ fileId: 'x', path: s }).success, false);
  assert.throws(() => decodeText(Buffer.from([0xff])), (e: any) => e.code === 'TEXT_ENCODING_UNSUPPORTED');
  assert.throws(() => decodeText(Buffer.from('a\r\nb\n')), (e: any) => e.code === 'TEXT_NEWLINE_UNSUPPORTED');
  assert.equal(decodeText(encodeText('a\n', { encoding: 'utf8', newline: 'lf' })).text, 'a\n');
  await writeFile(path.join(run, 'oversized.json'), Buffer.alloc(256 * 1024 + 1, 32));
  await assert.rejects(readTextBytes(path.join(run, 'oversized.json')), (e: any) => e.code === 'TEXT_INPUT_LIMIT');
  await writeFile(path.join(run, 'report.json'), JSON.stringify({ status: 'passed', calls, gitIndexUnchanged: true, reports }, null, 2));
  console.log(JSON.stringify({ status: 'passed', calls, report: path.join(run, 'report.json') }));
} finally { await client.close(); }
