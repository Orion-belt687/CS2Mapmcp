import { z } from 'zod';
import { editInput } from './map-edit-records.js';
import { batchAlias, batchOperation, maxBatchSteps, minBatchSteps } from './batch-edits.js';
import { createEntity, placeModel } from './point-entities.js';
import { createBox } from './extended-points.js';
import { createWorldBox, createWorldWedge, createWorldFace, createStairs } from './world-geometry.js';
import { guid, patchVector } from './schemas.js';
import { smartPropAssets } from './smart-props.js';
import { smartPropKits } from './smart-prop-kits.js';

// Shared inputs get local JSON Schema references instead of being expanded at every use site.
for (const [id, schema] of Object.entries({ guid, patchVector, createEntity, placeModel, createBox,
  createWorldBox, createWorldWedge, createWorldFace, createStairs })) z.globalRegistry.add(schema, { id });

export const editCatalogInput = z.strictObject({
  operationType: z.string().min(1).optional(), className: z.string().min(1).optional(),
});

function leaves(schema: z.ZodType): z.ZodObject[] {
  if (schema instanceof z.ZodObject) return [schema];
  if (schema instanceof z.ZodUnion) return schema.options.flatMap(option => leaves(option as z.ZodType));
  return [];
}

const directAt = 'operation';
const stepAt = 'operation.steps[].operation';
const direct = leaves(editInput.shape.operation).map(schema => ({ schema, at: directAt }));
const steps = batchOperation.shape.steps.element.options.flatMap(step =>
  leaves(step.shape.operation).map(schema => ({ schema, at: stepAt, aliasAllowed: 'alias' in step.shape })));
const entries = [...direct, ...steps];
const directTypes = new Set(direct.map(({ schema }) => schema.shape.type.value as string));

const coordinateGuidance: Record<string, string> = {
  local: '坐标使用 local 局部源值，具体基准按操作字段解释。普通实体查询的 origin 是 local 源值；传 spatial={} 可同时取得 world.origin 实际摆放。',
  world: '坐标使用 world。用 spatial={} 查询对象或实例的 world.origin 实际摆放；空间范围筛选与 bounds 也使用 world。',
  mesh_local: '坐标使用 mesh_local。刷点与 map_inspect_mesh 返回的顶点使用相同网格局部坐标；世界摆放另用 spatial={} 查询。',
};
function operationGuidance(schema: z.ZodObject, type: string): string[] {
  const space = schema.shape.coordinateSpace;
  const guidance = space instanceof z.ZodLiteral && coordinateGuidance[String(space.value)]
    ? [coordinateGuidance[String(space.value)]] : [];
  if (type === 'create_world_box') guidance.push('origin 填长方体中心在 root.world 下的 local 位置。');
  if (type === 'create_entity' && space instanceof z.ZodLiteral && schema.shape.className instanceof z.ZodLiteral &&
    schema.shape.className.value === 'func_button' && !schema.shape.size) {
    guidance.push('省略 size 并填写 targetName，生成可动急停按钮头、固定底座和隐形刷体。yaw 是模型朝玩家的方位，默认 270。两件模型均须登记为 prop_dynamic。');
  }
  if (['create_world_box', 'create_world_wedge', 'create_stairs', 'create_mesh_group'].includes(type))
    guidance.push('建筑白模以玩家实际站立的地坪为标高基准。Hammer CT/T 站姿预览模型约 72 单位高；第一人称眼高与通行碰撞需分别验证。');
  if (['create_world_box', 'create_mesh_group'].includes(type))
    guidance.push('先按房间用途确定室内净尺寸、墙厚和出入口。未旋转的 world 直属盒体：墙底在地坪 Z 时，墙中心 Z=地坪 Z+墙高/2；地板顶在地坪 Z 时，地板中心 Z=地坪 Z-厚度/2。组内 parts 须先换算到组的局部坐标。先复读典型单间或门窗比例样本，再扩展建筑。');
  if (type === 'create_stairs')
    guidance.push('先确定上下平台的行走地坪标高及可用平面长度，再选择 stepCount、treadDepth 和总高差。复读计划的 foot、landing、totalRun、totalRise 与两端平台对齐情况；这些结构数据不证明实际通行碰撞。');
  if (type === 'cut_rectangular_opening')
    guidance.push('先区分门洞、通行窗和射击窗。按所选墙面核对净开口宽高、窗台相对站立地坪的高度及墙边余量；在同一候选上复读洞口和相邻地坪，射击视线与通行碰撞另行试玩确认。');
  return guidance;
}

function describeBatch() {
  const children = new Map<string, { operationType: string; at: string[]; aliasAllowed: boolean }>();
  for (const { schema, aliasAllowed } of steps) {
    const operationType = schema.shape.type.value as string;
    const previous = children.get(operationType);
    children.set(operationType, { operationType, at: directTypes.has(operationType) ? [directAt, stepAt] : [stepAt],
      aliasAllowed: aliasAllowed || Boolean(previous?.aliasAllowed) });
  }
  return {
    at: directAt,
    wrapper: { type: 'compose', steps: [{ operation: '<选择一种子操作>' }] },
    stepLimits: { min: minBatchSteps, max: maxBatchSteps },
    alias: {
      at: 'operation.steps[].alias',
      parameters: z.toJSONSchema(batchAlias, { io: 'input' }),
      reference: '@<alias>',
      rule: '同一批内别名不可重复。后续步骤只能在参数 schema 允许别名的字段引用之前创建的对象。',
    },
    childOperations: [...children.values()].sort((a, b) => a.operationType.localeCompare(b.operationType)),
  };
}

export function editCatalog({ operationType, className }: z.infer<typeof editCatalogInput>) {
  const operations = new Set<string>(), classes = new Set<string>();
  const variants = [];
  for (const entry of entries) {
    const { schema, at } = entry;
    const type = schema.shape.type.value as string;
    operations.add(type);
    if (operationType !== type) continue;
    const field = schema.shape.className;
    const names: string[] = field instanceof z.ZodEnum ? field.options : field ? [field.value] : [];
    for (const name of names) classes.add(name);
    if (names.length && !className || className && !names.includes(className)) continue;
    if (schema === batchOperation) {
      variants.push(describeBatch());
    } else {
      variants.push({ at, parameters: z.toJSONSchema(schema, { io: 'input' }), guidance: operationGuidance(schema, type),
        ...('aliasAllowed' in entry ? { aliasAllowed: entry.aliasAllowed } : {}) });
    }
  }
  return operationType ? { operationType, classes: [...classes].sort(), variants,
    ...(operationType === 'place_smartprop' ? { assets: smartPropAssets, kits: smartPropKits } : {}) }
    : { operations: [...operations].sort() };
}
