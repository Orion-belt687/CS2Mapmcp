import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const [reportPath] = process.argv.slice(2);
assert.ok(reportPath, '请传入 A7b report.json');
const baseline = JSON.parse(await readFile(reportPath, 'utf8'));
const directory = await mkdtemp(path.resolve('.local/p9/garage-a8-'));
const source = path.join(directory, 'baseline.vmap');
const map = path.join(directory, 'mcp_garage_a8.vmap');
await copyFile(baseline.map, source, constants.COPYFILE_EXCL);
const summary = async file => query('summary', file, {}, z.any());
assert.equal((await summary(source)).snapshotId, baseline.snapshotId);
const projectId = 'p9_a8';
const config = path.join(directory, 'projects.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{
  projectId, rootPath: directory, sourceWritesEnabled: true,
  maps: [{ mapId: 'base', path: 'baseline.vmap' }, { mapId: 'result', path: 'mcp_garage_a8.vmap' }],
}] }), { flag: 'wx' });
const client = new Client({ name: 'p9-a8', version: '1' });
const trace = [];
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe',
}));
const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: { projectId, ...args } });
  trace.push({ name, args, result: result.structuredContent, isError: !!result.isError });
  if (result.isError) throw Object.assign(new Error(result.structuredContent?.message), result.structuredContent);
  return result.structuredContent;
};
const material = 'materials/dev/dev_measuregeneric01.vmat';
const cylinder = { type: 'create_world_cylinder', coordinateSpace: 'local', origin: [-600, -120, 64],
  radius: 24, height: 128, segments: 12, material };
const arch = { type: 'create_world_arch', coordinateSpace: 'local', origin: [-600, 100, 0],
  innerRadius: 72, outerRadius: 96, depth: 24, sweepDegrees: 180, segments: 12, material };
const plan = steps => call('map_plan_edit', { mapId: 'base', snapshotId: baseline.snapshotId,
  operation: { type: 'compose', steps: steps.map(([alias, operation]) => ({ alias, operation })) } });
let report;
try {
  await assert.rejects(() => plan([['bad', { ...arch, innerRadius: 100 }]]));
  await assert.rejects(() => plan([['bad', { ...cylinder, segments: 2 }]]));
  const preview = await plan([['column', cylinder], ['arch', arch]]);
  const candidate = await call('map_apply_edit', { mapId: 'base', planId: preview.planId });
  await assert.rejects(() => call('map_commit_candidate', { mapId: 'base', planId: preview.planId,
    expectedSourceSnapshotId: baseline.snapshotId, candidateSnapshotId: candidate.candidateSnapshotId, editorClosed: true }),
  error => error.code === 'CANDIDATE_ONLY');
  await copyFile(candidate.candidatePath, map, constants.COPYFILE_EXCL);
  const meshes = [];
  for (const [name, vertices, faces] of [['column', 24, 14], ['arch', 52, 50]]) {
    const meshId = candidate.aliases[name];
    const mesh = await call('map_inspect_mesh', { mapId: 'result', snapshotId: candidate.candidateSnapshotId, meshId });
    assert.equal(mesh.closed, true);
    assert.deepEqual(mesh.diagnostics, []);
    assert.equal(mesh.vertices.length, vertices);
    assert.equal(mesh.faces.length, faces);
    assert.equal(mesh.vertices.length - mesh.topology.edgeNextIndices.length / 2 + mesh.faces.length, 2);
    assert.ok(mesh.faces.every(face => face.material === material && face.uv.length === face.vertices.length));
    meshes.push({ name, meshId, topologyHash: mesh.topologyHash, vertexCount: vertices, faceCount: faces });
  }
  const ground = await call('map_inspect_mesh', { mapId: 'result', snapshotId: candidate.candidateSnapshotId,
    meshId: '250d5a5a-8593-042e-a1fd-8aca725e808f' });
  assert.equal(ground.faces.length, 16);
  assert.equal((await summary(source)).snapshotId, baseline.snapshotId);
  assert.equal((await summary(baseline.map)).snapshotId, baseline.snapshotId);
  assert.equal((await summary(map)).snapshotId, candidate.candidateSnapshotId);
  report = { map, snapshotId: candidate.candidateSnapshotId, source: baseline.map,
    sourceSnapshotId: baseline.snapshotId, planId: preview.planId, cylinder, arch, meshes,
    hammer: 'not_run', gameplay: 'not_run' };
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(x => JSON.stringify(x)).join('\n') + '\n', { flag: 'wx' });
}
await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify(report));
