import { z } from 'zod';
import { guid, snapshot } from './schemas.js';
import { modelPath } from './model-schemas.js';

const coordinate = z.array(z.number().min(-32768).max(32768)).length(3);
const anchor = z.array(z.number().min(-4096).max(4096)).length(3);
const angle = z.number().min(-180).max(180);
const fields = {
  coordinateSpace: z.literal('world'), model: modelPath, modelAnchor: anchor,
  surface: z.strictObject({ meshId: guid, topologyHash: snapshot, faceId: z.int().min(0).max(127) }),
};

export const placePropOnFace = z.strictObject({
  ...fields, type: z.literal('place_prop_on_face'), point: coordinate,
  up: z.array(z.number().min(-1).max(1)).length(3).optional(), roll: angle.optional(),
});

export const placePropRow = z.strictObject({
  ...fields, type: z.literal('place_prop_row'), start: coordinate, end: coordinate, yaw: angle,
  count: z.int().min(2).max(16).optional(), spacing: z.number().min(1).max(4096).optional(),
}).refine(op => (op.count === undefined) !== (op.spacing === undefined), 'count 与 spacing 二选一');
