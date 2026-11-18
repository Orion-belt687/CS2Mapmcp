import { z } from 'zod';
import { patchVector } from './schemas.js';
import { createEnvironmentVolume } from './environment.js';

const name = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const event = z.string().regex(/^[A-Za-z0-9_.-]{1,160}$/);
const base = { type: z.literal('create_entity'), coordinateSpace: z.literal('local'),
  origin: patchVector, targetName: name.optional() };
const point = { ...base, angles: patchVector.optional() };
const simpleClasses = z.enum(['info_target', 'info_player_start', 'point_nav_walkable', 'logic_auto']);
const rgb = z.int().min(0).max(255);
export const commonTypes = [
  z.strictObject({ ...point, className: simpleClasses }),
  z.strictObject({ ...base, className: z.literal('cs_minimap_boundary') }).omit({ targetName: true }),
  z.strictObject({ ...point, className: z.literal('env_hudhint'), message: z.string().min(1).max(512).regex(/^[^\u0000\uD800-\uDFFF]+$/u) }),
  z.strictObject({ ...point, className: z.literal('point_soundevent'), soundName: event, startOnSpawn: z.boolean().optional() }),
  z.strictObject({ ...point, className: z.literal('env_soundscape'), soundscape: event, radius: z.number().positive().max(32768).optional() }),
  z.strictObject({ ...point, className: z.literal('light_omni2'), lumens: z.number().min(0).max(4000).optional(),
    range: z.number().min(2).max(32768).optional(), color: z.array(rgb).length(3).optional() })
] as const;
const box = { ...base, size: patchVector.refine(v => v.every(n => n >= 0.125 && n <= 32768), '尺寸须在 0.125–32768 Hammer 单位内') };
export const buttonFields = { spawnflags: z.int().nonnegative().optional(), movedir: patchVector.optional(),
  speed: z.number().positive().max(32768).optional(), lip: z.number().min(0).max(32768).optional(),
  wait: z.number().min(0).max(3600).optional() };
export const volumeTypes = [
  z.strictObject({ ...box, className: z.literal('func_button'), ...buttonFields,
    material: z.literal('materials/tools/toolsinvisible.vmat').optional() }),
  z.strictObject({ ...box, className: z.enum(['trigger_multiple', 'func_brush']) }),
  z.strictObject({ ...box, className: z.literal('trigger_hurt'), damage: z.int().min(0).max(10000).optional() }),
  z.strictObject({ ...box, className: z.literal('func_buyzone'), team: z.union([z.literal(2), z.literal(3)]) }),
  z.strictObject({ ...box, className: z.literal('func_bomb_target'), site: z.enum(['A', 'B']) })
] as const;
export const createBox = z.union([createEnvironmentVolume, z.discriminatedUnion('className', volumeTypes)]);

export function extendedCatalog() {
  return [...commonTypes, ...volumeTypes].flatMap(schema => {
    const fields = Object.entries(schema.shape).filter(([k]) => !['className','coordinateSpace','type'].includes(k));
    const cls = schema.shape.className;
    const names = cls instanceof z.ZodEnum ? cls.options : [cls.value];
    return names.map(className => ({ className, create: 'create_entity',
      required: fields.filter(([,v]) => !v.safeParse(undefined).success).map(([k]) => k),
      optional: fields.filter(([,v]) => v.safeParse(undefined).success).map(([k]) => k), update: [] }));
  });
}
