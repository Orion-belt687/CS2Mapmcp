import { z } from 'zod';
import { modelPath } from './model-schemas.js';

const point = z.tuple([z.number().min(-32768).max(32768), z.number().min(-32768).max(32768), z.number().min(-32768).max(32768)]);
const path = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('polyline'), points: z.array(point).min(2).max(16) }),
  z.strictObject({ kind: z.literal('cubic_bezier'), points: z.array(point).length(4) }),
]);

export const placePropsAlongPath = z.strictObject({
  type: z.literal('place_props_along_path'), coordinateSpace: z.literal('world'), path,
  model: modelPath, modelAnchor: point, endMargin: z.number().min(0).max(8192).optional(),
  count: z.int().min(2).max(16).optional(), spacing: z.number().min(1).max(4096).optional(),
}).refine(op => (op.count === undefined) !== (op.spacing === undefined));

export const createWorldCable = z.strictObject({
  type: z.literal('create_world_cable'), coordinateSpace: z.literal('world'), path,
  radius: z.number().min(1).max(32), segments: z.int().min(6).max(12),
  material: z.string().min(1).max(256),
});
