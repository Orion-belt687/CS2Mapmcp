import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const a1Path = process.argv[2];
assert.ok(a1Path, '请传入 A1 生成目录中的 report.json');
const a1 = JSON.parse(await readFile(a1Path, 'utf8'));
const a0 = JSON.parse(await readFile(path.join(path.dirname(a1.source), '..', '..', '..', 'manifest.json'), 'utf8'));
const directory = await mkdtemp(path.resolve('.local/p9/garage-a7a-'));
const source = path.join(directory, 'baseline.vmap');
const fixturePath = path.join(directory, 'fixtures.vmap');
const configPath = path.join(directory, 'projects.json');
await copyFile(a1.map, source, constants.COPYFILE_EXCL);
const summary = file => query('summary', file, {}, z.any());
assert.equal((await summary(source)).snapshotId, a1.snapshotId);
await writeFile(configPath, JSON.stringify({ configVersion: 1, projects: [{ projectId: 'p9_a7a', rootPath: directory,
  sourceWritesEnabled: true, maps: [{ mapId: 'garage', path: 'baseline.vmap' }, { mapId: 'fixtures', path: 'fixtures.vmap' }] }] }), { flag: 'wx' });

const client = new Client({ name: 'p9-a7a-garage', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: configPath }, stderr: 'pipe' }));
async function call(name, args, error) {
  const response = await client.callTool({ name, arguments: { projectId: 'p9_a7a', mapId: 'garage', ...args } });
  if (error) {
    assert.equal(response.isError, true, JSON.stringify(response));
    assert.equal(response.structuredContent?.code, error);
  } else assert.ok(!response.isError, JSON.stringify(response.structuredContent ?? response.content));
  return response.structuredContent;
}
const compose = steps => ({ type: 'compose', steps });
const join = objectIds => ({ operation: { type: 'join_static_meshes', objectIds } });
const inspect = (objectIds, snapshotId = a1.snapshotId, mapId = 'garage') =>
  call('map_inspect_mesh_contact', { objectIds, snapshotId, mapId });
const mesh = (file, snapshotId, meshId) => query('mesh', file, { snapshotId, meshId }, z.any());

