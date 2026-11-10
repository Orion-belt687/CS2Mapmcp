import { z } from 'zod';
import { guid, patchVector } from './schemas.js';

const spawnClass = z.enum(['info_player_counterterrorist', 'info_player_terrorist']);
const targetName = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const message = z.string().min(1).max(4096).regex(/^[^\u0000\uD800-\uDFFF]+$/u, '文字必须是有效 Unicode，不能包含 NUL');
const alignment = z.int().min(0).max(2);
const spawn = { className: spawnClass, priority: z.int32().optional(), enabled: z.boolean().optional() };
const worldText = { className: z.literal('point_worldtext'), fontSize: z.number().positive().refine(n => Math.fround(n) > 0 && Number.isFinite(Math.fround(n))).optional(),
  justifyHorizontal: alignment.optional(), justifyVertical: alignment.optional() };
const create = { type: z.literal('create_entity'), coordinateSpace: z.literal('local'), origin: patchVector,
  angles: patchVector.optional(), targetName: targetName.optional() };
const update = { type: z.literal('update_entity'), coordinateSpace: z.literal('local'), entityId: guid,
  origin: patchVector.optional(), angles: patchVector.optional() };
export const createEntity = z.discriminatedUnion('className', [
  z.strictObject({ ...create, ...spawn }), z.strictObject({ ...create, ...worldText, message })]);
export const updateEntity = z.discriminatedUnion('className', [
  z.strictObject({ ...update, ...spawn }), z.strictObject({ ...update, ...worldText, message: message.optional() })]);

const catalog = [
  { className: 'point_script', create: 'create_point_entity', required: ['targetName', 'origin'], optional: [], update: [] },
  ...spawnClass.options.map(className => ({ className, create: 'create_entity', required: ['origin'],
    optional: ['targetName', 'angles', 'priority', 'enabled'], update: ['origin', 'angles', 'priority', 'enabled'] })),
  { className: 'point_worldtext', create: 'create_entity', required: ['origin', 'message'],
    optional: ['targetName', 'angles', 'fontSize', 'justifyHorizontal', 'justifyVertical'],
    update: ['origin', 'angles', 'message', 'fontSize', 'justifyHorizontal', 'justifyVertical'] }
];
export const catalogInput = z.strictObject({ className: z.string().optional() });
export async function entityCatalog({ className }: z.infer<typeof catalogInput>) {
  return { parent: 'root.world', coordinateSpace: 'local', delivery: 'candidate',
    classes: catalog.filter(c => className === undefined || c.className === className) };
}
