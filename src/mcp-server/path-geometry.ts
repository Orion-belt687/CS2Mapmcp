import { z } from 'zod';
import { texturedMaterialHint } from './surface-materials.js';
import { modelPath } from './model-schemas.js';

export const pathPoint = z.array(z.number().min(-32768).max(32768)).length(3);
export const pathShape = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('polyline'), points: z.array(pathPoint).min(2).max(16) }),
  z.strictObject({ kind: z.literal('cubic_bezier'), points: z.array(pathPoint).length(4) }),
]);

export const placePropsAlongPath = z.strictObject({
  type: z.literal('place_props_along_path'), coordinateSpace: z.literal('world'), path: pathShape,
  model: modelPath, modelAnchor: pathPoint, endMargin: z.number().min(0).max(8192).optional(),
  count: z.int().min(2).max(16).optional(), spacing: z.number().min(1).max(4096).optional(),
}).refine(op => (op.count === undefined) !== (op.spacing === undefined));

export const createWorldCable = z.strictObject({
  type: z.literal('create_world_cable'), coordinateSpace: z.literal('world'), path: pathShape,
  radius: z.number().min(1).max(32), segments: z.int().min(6).max(12),
  material: z.string().min(1).max(256).describe(texturedMaterialHint),
});
