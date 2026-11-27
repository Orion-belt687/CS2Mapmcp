import { z } from 'zod';
import { editInput } from './map-edit-records.js';
import { batchOperation } from './batch-edits.js';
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

export function editCatalog({ operationType, className }: z.infer<typeof editCatalogInput>) {
  const direct = leaves(editInput.shape.operation);
  const steps = batchOperation.shape.steps.element.options.flatMap(step => leaves(step.shape.operation));
  const entries = [
    ...direct.map(schema => ({ schema, at: 'operation' })),
    ...steps.map(schema => ({ schema, at: 'operation.steps[].operation' })),
  ];
  const operations = new Set<string>(), classes = new Set<string>();
  const variants = [];
  for (const { schema, at } of entries) {
    const type = schema.shape.type.value as string;
    operations.add(type);
    if (operationType !== type) continue;
    const field = schema.shape.className;
    const names: string[] = field instanceof z.ZodEnum ? field.options : field ? [field.value] : [];
    for (const name of names) classes.add(name);
    if (names.length && !className || className && !names.includes(className)) continue;
    if (schema === batchOperation) {
      variants.push({ at, wrapper: { type: 'compose', steps: [{ operation: '<选择一种子操作>' }] } });
    } else {
      variants.push({ at, parameters: z.toJSONSchema(schema, { io: 'input' }) });
    }
  }
  return operationType ? { operationType, classes: [...classes].sort(), variants,
    ...(operationType === 'place_smartprop' ? { assets: smartPropAssets, kits: smartPropKits } : {}) }
    : { operations: [...operations].sort() };
}
