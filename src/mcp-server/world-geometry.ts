import { z } from 'zod';
import { catalogMaterialHint, developmentMaterialHint } from './surface-materials.js';
import { guid, patchVector, snapshot } from './schemas.js';

const transform = { origin: patchVector, angles: patchVector.optional() };
const material = z.string().min(1).max(256);
const catalogMaterial = material.describe(catalogMaterialHint);
const developmentMaterial = material.describe(developmentMaterialHint);
const box = z.strictObject({ ...transform, material: catalogMaterial,
  size: patchVector.refine(parts => parts.every(n => n >= 0.125 && n <= 32768), '长方体必须具有有效边长') });
const local = z.literal('local');
const dimension = z.number().min(0.125).max(32768);
const wedge = z.strictObject({ origin: patchVector, yaw: z.number().min(-180).max(180),
  length: dimension, width: dimension, rise: dimension, material: developmentMaterial });
export const createWorldBox = box.extend({ type: z.literal('create_world_box'), coordinateSpace: local });
export const createWorldWedge = wedge.extend({ type: z.literal('create_world_wedge'), coordinateSpace: local });
export const createWorldFace = z.strictObject({ type: z.literal('create_world_face'), coordinateSpace: local,
  vertices: z.array(patchVector).min(3).max(4), material: developmentMaterial });
export const createStairs = z.strictObject({ type: z.literal('create_stairs'), coordinateSpace: local,
  origin: patchVector, yaw: z.number().min(-180).max(180), stepCount: z.int().min(2).max(16),
  treadDepth: dimension, width: dimension, riserHeight: dimension.optional(), totalRise: dimension.optional(),
  joinSteps: z.boolean().optional().describe('新计划默认焊接为一个闭合网格并移除内部面。false 保留每一级的独立网格。'),
  material: catalogMaterial, sideMaterial: developmentMaterial.optional(),
}).refine(value => (value.riserHeight === undefined) !== (value.totalRise === undefined),
  'riserHeight 和 totalRise 须且只能提供一个').refine(value => value.sideMaterial === undefined || value.joinSteps !== false,
  'sideMaterial 需要焊接模式。');

export function withStairDefaults<T extends { type: string; joinSteps?: boolean }>(operation: T): T {
  return operation.type === 'create_stairs' && operation.joinSteps === undefined
    ? { ...operation, joinSteps: true }
    : operation;
}
export const geometryOperation = z.discriminatedUnion('type', [
  createWorldBox, createWorldWedge, createWorldFace, createStairs,
  z.strictObject({ type: z.literal('create_mesh_group'), coordinateSpace: local, ...transform,
    parts: z.array(z.union([box, wedge.extend({ shape: z.literal('wedge') })])).min(2).max(16) }),
  z.strictObject({ type: z.literal('place_instance'), coordinateSpace: local, ...transform, targetGroupId: guid })
]);
const wedgePreview = z.object({ meshId: guid, foot: patchVector, top: patchVector,
  bounds: z.object({ min: patchVector, max: patchVector }), vertexCount: z.literal(6), faceCount: z.literal(5),
  halfEdgeCount: z.literal(18), material });
const stairBounds = z.object({ min: patchVector, max: patchVector });
const stairPreview = z.object({ foot: patchVector, landing: patchVector, landingEdge: z.array(patchVector).length(2),
  firstTreadZ: z.number(), totalRun: z.number().positive(), totalRise: z.number().positive(), riserHeight: z.number().positive(),
  worldBounds: stairBounds, steps: z.array(z.object({ index: z.int().min(1).max(16), meshId: guid,
    localBounds: stairBounds, worldBounds: stairBounds })).min(2).max(16), joined: z.literal(true).optional(),
  sideMaterial: material.optional() });
const facePreview = z.object({ vertices: z.array(patchVector).min(3).max(4), normal: patchVector,
  boundaryHalfEdgeCount: z.int().min(3).max(4), material });
export const geometryFields = { schemaVersion: z.literal(8), operation: geometryOperation, seed: guid, parentId: guid,
  rootId: guid, originalInstanceId: guid.nullish(), memberIds: z.array(guid).max(16), targetMemberCount: z.int().nonnegative(),
  targetMemberIds: z.array(guid).max(16), wedges: z.array(wedgePreview).min(1).max(16).nullish().transform(value => value ?? undefined),
  stairs: stairPreview.nullish().transform(value => value ?? undefined),
  face: facePreview.nullish().transform(value => value ?? undefined) };
export const geometryCatalog = z.object({ snapshotId: snapshot, materials: z.array(z.string()),
  groups: z.array(z.object({ groupId: guid, name: z.string().nullable(), memberCount: z.int().nonnegative() })) });
