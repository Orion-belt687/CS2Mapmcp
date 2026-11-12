import { z } from 'zod';
import { guid, patchVector, snapshot } from './schemas.js';

const transform = { origin: patchVector, angles: patchVector.optional() };
const material = z.string().min(1).max(256);
const box = z.strictObject({ ...transform, material,
  size: patchVector.refine(parts => parts.every(n => n >= 0.125 && n <= 32768), '长方体必须具有有效边长') });
const local = z.literal('local');
export const geometryOperation = z.discriminatedUnion('type', [
  box.extend({ type: z.literal('create_world_box'), coordinateSpace: local }),
  z.strictObject({ type: z.literal('create_mesh_group'), coordinateSpace: local, ...transform, parts: z.array(box).min(2).max(16) }),
  z.strictObject({ type: z.literal('place_instance'), coordinateSpace: local, ...transform, targetGroupId: guid })
]);
export const geometryFields = { schemaVersion: z.literal(8), operation: geometryOperation, seed: guid, parentId: guid,
  rootId: guid, originalInstanceId: guid.nullish(), memberIds: z.array(guid).max(16), targetMemberCount: z.int().nonnegative(), targetMemberIds: z.array(guid).max(16) };
export const geometryCatalog = z.object({ snapshotId: snapshot, materials: z.array(z.string()),
  groups: z.array(z.object({ groupId: guid, name: z.string().nullable(), memberCount: z.int().nonnegative() })) });
