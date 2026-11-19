import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [vm, assets] = process.argv.slice(2);
assert.ok(vm && assets, 'node tests/p9-extension-smoke.mjs <A8 或 A3 涂刷候选 VMAP> <pak01_dir.vpk>');
const source = path.resolve(vm);
const sum = async file => createHash('sha256').update(await readFile(file)).digest('hex').toUpperCase();
const sourceSnapshotId = await sum(source);
const directory = await mkdtemp(path.resolve('.local/p9/extension-'));
const maps = { base: 'base.vmap', intermediate: 'intermediate.vmap', final: 'mcp_garage_a_extensions.vmap' };
const config = path.join(directory, 'projects.json');
await copyFile(source, path.join(directory, maps.base), constants.COPYFILE_EXCL);
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{
  projectId: 'p9_extensions', rootPath: directory, sourceWritesEnabled: true,
  assetSources: [{ kind: 'vpk', directory: path.resolve(assets) }],
  maps: Object.entries(maps).map(([mapId, file]) => ({ mapId, path: file })),
}] }), { flag: 'wx' });

const client = new Client({ name: 'p9-extensions', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe',
}));
const trace = [];
const call = async (name, args) => {
  const { structuredContent: result, isError, content } = await client.callTool({
    name, arguments: { projectId: 'p9_extensions', ...args },
  });
  trace.push({ name, args, result: result ?? content, isError: !!isError });
  if (isError) throw Object.assign(new Error(result?.message ?? JSON.stringify(content)), result);
  return result;
};
const plan = (mapId, snapshotId, steps) => call('map_plan_edit', {
  mapId, snapshotId, operation: { type: 'compose', steps },
});
const apply = (mapId, planId) => call('map_apply_edit', { mapId, planId });
const inspect = (mapId, snapshotId, meshId) => call('map_inspect_mesh', { mapId, snapshotId, meshId });
const smart = (mapId, snapshotId, objectId) => call('map_inspect_smartprop', { mapId, snapshotId, objectId });
const material = 'materials/dev/dev_measuregeneric01.vmat';
const railing = { type: 'place_linear_smartprop', coordinateSpace: 'local',
  asset: 'models/generic/trimkit_01/trimkit_01_railing_generic.vsmart', start: [336, 169, 192], end: [432, 169, 192] };
const wedge = { type: 'create_world_wedge', coordinateSpace: 'local', origin: [-610, 346, 48],
  yaw: 0, length: 64, width: 40, rise: 32, material };
const pad = { type: 'create_world_box', coordinateSpace: 'local', origin: [-708, 346, 24], size: [356, 80, 48], material };
const cable = { type: 'create_world_cable', coordinateSpace: 'world', radius: 2, segments: 6, material,
  path: { kind: 'cubic_bezier', points: [[-16, -198, 226], [-16, -196, 179], [-16, -144, 150], [-16, -100, 146]] } };
const lampRow = { type: 'place_props_along_path', coordinateSpace: 'world', count: 3, endMargin: 16,
  model: 'models/de_overpass/lights/streetlight/street_light_03.vmdl', modelAnchor: [0, 0, 0],
  path: { kind: 'cubic_bezier', points: [[-950, 350, 0], [-846, 518, 0], [-649, 518, 0], [-522, 420, 0]] } };

