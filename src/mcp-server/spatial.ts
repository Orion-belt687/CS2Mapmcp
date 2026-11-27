import { z } from 'zod';
import { candidateQuery, findInput, getInput, guid, mapQueryInput, patchVector, snapshot } from './schemas.js';

const area = z.object({ min: patchVector, max: patchVector }).strict()
  .refine(v => v.min.every((n, i) => n <= v.max[i]), 'min 必须逐轴小于或等于 max');
const near = z.object({ center: patchVector, radius: z.number().nonnegative() }).strict();
const filters = z.object({ area: area.optional(), near: near.optional() }).strict();
const paging = { limit: findInput.shape.limit, cursor: findInput.shape.cursor };
export const spatialFind = findInput.extend({ ...candidateQuery, spatial: filters.optional() });
export const spatialGet = getInput.extend({ ...candidateQuery, spatial: filters.optional(), ...paging });
export const spatialGeometry = mapQueryInput.extend({ spatial: filters.extend({
  kind: z.enum(['mesh', 'group', 'instance', 'overlay', 'smartprop', 'unsupported']).optional(),
}).optional(), ...paging });

const vec = z.array(z.number()).length(3);
const item = z.object({
  objectId: guid, parentId: guid, instancePath: z.array(guid), kind: z.string(), nodeClass: z.string(),
  className: z.string().nullable(), targetName: z.string().nullable(), parentName: z.string().nullable(),
  local: z.object({ origin: vec.nullable(), angles: vec.nullable(), scales: vec.nullable() }),
  world: z.object({ origin: vec, matrix: z.array(z.number()).length(16) }).nullable(),
  bounds: z.object({ min: vec, max: vec, space: z.literal('world'), source: z.string() }).nullable(),
  issue: z.string().nullable(), asset: z.string().nullish(),
});
export const spatialPage = z.object({ snapshotId: snapshot, total: z.number().int(), objects: z.array(item).max(50),
  unknownCount: z.number().int(), unknownExamples: z.array(item).max(5), nextCursor: z.string().nullable() });
