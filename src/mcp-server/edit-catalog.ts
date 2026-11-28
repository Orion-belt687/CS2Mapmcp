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
      variants.push({ at, parameters: z.toJSONSchema(schema, { io: 'input' }),
        ...('aliasAllowed' in entry ? { aliasAllowed: entry.aliasAllowed } : {}) });
    }
  }
  return operationType ? { operationType, classes: [...classes].sort(), variants,
    ...(operationType === 'place_smartprop' ? { assets: smartPropAssets, kits: smartPropKits } : {}) }
    : { operations: [...operations].sort() };
}
