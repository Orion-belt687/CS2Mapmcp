import { z } from 'zod';
import { guid, id, patchVector } from './schemas.js';
import { modelPath, propClass } from './model-schemas.js';
import { project, type Config } from './config.js';
import { buttonFields, commonTypes, extendedCatalog, soundEntityUpdates } from './extended-points.js';
import { createEnvironment, updateEnvironment, environmentCatalog } from './environment.js';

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
export const createEntity = z.union([createEnvironment, z.discriminatedUnion('className', [
  z.strictObject({ ...create, ...spawn }), z.strictObject({ ...create, ...worldText, message }), ...commonTypes])]);
export const placeModel = z.discriminatedUnion('className', [
  z.strictObject({ ...create, className: z.literal('prop_static'), model: modelPath.describe('用 map_entity_catalog 查已登记模型。也可从 asset_search 选择可定位到唯一已登记来源的静态模型。') }).omit({ targetName: true }),
  z.strictObject({ ...create, className: z.literal('prop_dynamic'), scale: z.number().min(0.125).max(8).optional(), model: modelPath.describe('模型须针对该实体类登记，用 map_entity_catalog 核对。') }),
  z.strictObject({ ...create, className: z.literal('prop_physics_multiplayer'), model: modelPath.describe('模型须针对该实体类登记，用 map_entity_catalog 核对。'),
    allowSharedName: z.literal(true).optional() }).refine(v => !v.allowSharedName || !!v.targetName, '同名组需要 targetName')]);
const dynamicUpdate = { solid: z.union([z.literal(0), z.literal(6)]).optional(),
  parentButtonId: guid.optional(), parentMoverId: guid.optional() };
const soundUpdates = soundEntityUpdates(guid);
export const updateEntity = z.union([updateEnvironment, z.discriminatedUnion('className', [
  z.strictObject({ ...update, className: z.literal('prop_dynamic'), ...dynamicUpdate }),
  z.strictObject({ type: update.type, coordinateSpace: update.coordinateSpace, entityId: guid, className: z.literal('func_button'), ...buttonFields }),
  z.strictObject({ ...update, ...spawn }), z.strictObject({ ...update, ...worldText, message: message.optional() }),
  ...soundUpdates])]);

const catalog = [
  ...extendedCatalog().filter(c => c.className !== 'light_omni2'), ...environmentCatalog(),
  { className: 'point_script', create: 'create_point_entity', required: ['targetName', 'origin'], optional: [], update: [] },
  ...spawnClass.options.map(className => ({ className, create: 'create_entity', required: ['origin'],
    optional: ['targetName', 'angles', 'priority', 'enabled'], update: ['origin', 'angles', 'priority', 'enabled'] })),
  { className: 'point_worldtext', create: 'create_entity', required: ['origin', 'message'],
    optional: ['targetName', 'angles', 'fontSize', 'justifyHorizontal', 'justifyVertical'],
    update: ['origin', 'angles', 'message', 'fontSize', 'justifyHorizontal', 'justifyVertical'] },
  ...propClass.options.map(className => ({ className, create: 'create_entity', required: ['origin', 'model'],
    optional: className === 'prop_static' ? ['angles'] : className === 'prop_dynamic' ? ['angles', 'targetName', 'scale'] : ['angles', 'targetName', 'allowSharedName'], update: [] }))
];
export const catalogInput = z.strictObject({ className: z.string().optional(), projectId: id.optional() });
export async function entityCatalog(config: Config, { className, projectId }: z.infer<typeof catalogInput>) {
  const models = projectId ? project(config, projectId).modelAssets ?? [] : [];
  const soundFields = new Map<string, string[]>(soundUpdates.flatMap(schema => {
    const cls = schema.shape.className;
    const names = cls instanceof z.ZodEnum ? cls.options : [cls.value];
    const fields = Object.keys(schema.shape).filter(key => !['type', 'className', 'entityId', 'coordinateSpace'].includes(key));
    return names.map(name => [name, fields] as const);
  }));
  const classes = catalog.map(c => {
    const fields = soundFields.get(c.className);
    if (fields) return { ...c, update: fields };
    if (c.className === 'func_button') return { ...c, required: ['origin'],
      optional: [...c.optional, 'size', 'yaw'], defaultAssembly: '省略 size 并填写 targetName，生成急停按钮头、底座和隐形 func_button。显式传 size 创建普通刷体。',
      update: Object.keys(buttonFields) };
    if (c.className === 'prop_dynamic') return { ...c, update: ['origin', 'angles', ...Object.keys(dynamicUpdate)] };
    return c;
  });
  return { parent: 'root.world', coordinateSpace: 'local', delivery: 'candidate', sourceTransactions: ['commit', 'restore'],
    models: models.filter(m => !className || m.classes.some(cls => cls === className)).map(({ model, classes }) => ({ model, classes })),
    classes: classes.filter(c => className === undefined || c.className === className) };
}
