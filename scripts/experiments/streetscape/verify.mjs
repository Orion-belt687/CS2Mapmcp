import assert from 'node:assert/strict';
import { stockRails } from './scene-steps.mjs';

export async function inspectJoinedStairs(call, mapId, snapshotId, step, landingId) {
  const { rootId, memberIds, stairs } = step.detail;
  assert.equal(step.operation.joinSteps, true);
  assert.equal(stairs.joined, true);
  assert.equal(stairs.steps.length, 8);
  assert.equal(memberIds.length, 1);
  const [meshId] = memberIds;
  assert.ok(stairs.steps.every(tread => tread.meshId === meshId));
  const mesh = await call('map_inspect_mesh', { mapId, snapshotId, meshId });
  assert.equal(mesh.closed, true);
  assert.equal(mesh.boundaryHalfEdgeCount, 0);
  assert.deepEqual(mesh.parentIds, [rootId]);
  assert.equal(mesh.faces.filter(face => Math.abs(face.normal[1]) > 0.99).length, 2);
  const [min, max] = stairs.landingEdge;
  const geometry = await call('map_geometry_catalog', { mapId, spatial: { kind: 'mesh', area: {
    min: [min[0] - 1, min[1], min[2] - 1], max: [max[0] + 1, max[1], max[2] + 1],
  } } });
  const staircase = geometry.objects.find(object => object.objectId === meshId);
  const landing = geometry.objects.find(object => object.objectId === landingId);
  assert.deepEqual(staircase.bounds.max, [max[0], max[1], max[2]]);
  assert.deepEqual([landing.bounds.min[0], landing.bounds.min[1], landing.bounds.max[2]], min);
  assert.equal(landing.bounds.max[1], max[1]);
  return { rootId, meshId, closed: mesh.closed, faceCount: mesh.faces.length, vertexCount: mesh.vertices.length,
    landingId, edge: stairs.landingEdge };
}

export async function inspectStock(call, mapId, snapshotId, ladder, rails) {
  assert.equal(ladder.visualKind, 'prop_static');
  assert.equal(rails.kind, 'prop_static');
  assert.deepEqual(ladder.modelParts.map(p => p.topZ), [128, 256]);
  const slopes = rails.modelParts.filter(part => part.model.endsWith('_stairs_01.vmdl'));
  assert.equal(slopes.length, 3);
  assert.deepEqual(slopes[0].start, stockRails.operation.points[0]);
  assert.deepEqual(slopes.at(-1).end, stockRails.operation.points[1]);
  for (const piece of [ladder.modelParts[0], ladder.modelParts[1], slopes[0],
    rails.modelParts.find(part => part.model.endsWith('_64.vmdl')), rails.modelParts.find(part => part.model.endsWith('_pole.vmdl'))]) {
    const { entity, properties } = await call('map_get_entity', { mapId, snapshotId, entityId: piece.objectId });
    assert.equal(entity.className, 'prop_static');
    assert.equal(properties.model.value, piece.model);
  }
  const brush = await call('map_inspect_mesh', { mapId, snapshotId, meshId: ladder.climbMeshId });
  assert.ok(JSON.stringify(brush).includes(ladder.ladderMaterial));
}
