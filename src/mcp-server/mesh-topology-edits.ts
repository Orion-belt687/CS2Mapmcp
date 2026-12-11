import { z } from 'zod';
import { developmentMaterials, texturedMaterialHint } from './surface-materials.js';
import { guid, snapshot } from './schemas.js';

const face = {
  objectId: guid, topologyHash: snapshot, faceId: z.int().min(0).max(127),
  coordinateSpace: z.literal('world'),
};
const coordinate = z.number().min(-32768).max(32768);
const point = z.array(coordinate).length(3);
const material = z.enum(developmentMaterials);
const materialOverride = z.string().max(256).regex(/^materials\/(?:[\w-]+\/)*[\w-]+\.vmat$/).describe(texturedMaterialHint).optional();

export const extrudeMeshFace = z.strictObject({
  ...face, type: z.literal('extrude_mesh_face'), distance: z.number().min(1).max(512), material: materialOverride,
});
export const splitMeshFace = z.strictObject({
  ...face, type: z.literal('split_mesh_face'), axis: z.enum(['x', 'y', 'z']), position: coordinate,
});
export const cutRectangularOpening = z.strictObject({
  ...face, type: z.literal('cut_rectangular_opening'), min: point, max: point, material: materialOverride,
});
export const meshPair = z.array(guid).length(2).refine(ids => new Set(ids.map(id => id.toLowerCase())).size === 2);
export const bridgeMeshBoundaries = z.strictObject({
  type: z.literal('bridge_mesh_boundaries'),
  objectIds: meshPair,
  topologyHashes: z.array(snapshot).length(2), material,
});
