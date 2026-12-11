import { z } from 'zod';
import definitions from '../MapAdapter/EnvironmentFields.json' with { type: 'json' };
import { guid, patchVector } from './schemas.js';

type Field = { type: string; default: unknown; min?: number; max?: number; values?: number[] };
export const environmentFields: Record<string, Record<string, Field>> = definitions;
const classes = Object.keys(definitions) as [keyof typeof definitions, ...(keyof typeof definitions)[]];
const resource = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/;
function fieldSchema(field: Field): z.ZodType {
  switch (field.type) {
    case 'boolean': return z.boolean();
    case 'color': return z.tuple([z.int().min(0).max(255), z.int().min(0).max(255), z.int().min(0).max(255)]);
    case 'vector': return z.array(z.number().min(field.min!).max(field.max!)).length(3);
    case 'enum': return z.number().refine(value => field.values!.includes(value), '值不在该字段枚举内');
    case 'number': return z.number().min(field.min!).max(field.max!);
    case 'skyReference': return z.string().max(128).regex(/^(?:[A-Za-z0-9_-]+)?$/);
    case 'material': return z.string().max(256).refine(value => value === '' ||
      value.startsWith('materials/') && value.endsWith('.vmat') && resource.test(value.slice(0, -5)), '需要规范材质资源名');
    case 'postprocessing': return z.string().max(256).refine(value => value === '' ||
      value.endsWith('.vpost') && resource.test(value.slice(0, -6)), '需要规范 .vpost 资源名');
    default: throw new Error('未知环境字段类型');
  }
}
const settings = z.record(z.string(), z.unknown());
const create = z.strictObject({ type: z.literal('create_entity'), className: z.enum(classes.filter(c => c !== 'light_omni2' && c !== 'post_processing_volume')),
  coordinateSpace: z.literal('local'), origin: patchVector, angles: patchVector.optional(),
  targetName: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(), settings });
const update = z.strictObject({ type: z.literal('update_entity'), className: z.enum(classes), entityId: guid,
  coordinateSpace: z.literal('local'), origin: patchVector.optional(), angles: patchVector.optional(), settings });
function validate(value: { className: string; settings: Record<string, unknown> }, ctx: z.RefinementCtx) {
  for (const [name, setting] of Object.entries(value.settings)) {
    const field = environmentFields[value.className]?.[name];
    if (!field || !fieldSchema(field).safeParse(setting).success)
      ctx.addIssue({ code: 'custom', path: ['settings', name], message: '未知环境字段或值超出目录范围' });
  }
}
export const createEnvironment = create.superRefine(validate);
export const updateEnvironment = update.superRefine(validate);
export const createEnvironmentVolume = z.strictObject({ ...create.shape, className: z.literal('post_processing_volume'),
  size: patchVector.refine(parts => parts.every(n => n >= .125 && n <= 32768)) }).superRefine(validate);
export function environmentCatalog() {
  return classes.map(className => ({ className, create: 'create_entity',
    required: className === 'light_omni2' ? ['origin'] : className === 'post_processing_volume' ? ['origin', 'size', 'settings'] : ['origin', 'settings'],
    optional: className === 'light_omni2' ? ['angles', 'targetName', 'lumens', 'range', 'color'] : ['angles', 'targetName'], update: ['origin', 'angles', 'settings'],
    settings: environmentFields[className], limitations: ['world 直属实体', '数值范围为首版编辑范围', 'Hammer、编译及游戏状态见实现记录'] }));
}
export function environmentResourceNames(operation: unknown): string[] {
  const op = operation as { type?: string; className?: string; settings?: Record<string, unknown>; steps?: { operation: unknown }[] };
  if (op.type === 'compose') return [...new Set(op.steps!.flatMap(step => 'operation' in step ? environmentResourceNames(step.operation) : []))];
  if (!op.settings || !op.className || !environmentFields[op.className]) return [];
  const fields = environmentFields[op.className];
  const values = op.type === 'create_entity' ? { ...Object.fromEntries(Object.entries(fields).map(([k,v]) => [k,v.default])), ...op.settings } : op.settings;
  return Object.entries(values).filter(([key,value]) => ['material','postprocessing'].includes(fields[key]?.type) && typeof value === 'string' && value !== '').map(([,value]) => value as string);
}
