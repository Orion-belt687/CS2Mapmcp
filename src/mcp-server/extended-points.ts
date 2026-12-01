import { z } from 'zod';
import { patchVector } from './schemas.js';
import { createEnvironmentVolume } from './environment.js';

const name = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const event = z.string().regex(/^[A-Za-z0-9_.-]{1,160}$/);
const soundRadius = z.number().positive().max(32768);
const soundscapeRadius = z.union([z.literal(-1), soundRadius]);
const base = { type: z.literal('create_entity'), coordinateSpace: z.literal('local'),
  origin: patchVector, targetName: name.optional() };
const point = { ...base, angles: patchVector.optional() };
const simpleClasses = z.enum(['info_target', 'info_player_start', 'point_nav_walkable', 'logic_auto']);
const rgb = z.int().min(0).max(255);
const soundPoint = z.enum(['point_soundevent', 'snd_event_point']);
const soundBox = z.enum(['snd_event_alignedbox', 'snd_event_orientedbox']);
const soundscapeClass = z.enum(['env_soundscape', 'snd_soundscape', 'env_soundscape_triggerable', 'snd_soundscape_triggerable']);
const playback = { startOnSpawn: z.boolean().optional(), stopOnNew: z.boolean().optional(),
  sourceEntityName: z.union([name, z.literal('')]).optional() };
const scene = { soundscape: event.optional(), soundEvent: event.optional(), radius: soundscapeRadius.optional() };
function oneScene(value: { soundscape?: string; soundEvent?: string }) {
  return value.soundscape === undefined || value.soundEvent === undefined;
}
const bounds = { boxMins: patchVector, boxMaxs: patchVector };
function orderedBounds(value: { boxMins?: number[]; boxMaxs?: number[] }) {
  const { boxMins, boxMaxs } = value;
  return boxMins === undefined ? boxMaxs === undefined : boxMaxs !== undefined && boxMins.every((n, i) => n < boxMaxs[i]);
}
export const moveSounds = { startSound: z.union([event, z.literal('')]).optional(),
  stopSound: z.union([event, z.literal('')]).optional() };
export function soundEntityUpdates<T extends z.ZodType>(entityId: T) {
  const update = { type: z.literal('update_entity'), coordinateSpace: z.literal('local'), entityId };
  const updatePoint = { ...update, origin: patchVector.optional(), angles: patchVector.optional() };
  const emitter = { ...updatePoint, ...playback, soundName: event.optional() };
  return [
    z.strictObject({ ...emitter, className: soundPoint }),
    z.strictObject({ ...emitter, className: z.literal('snd_event_sphere'), radius: soundRadius.optional() }),
    z.strictObject({ ...emitter, className: soundBox, boxMins: bounds.boxMins.optional(), boxMaxs: bounds.boxMaxs.optional() }).refine(orderedBounds),
    z.strictObject({ ...updatePoint, className: soundscapeClass, ...scene }).refine(oneScene),
    z.strictObject({ ...update, className: z.literal('trigger_soundscape'), soundscapeTarget: name }),
    z.strictObject({ ...update, className: z.literal('func_movelinear'), ...moveSounds }),
  ] as const;
}
export const commonTypes = [
  z.strictObject({ ...point, className: simpleClasses }),
  z.strictObject({ ...base, className: z.literal('cs_minimap_boundary') }).omit({ targetName: true }),
  z.strictObject({ ...point, className: z.literal('env_hudhint'), message: z.string().min(1).max(512).regex(/^[^\u0000\uD800-\uDFFF]+$/u) }),
  z.strictObject({ ...point, className: soundPoint, soundName: event, ...playback }),
  z.strictObject({ ...point, className: z.literal('snd_event_sphere'), soundName: event, ...playback, radius: soundRadius }),
  z.strictObject({ ...point, className: soundBox, soundName: event, ...playback, ...bounds }).refine(orderedBounds),
  z.strictObject({ ...point, className: soundscapeClass, ...scene })
    .refine(value => oneScene(value) && !!(value.soundscape ?? value.soundEvent), '需要且只能指定一个声景名或声音事件名'),
  z.strictObject({ ...point, className: z.literal('light_omni2'), lumens: z.number().min(0).max(4000).optional(),
    range: z.number().min(2).max(32768).optional(), color: z.array(rgb).length(3).optional() })
] as const;
const box = { ...base, size: patchVector.refine(v => v.every(n => n >= 0.125 && n <= 32768), '尺寸须在 0.125–32768 Hammer 单位内') };
export const buttonFields = { spawnflags: z.int().nonnegative().optional(), movedir: patchVector.optional(),
  speed: z.number().positive().max(32768).optional(), lip: z.number().min(0).max(32768).optional(),
  wait: z.number().min(0).max(3600).optional() };
const emergencyButton = 'models/generic/conveyor_control_panel_01/conveyor_emergency_button_01';
export const defaultButton = z.strictObject({ ...base, className: z.literal('func_button'),
  targetName: name, yaw: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  wait: buttonFields.wait });

export function assembleDefaultButton(input: z.infer<typeof defaultButton>) {
  const { origin, targetName, yaw = 270, wait = 1 } = input;
  // Yaw faces the player. The press travels in the opposite direction.
  const offsets = { 0: [8, 0], 90: [0, 8], 180: [-8, 0], 270: [0, -8] };
  const [dx, dy] = offsets[yaw];
  const [x, y, z] = origin;
  const modelOrigin = [x - dx, y - dy, z];
  const model = { type: 'create_entity', coordinateSpace: 'local', className: 'prop_dynamic',
    origin: modelOrigin, angles: [0, yaw, 0], scale: 3 };
  return { type: 'compose', steps: [
    { alias: 'button', operation: { type: 'create_entity', coordinateSpace: 'local', className: 'func_button',
      origin, targetName, size: dx ? [16, 32, 32] : [32, 16, 32], wait,
      movedir: [0, (yaw + 180) % 360, 0], speed: 12, lip: 12, spawnflags: 17408,
      material: 'materials/tools/toolsinvisible.vmat' } },
    { alias: 'button_base', operation: { ...model, model: emergencyButton + '_base.vmdl' } },
    { alias: 'button_head', operation: { ...model, model: emergencyButton + '.vmdl' } },
    { operation: { type: 'update_entity', coordinateSpace: 'local', className: 'prop_dynamic',
      entityId: '@button_head', parentButtonId: '@button', solid: 6 } },
  ] };
}
export const volumeTypes = [
  z.strictObject({ ...box, className: z.literal('func_button'), ...buttonFields,
    material: z.literal('materials/tools/toolsinvisible.vmat').optional() }),
  z.strictObject({ ...box, className: z.literal('func_movelinear'), targetName: name,
    movedir: patchVector, speed: z.int().positive().max(32768), moveDistance: z.number().min(0.125).max(32768),
    startPosition: z.number().min(0).max(1).optional(), nonSolid: z.boolean().optional(), ...moveSounds }),
  z.strictObject({ ...box, className: z.literal('trigger_soundscape'), soundscapeTarget: name }),
  z.strictObject({ ...box, className: z.literal('trigger_multiple') }),
  z.strictObject({ ...box, className: z.literal('func_brush'), startDisabled: z.boolean().optional(),
    material: z.literal('materials/tools/toolsblockbullets_cs.vmat').optional() }),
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