try {
  await assert.rejects(() => plan('base', sourceSnapshotId, [{ operation: { ...railing, end: [432, 169, 200] } }]),
    { code: 'INVALID_ARGUMENT' });
  await assert.rejects(() => plan('base', sourceSnapshotId, [{ operation: { ...cable, radius: 32 } }]),
    { code: 'PATH_NOT_SUPPORTED' });
  const draft = await plan('base', sourceSnapshotId, [
    { alias: 'rail', operation: railing }, { alias: 'wedge', operation: wedge },
    { alias: 'cable', operation: cable }, { alias: 'lamps', operation: lampRow },
    { alias: 'mirror_pad', operation: pad },
  ]);
  const first = await apply('base', draft.planId);
  await copyFile(first.candidatePath, path.join(directory, maps.intermediate), constants.COPYFILE_EXCL);
  const railId = first.aliases.rail;
  const railBefore = await smart('intermediate', first.candidateSnapshotId, railId);
  assert.equal(railBefore.prop.length, 96);
  assert.equal(railBefore.prop.locatorDeltaMaxY, 64);
  const initial = await inspect('intermediate', first.candidateSnapshotId, first.aliases.wedge);
  const mirror = { type: 'mirror_meshes', coordinateSpace: 'world', objectIds: [initial.meshId],
    topologyHashes: [initial.topologyHash], plane: { axis: 'x', offset: -708 } };
  await assert.rejects(() => plan('intermediate', first.candidateSnapshotId,
    [{ operation: { ...mirror, plane: { axis: 'x', offset: -578 } } }]), { code: 'MIRROR_NOT_SUPPORTED' });
  const combined = await plan('intermediate', first.candidateSnapshotId, [
    { operation: { type: 'resize_linear_smartprop', objectId: railId, length: 112 } }, { operation: mirror },
  ]);
  const second = await apply('intermediate', combined.planId);
  await assert.rejects(() => call('map_commit_candidate', { mapId: 'intermediate', planId: combined.planId,
    expectedSourceSnapshotId: first.candidateSnapshotId, candidateSnapshotId: second.candidateSnapshotId, editorClosed: true }),
  { code: 'CANDIDATE_ONLY' });
  const output = path.join(directory, maps.final);
  await copyFile(second.candidatePath, output, constants.COPYFILE_EXCL);
  const finalSnapshotId = second.candidateSnapshotId;
  const railAfter = await smart('final', finalSnapshotId, railId);
  assert.equal(railAfter.prop.length, 112);
  assert.equal(railBefore.locatorId, railAfter.locatorId);
  assert.equal(railBefore.locatorReferenceId, railAfter.locatorReferenceId);
  assert.deepEqual(railBefore.prop.start, railAfter.prop.start);

  const reflected = await inspect('final', finalSnapshotId, second.steps[1].objectId);
  const unchanged = await inspect('final', finalSnapshotId, initial.meshId);
  assert.deepEqual(unchanged.faces, initial.faces);
  assert.equal(reflected.closed, true);
  assert.deepEqual(reflected.diagnostics, []);
  assert.equal(initial.faces.length, reflected.faces.length);
  for (const f of reflected.faces) {
    const prior = initial.faces[f.faceId];
    assert.equal(f.material, prior.material);
    for (const [i, local] of f.vertices.entries()) {
      const point = local.map((value, axis) => value + reflected.origin[axis]);
      const j = prior.vertices.findIndex(p => p.every((value, axis) => {
        const world = value + initial.origin[axis];
        return point[axis] === (axis === 0 ? 2 * mirror.plane.offset - world : world);
      }));
      assert.ok(j >= 0);
      assert.deepEqual(f.uv[i], prior.uv[j]);
    }
    assert.ok(f.normal.every((n, i) => Math.abs(n - (i === 0 ? -prior.normal[i] : prior.normal[i])) < 1e-5));
  }
  const tube = await inspect('final', finalSnapshotId, first.aliases.cable);
  assert.equal(tube.closed, true);
  assert.deepEqual(tube.diagnostics, []);
  assert.equal(tube.faces.length, draft.steps[2].detail.cable.faceCount);
  const row = draft.steps[3].detail;
  assert.ok(row.maxDeviation <= 1 && row.sampleCount > 2);
  const stations = row.placements.map(p => p.distance);
  assert.equal(stations.length, 3);
  assert.ok(Math.abs((stations[1] - stations[0]) - (stations[2] - stations[1])) < 1e-4);
  assert.notEqual(row.placements[0].yaw, row.placements[2].yaw);
  assert.equal(await sum(source), sourceSnapshotId);
  assert.equal(await sum(output), finalSnapshotId);
  console.log(JSON.stringify({ output, finalSnapshotId, sourceSnapshotId, railing: railAfter.prop,
    mirror: second.steps[1].detail.actions, cable: draft.steps[2].detail.cable,
    row: { length: row.length, placements: row.placements } }));
} finally {
  await client.close();
  await writeFile(path.join(directory, 'tool-trace.jsonl'), trace.map(entry => JSON.stringify(entry)).join('\n') + '\n', { flag: 'wx' });
}
