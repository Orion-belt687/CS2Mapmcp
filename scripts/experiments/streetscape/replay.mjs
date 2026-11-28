import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { platformStairs, shape, stockLadder, stockRails } from './scene-steps.mjs';
import { inspectJoinedStairs, inspectStock } from './verify.mjs';

export async function replaceStockMeshes({ call, plan, apply, base, baseSnapshot, directory, outputName, sceneName, hash }) {
  const oldGroups = ['7ca584e6-7624-0733-0fc0-cd1a4f1f6c8e', 'e263d768-457f-1a62-f7b6-34d6bdb38b44'];
  assert.equal((await call('map_summary', { mapId: 'mcp_lab' })).snapshotId, baseSnapshot);
  await assert.rejects(plan('mcp_lab', baseSnapshot, [{ ...stockLadder, operation: { ...stockLadder.operation, topZ: 255 } }]),
    { code: 'INVALID_ARGUMENT' });
  const result = await apply('mcp_lab', baseSnapshot, [
    { operation: { type: 'delete_objects', objectIds: oldGroups } }, stockLadder, stockRails,
  ], outputName);
  const snapshotId = result.applied.candidateSnapshotId;
  const ladder = shape(result.applied.steps[1]), rails = shape(result.applied.steps[2]);
  await inspectStock(call, 'result', snapshotId, ladder, rails);
  const groups = await call('map_geometry_catalog', { mapId: 'result' });
  for (const id of oldGroups) assert.ok(!groups.groups.some(group => group.groupId === id));
  for (const targetName of ['p9c_garage_gate', 'p9c_close_gate', 'p9c_open_gate']) {
    const [original, revised] = await Promise.all(['mcp_lab', 'result'].map(mapId => call('map_find_entities', { mapId, targetName })));
    assert.equal(original.total, 1);
    assert.equal(revised.total, 1);
    assert.equal(original.entities[0].entityId, revised.entities[0].entityId);
    if (targetName === 'p9c_garage_gate') continue;
    const runs = await Promise.all([original, revised].map((map, i) => call('map_get_connections', {
      mapId: i ? 'result' : 'mcp_lab', snapshotId: map.snapshotId, entityId: map.entities[0].entityId,
    })));
    assert.deepEqual(runs[0].items, runs[1].items);
  }
  assert.equal(await hash(base), baseSnapshot);
  const report = { directory, base, baseSnapshot, file: result.file, mapName: sceneName,
    planId: result.preview.planId, candidateSnapshotId: snapshotId, removedGroups: oldGroups,
    ladder, rails, gateAndButtonsUnchanged: true, runtime: 'pending' };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ directory, file: report.file, mapName: sceneName, planId: report.planId,
    candidateSnapshotId: snapshotId, ladderParts: ladder.modelParts.length, railingParts: rails.modelParts.length }));
}

export async function joinExistingPlatformStairs({ call, apply, base, baseSnapshot, directory, outputName, sceneName, hash }) {
  const oldGroup = '90671c87-1568-70b5-601a-871d6e1e004f';
  const landingId = '7973e404-a375-aff1-d70a-edd60eed380b';
  const catalog = await call('map_edit_catalog', { operationType: 'create_stairs' });
  assert.ok(catalog.variants.some(variant => variant.at === 'operation.steps[].operation'));
  assert.equal((await call('map_summary', { mapId: 'mcp_lab' })).snapshotId, baseSnapshot);
  const before = await call('map_geometry_catalog', { mapId: 'mcp_lab' });
  assert.equal(before.groups.find(group => group.groupId === oldGroup).memberCount, 8);
  const result = await apply('mcp_lab', baseSnapshot, [
    { operation: { type: 'delete_objects', objectIds: [oldGroup] } }, platformStairs,
  ], outputName);
  const snapshotId = result.applied.candidateSnapshotId;
  const stairs = await inspectJoinedStairs(call, 'result', snapshotId, result.applied.steps[1], landingId);
  const after = await call('map_geometry_catalog', { mapId: 'result' });
  assert.ok(!after.groups.some(group => group.groupId === oldGroup));
  assert.equal(after.groups.find(group => group.groupId === stairs.rootId).memberCount, 1);
  assert.equal(await hash(base), baseSnapshot);
  const report = { directory, base, baseSnapshot, file: result.file, mapName: sceneName,
    planId: result.preview.planId, candidateSnapshotId: snapshotId, removedGroup: oldGroup, stairs, runtime: 'pending' };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
}