try {
  const roofPair = [a0.aliases.roof, a0.aliases.north_wall];
  const rampPair = [a1.ramp.meshId, a0.aliases.garage_floor];
  const roof = await inspect(roofPair);
  assert.equal(roof.kind, 'partial_face');
  assert.equal(roof.region.area, 640 * 16);
  assert.deepEqual(roof.region.faces.map(face => face.retainedArea), [672 * 560 - 640 * 16, 0]);
  const ramp = await inspect(rampPair);
  assert.equal(ramp.kind, 'partial_face');
  assert.equal(ramp.region.area, 256 * 128);
  assert.deepEqual(ramp.region.faces.map(face => face.retainedArea), [0, 256 * 128]);
  await call('map_inspect_mesh_contact', { objectIds: roofPair, snapshotId: '0'.repeat(64) }, 'MAP_CHANGED');

  const fixturePositions = { first: [2048, 0, 32], full: [2112, 0, 32], edge: [2112, 64, 32], point: [2112, 64, 96],
    gap: [2113, 0, 32], near: [2112 + 1 / 2048, 0, 32], overlap: [2080, 0, 32] };
  const boxes = Object.entries(fixturePositions).map(([alias, origin]) => ({ alias, operation: {
    type: 'create_world_box', coordinateSpace: 'local', origin, size: [64, 64, 64],
    material: alias === 'full' ? 'materials/dev/dev_measuregeneric01.vmat' : 'materials/dev/reflectivity_30.vmat'
  } }));
  const fixturePlan = await call('map_plan_edit', { snapshotId: a1.snapshotId, operation: compose(boxes) });
  const fixtures = await call('map_apply_edit', { planId: fixturePlan.planId });
  await copyFile(fixtures.candidatePath, fixturePath, constants.COPYFILE_EXCL);
  const fixtureRequest = { mapId: 'fixtures', snapshotId: fixtures.candidateSnapshotId };
  const fixturePair = name => [fixturePlan.aliases.first, fixturePlan.aliases[name]];
  for (const [name, kind] of Object.entries({ full: 'full_face', edge: 'edge', point: 'point', gap: 'gap', near: 'near_gap', overlap: 'volume_overlap' })) {
    assert.equal((await inspect(fixturePair(name), fixtureRequest.snapshotId, fixtureRequest.mapId)).kind, kind);
    if (name !== 'full') await call('map_plan_edit', { ...fixtureRequest, operation: compose([join(fixturePair(name))]) }, 'CONTACT_NOT_JOINABLE');
  }
  const full = await call('map_plan_edit', { ...fixtureRequest, operation: compose([join(fixturePair('full'))]) });
  const fullCandidate = await call('map_apply_edit', { mapId: 'fixtures', planId: full.planId });
  const fullMesh = await mesh(fullCandidate.candidatePath, fullCandidate.candidateSnapshotId, fixturePair('full')[0]);
  assert.equal(fullMesh.faces.length, 10);
  assert.equal(full.steps[0].detail.volume, 2 * 64 ** 3);
  assert.equal(fullMesh.materials.length, 2);
  assert.equal((await summary(fixturePath)).snapshotId, fixtures.candidateSnapshotId);

  const plan = await call('map_plan_edit', { snapshotId: a1.snapshotId, operation: compose([join(roofPair), join(rampPair)]) });
  const result = await call('map_apply_edit', { planId: plan.planId });
  assert.equal((await call('map_apply_edit', { planId: plan.planId })).candidateSnapshotId, result.candidateSnapshotId);
  const snapshot = result.candidateSnapshotId;
  const spatial = await query('geometry', result.candidatePath, { spatial: { kind: 'mesh' }, limit: 50 }, z.any());
  const inspections = [];
  for (const [index, pair] of [roofPair, rampPair].entries()) {
    assert.ok(spatial.objects.every(object => object.objectId !== pair[1]));
    const detail = result.steps[index].detail;
    assert.equal(detail.objectMap[pair[1]], pair[0]);
    const before = await Promise.all(pair.map(id => mesh(source, a1.snapshotId, id)));
    const after = await mesh(result.candidatePath, snapshot, pair[0]);
    assert.deepEqual(after.diagnostics, []);
    assert.equal(after.faces.length, detail.faceCount);
    assert.deepEqual(spatial.objects.find(o => o.objectId === pair[0]).bounds.min, detail.bounds.min);
    assert.deepEqual(spatial.objects.find(o => o.objectId === pair[0]).bounds.max, detail.bounds.max);
    const region = detail.contact.region;
    const axis = 'xyz'.indexOf(region.axis);
    const axes = [0, 1, 2].filter(i => i !== axis);
    const world = (p, origin) => p.map((coord, i) => coord + origin[i]);
    let preservedArea = 0;
    for (const face of after.faces) {
      const points = face.vertices.map(p => world(p, after.origin));
      if (!points.every(p => p[axis] === region.plane)) continue;
      const min = axes.map(i => Math.min(...points.map(p => p[i])));
      const max = axes.map(i => Math.max(...points.map(p => p[i])));
      assert.ok(!axes.every((i, n) => Math.min(max[n], region.max[i]) > Math.max(min[n], region.min[i])));
      preservedArea += (max[0] - min[0]) * (max[1] - min[1]);
    }
    assert.equal(preservedArea, region.faces.reduce((sum, face) => sum + face.retainedArea, 0));
    const worldKey = point => JSON.stringify(point);
    for (const original of before) {
      const removedFace = region.faces.find(face => face.meshId === original.meshId);
      for (const face of original.faces.filter(face => face.faceId !== removedFace.faceId)) {
        const originalCorners = new Map(face.vertices.map((p, i) => [worldKey(world(p, original.origin)), face.uv[i]]));
        const unchanged = after.faces.find(next => next.material === face.material && next.normal.every((n, i) => Math.abs(n - face.normal[i]) < 1e-6) &&
          [...originalCorners.keys()].every(key => next.vertices.some(p => worldKey(world(p, after.origin)) === key)));
        assert.ok(unchanged, `没有保留原外表面 ${original.meshId}/${face.faceId}`);
        for (const [i, p] of unchanged.vertices.entries()) {
          const uv = originalCorners.get(worldKey(world(p, after.origin)));
          if (uv) assert.deepEqual(unchanged.uv[i], uv);
        }
      }
    }
    inspections.push({ before, after });
  }
  await call('map_commit_candidate', { planId: plan.planId, expectedSourceSnapshotId: a1.snapshotId, candidateSnapshotId: snapshot, editorClosed: true }, 'CANDIDATE_ONLY');
  assert.equal((await summary(source)).snapshotId, a1.snapshotId);
  assert.equal((await summary(a1.map)).snapshotId, a1.snapshotId);
  const map = path.join(directory, 'mcp_garage_a7a.vmap');
  await copyFile(result.candidatePath, map, constants.COPYFILE_EXCL);
  assert.equal((await summary(map)).snapshotId, snapshot);
  const report = { map, source: a1.map, sourceSnapshotId: a1.snapshotId, snapshotId: snapshot, planId: plan.planId,
    full: full.steps[0].detail, joins: result.steps.map(step => step.detail), hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  await writeFile(path.join(directory, 'mesh-inspections.json'), JSON.stringify(inspections, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ directory, ...report }));
} finally {
  await client.close();
}
