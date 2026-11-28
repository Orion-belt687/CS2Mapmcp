import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { accent, createPoolSteps, local, railing, shape, shopSteps, trim, water } from './scene-steps.mjs';
import { inspectJoinedStairs, inspectStock } from './verify.mjs';

export async function generateScene({ call, plan, apply, base, baseSnapshot, directory, outputName, sceneName,
  full, includeJet, garage, garageVersion, bank, scriptAsset, reviewedGateScript, hash }) {
  assert.equal((await call('map_summary', { mapId: 'mcp_lab' })).snapshotId, baseSnapshot);
  const narrow = await plan('mcp_lab', baseSnapshot, [local('water', 'create_water_surface',
    { min: [1536, -400, 8], max: [1632, -216, 24], material: water })]);
  assert.deepEqual(shape(narrow.steps[0]).max, [1632, -216, 24]);
  await assert.rejects(plan('mcp_lab', baseSnapshot, [local('invalid_water', 'create_water_surface',
    { min: [1536, -400, 8], max: [1535, -216, 24], material: water })]));
  await assert.rejects(plan('mcp_lab', baseSnapshot, [local('invalid_slope', 'place_linear_smartprop',
    { asset: railing, start: [2600, 430, 0], end: [2728, 430, 30] })]), { code: 'INVALID_ARGUMENT' });
  const poolSteps = createPoolSteps(includeJet);
  const pool = await apply('mcp_lab', baseSnapshot, poolSteps, full ? 'pool.vmap' : outputName);
  const poolSnapshot = pool.applied.candidateSnapshotId;
  const poolMap = full ? 'pool' : 'result';
  const waterShape = shape(pool.applied.steps.find(s => s.operation.type === 'create_water_surface'));
  assert.deepEqual(waterShape.min, [1536, -400, 8]);
  assert.deepEqual(waterShape.max, [1760, -216, 26]);
  assert.equal((await call('map_get_entity', { mapId: poolMap, snapshotId: poolSnapshot,
    entityId: waterShape.entityId })).entity.className, 'func_water');
  const mesh = await call('map_inspect_mesh', { mapId: poolMap, snapshotId: poolSnapshot, meshId: waterShape.meshId });
  assert.ok(JSON.stringify(mesh).includes(water));

  let current = pool;
  if (full) {
    const shop = shopSteps;
    await assert.rejects(plan('pool', poolSnapshot, [trim('invalid_trim', 1890, 8)]), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(plan('pool', poolSnapshot, [local('invalid_ladder', 'place_climbable_ladder', {
      bottom: [2402, 164, 0], topZ: 20, outward: [1, 0, 0], width: 32, standOff: 7, rungSpacing: 16, material: accent,
    })]), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(plan('pool', poolSnapshot, [local('invalid_pipe', 'place_drainpipe_run', {
      outlet: [2352, 34, 247], foot: [2352, 34, 0], offsetBaseZ: 208,
    })]), { code: 'INVALID_ARGUMENT' });
    const store = await apply('pool', poolSnapshot, shop, 'store.vmap');
    const storeSnapshot = store.applied.candidateSnapshotId;
    const details = Object.fromEntries(store.applied.steps.map((step, i) => [shop[i].alias, shape(step)]));
    await inspectJoinedStairs(call, 'store', storeSnapshot,
      store.applied.steps.find(step => step.operation.type === 'create_stairs'), store.applied.aliases.landing);
    assert.deepEqual([details.small_window.clearWidth, details.large_window.clearWidth], [88, 136]);
    assert.ok(details.small_window.sillFront[1] < details.small_window.sillBack[1]);
    assert.ok(details.small_window.sillFront[2] < details.small_window.sillBack[2]);
    await inspectStock(call, 'store', storeSnapshot, details.ladder, details.handrail);
    const g = await call('map_inspect_smartprop', { mapId: 'store', snapshotId: storeSnapshot, objectId: store.applied.aliases.gutter });
    assert.ok(Math.abs(g.prop.end[2] - 247) < 0.001);
    for (const piece of details.pipe.pieces)
      assert.equal((await call('map_get_entity', { mapId: 'store', snapshotId: storeSnapshot, entityId: piece.objectId })).properties.model.value, piece.model);

    const entityNames = ['p9c_garage_mover', 'p9c_garage_gate', 'p9c_garage_blocker', 'p9c_garage_finish', 'garage_button_click',
      'p9c_garage_script', 'p9c_close_gate', 'p9c_open_gate', 'p9c_close_label', 'p9c_open_label'];
    const selected = await Promise.all(entityNames.map(targetName => call('map_find_entities', { mapId: 'garage', targetName })));
    const ids = selected.map(result => {
      assert.equal(result.total, 1);
      assert.equal(result.snapshotId, garageVersion);
      return result.entities[0].entityId;
    });
    const importStep = { alias: 'side_gate', operation: { type: 'import_selection', coordinateSpace: 'world',
      sourceMapId: 'garage', sourceSnapshotId: garageVersion, objectIds: ids, translation: [2392, 320, -128],
      scriptEntityNames: { [scriptAsset]: entityNames.slice(0, 5) },
      reviewedScriptHashes: { [scriptAsset]: reviewedGateScript },
      soundEventBanks: [{ bank, sourceKind: 'addon' }, { bank: 'soundevents/game_sounds_world.vsndevts', sourceKind: 'vpk' }] } };
    await assert.rejects(plan('store', storeSnapshot, [{ ...importStep, operation: { ...importStep.operation,
      sourceSnapshotId: '0'.repeat(64) } }]), { code: 'IMPORT_SOURCE_CHANGED' });
    await assert.rejects(plan('store', storeSnapshot, [{ ...importStep, operation: { ...importStep.operation,
      objectIds: ids.slice(1) } }]), { code: 'IMPORT_DEPENDENCY' });
    current = await apply('store', storeSnapshot, [importStep], outputName);
    const final = current.applied.candidateSnapshotId;
    const imported = current.applied.steps[0].detail;
    assert.notEqual(imported.copies[ids[1]], ids[1]);
    const importedGate = await call('map_get_entity', { mapId: 'result', snapshotId: final, entityId: imported.copies[ids[1]] });
    assert.equal(importedGate.properties.parentname.value, 'p9c_garage_mover');
    for (const [index, parameter] of [[6, 'CloseGarageGate'], [7, 'OpenGarageGate']]) {
      const connections = await call('map_get_connections', { mapId: 'result', snapshotId: final, entityId: imported.copies[ids[index]] });
      assert.equal(connections.items[0].parameter, parameter);
      assert.deepEqual(connections.items[0].targetEntityIds, [imported.copies[ids[5]]]);
    }
    assert.equal(await hash(garage), garageVersion);
  }
  assert.equal(await hash(base), baseSnapshot);
  const report = { directory, base, baseSnapshot, sourceGarage: full ? garage : undefined,
    garageSnapshot: full ? garageVersion : undefined, file: current.file, candidateSnapshotId: current.applied.candidateSnapshotId,
    planId: current.preview.planId, poolSnapshot, waterShape, mapName: sceneName, compiled: 'pending', runtime: 'pending' };
  console.log(JSON.stringify(report));
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
}
