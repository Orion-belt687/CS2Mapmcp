import { z } from 'zod';

export class AppError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
export const id = z.string().min(1).max(128);
export const guid = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
export const snapshot = z.string().regex(/^[A-F0-9]{64}$/);
export const mapInput = z.object({ projectId: id, mapId: id }).strict();
export const findInput = mapInput.extend({ className: z.string().max(256).optional(), targetName: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).default(20), cursor: z.string().max(8192).optional() });
export const getInput = mapInput.extend({ entityId: guid, snapshotId: snapshot });
const vector = z.tuple([z.number(), z.number(), z.number()]).nullable();
export const entity = z.object({ entityId: guid, className: z.string().nullable(), targetName: z.string().nullable(),
  origin: vector, angles: vector, coordinateSpace: z.literal('local'), parentIds: z.array(guid) });
const base = z.object({ schemaVersion: z.literal(1), snapshotId: snapshot });
export const summaryOutput = base.extend({ header: z.object({ encoding: z.string(), encodingVersion: z.number().int(), format: z.literal('vmap'), formatVersion: z.number().int() }),
  bytes: z.number().int().nonnegative(), elements: z.number().int().nonnegative(), entityCount: z.number().int().nonnegative(),
  entityClasses: z.record(z.string(), z.number().int().nonnegative()), limitations: z.array(z.string()) });
export const findOutput = base.extend({ total: z.number().int().nonnegative(), entities: z.array(entity).max(50), nextCursor: z.string().nullable() });
const attribute = z.object({ type: z.string(), value: z.unknown(), overrideType: z.string().nullable() });
export const getOutput = base.extend({ entity, attributes: z.record(z.string(), attribute), properties: z.record(z.string(), attribute), limitations: z.array(z.string()) });
export const errorOutput = z.object({ status: z.literal('error'), code: z.string(), message: z.string() });

