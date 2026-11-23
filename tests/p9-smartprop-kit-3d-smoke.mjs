import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [source, vpk, compareLegacy] = process.argv.slice(2);
assert(source && vpk, 'node tests/p9-smartprop-kit-3d-smoke.mjs <Streetscape candidate> <pak01_dir.vpk> [--compare-legacy]');
await mkdir('.local/p9', { recursive: true });
const directory = await mkdtemp(path.resolve('.local/p9/streetscape-smartprop-3d-'));
const mapId = 'mcp_streetscape_stock';
const map = variant => path.join(directory, variant, 'maps', `${mapId}.vmap`);
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
async function copy(from, to) {
  await mkdir(path.dirname(to), { recursive: true });
  await copyFile(from, to, constants.COPYFILE_EXCL);
}
await copy(source, map('base'));
const projectId = 'mcp_lab';
const config = path.join(directory, 'projects.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{ projectId, rootPath: directory,
  assetSources: [{ kind: 'vpk', directory: path.resolve(vpk) }], maps: [
    { mapId, path: path.relative(directory, map('base')) }, { mapId: 'review', path: path.relative(directory, map('review')) },
  ] }] }));
const client = new Client({ name: 'p9-smartprop-kit-3d', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath,
  args: [path.resolve('.local/dist/src/mcp-server/server.js')], env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe' }));
const shared = { projectId, mapId };
const trace = [];
async function call(name, args) {
  const { structuredContent, content, isError } = await client.callTool({ name, arguments: args });
  const result = structuredContent ?? content;
  trace.push({ name, args, result, isError: !!isError });
  if (isError) throw Object.assign(new Error(result.message ?? JSON.stringify(result)), result);
  return structuredContent;
}
const route = (kit, points) => ({ type: 'place_smartprop', coordinateSpace: 'local', fit: { kind: 'kit_route', kit, points } });
const drain = 'gutter_downpipe_01';
const pipe = 'pipe_kit_01_04_inch';
const rail = 'inferno_railing_01';
const near = (actual, expected, tolerance = 0.001) => assert(actual.every((value, index) =>
  Math.abs(value - expected[index]) <= tolerance), `${actual} != ${expected}`);

try {
  const { snapshotId } = await call('map_summary', shared);
  assert.equal(snapshotId, await sha(source));
  const catalog = await call('map_edit_catalog', { operationType: 'place_smartprop' });
  for (const kit of [rail, drain, pipe]) assert(catalog.kits.some(candidate => candidate.id === kit));
  assert(catalog.assets.every(asset => asset.level));
  const plan = steps => call('map_plan_edit', { ...shared, snapshotId, operation: { type: 'compose', steps } });
  const railBefore = await plan([{ operation: route(rail, [[1840, 336, 264], [2000, 336, 264], [2000, 480, 264]]) }]);
  assert.deepEqual(railBefore.steps.map(step => step.operation.fit), [
    { kind: 'line', start: [1840, 336, 264], end: [1992, 336, 264] },
    { kind: 'point', origin: [1992, 336, 264], angles: [0, -90, 0] },
    { kind: 'line', start: [2000, 344, 264], end: [2000, 480, 264] },
  ]);
  const reversed = await plan([{ operation: route(rail, [[2000, 480, 264], [2000, 336, 264], [1840, 336, 264]]) }]);
  assert.deepEqual(reversed.steps.map(step => step.operation.fit), railBefore.steps.map(step => step.operation.fit).reverse());
  await assert.rejects(() => plan([{ operation: route(rail, [[1800, 320, 256], [1900, 320, 256], [2000, 420, 256]]) }]), error =>
    error.code === 'SMARTPROP_KIT_ROUTE_UNSUPPORTED' && /拐点 2.*90\.00/.test(error.message));
  const closeTurn = await plan([{ operation: route(pipe, [[2128, 448, 272], [2200, 448, 272], [2240, 407.5, 272]]) }]);
  assert.equal(closeTurn.steps.filter(step => step.operation.model.includes('_corner_01b')).length, 1);

  const railMesh = 'models/de_inferno/railing_kit_01/railing_01_crn_a.vmdl';
  const drainMesh = 'models/generic/gutter_kit_01/gk01_pipe_01_crn_01_a.vmdl';
  const ports = await Promise.all([railMesh, drainMesh].map(model => call('smartprop_infer_ports', { projectId, model })));
  for (const result of ports) assert.equal(result.confidence.status, 'matched_boundaries');
  for (const expected of [[0, 0], [-8, 8]])
    assert(ports[0].ports.some(port => Math.hypot(port.position[0] - expected[0], port.position[1] - expected[1]) <= 0.5));
  assert(ports[1].ports.some(port => Math.abs(port.direction[2]) > 0.99));
  assert(ports[1].ports.some(port => Math.abs(port.direction[1]) > 0.6 && Math.abs(port.direction[2]) > 0.6));

  const steps = [
    { alias: 'downpipe', operation: route(drain, [[2412, 184, 232], [2412, 232, 232], [2412, 256, 208], [2412, 256, 24]]) },
    { alias: 'pipe90', operation: route(pipe, [[2424, 320, 232], [2424, 368, 232], [2424, 368, 88]]) },
    { alias: 'pipe45', operation: route(pipe, [[2128, 448, 272], [2200, 448, 272], [2240, 408, 272]]) },
  ];
  if (compareLegacy === '--compare-legacy') steps.push({ alias: 'legacy', operation: {
    type: 'place_drainpipe_run', coordinateSpace: 'local', outlet: [2412, 466, 232], foot: [2412, 460, 24], offsetBaseZ: 160,
  } });
  const preview = await plan(steps);
  assert.equal(preview.steps.filter(step => step.operation.model === drainMesh).length, 2);
  assert.equal(preview.steps.filter(step => step.operation.model?.includes('_corner_01a')).length, 1);
  assert.equal(preview.steps.filter(step => step.operation.model?.includes('_corner_01b')).length, 1);
  const result = await call('map_apply_edit', { ...shared, planId: preview.planId });
  await call('map_apply_edit', { ...shared, planId: preview.planId }).then(replay =>
    assert.equal(replay.candidateSnapshotId, result.candidateSnapshotId));
  await copy(result.candidatePath, map('review'));
  const reread = { projectId, mapId: 'review', snapshotId: result.candidateSnapshotId };
  assert.equal((await call('map_summary', { projectId, mapId: 'review' })).snapshotId, reread.snapshotId);
  const pieces = [];
  for (const step of preview.steps.filter(step => step.operation.type === 'place_kit_model')) {
    const entity = await call('map_get_entity', { ...reread, entityId: step.objectId, spatial: {} });
    const object = entity.spatial.objects.find(item => item.objectId === step.objectId);
    assert.equal(object.className, 'prop_static');
    near(object.local.origin, step.operation.origin);
    near(object.local.scales, step.operation.scales);
    pieces.push({ ...step.operation, objectId: step.objectId });
  }
  assert.equal(await sha(source), snapshotId);
  assert.equal(await sha(map('review')), result.candidateSnapshotId);
  const diffPath = path.join(path.dirname(result.candidatePath), 'semantic-diff.json');
  const diff = JSON.parse(await readFile(diffPath, 'utf8'));
  const existing = diff.changes.filter(change => change.before != null).map(change => JSON.parse(change.path));
  assert.equal(existing.length, 1);
  assert.deepEqual(existing[0].slice(2), ['attribute', 'children']);
  const report = { source: path.resolve(source), snapshotId, planId: preview.planId, candidate: map('review'),
    candidateSnapshotId: result.candidateSnapshotId, aliases: result.aliases, diffPath, ports, routeInputs: steps, pieces };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ directory, candidate: report.candidate, candidateSnapshotId: report.candidateSnapshotId,
    planId: preview.planId, pieces: pieces.length }));
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(entry => JSON.stringify(entry)).join('\n') + '\n');
}
