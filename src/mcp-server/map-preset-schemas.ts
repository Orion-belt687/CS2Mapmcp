import path from 'node:path';
import { z } from 'zod';
import { buildTask } from './build-schemas.js';
import { id, snapshot } from './schemas.js';

const material = z.string().max(256).regex(/^materials\/(?:[\w-]+\/)*[\w-]+\.vmat$/);
// Only compiled game resources, kept at their registered logical resource path.
export const extraArtifact = z.strictObject({ taskId: id,
  artifact: z.string().max(512).regex(/^(?:[a-z0-9_-]+\/)+[a-z0-9_.-]+\.(?:v[a-z0-9]+_c|vpk)$/i) });
export const deploymentTarget = z.strictObject({ mapId: id, gameAddonRoot: z.string().refine(path.isAbsolute), mapTaskId: id,
  scriptTaskId: id.optional(), scriptArtifact: z.string().regex(/^maps\/scripts\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.vjs_c$/i).optional(),
  extraArtifacts: z.array(extraArtifact).max(31).optional(),
}).refine(value => Boolean(value.scriptTaskId) === Boolean(value.scriptArtifact), '脚本任务与脚本产物须同时登记')
  .refine(value => 1 + (value.scriptTaskId ? 1 : 0) + (value.extraArtifacts?.length ?? 0) <= 32, '每次部署最多 32 项产物');
const taskTemplate = buildTask.omit({ taskId: true, mapId: true });
export const mapPreset = z.strictObject({ presetId: id, description: z.string().min(1), templateId: id,
  starter: z.strictObject({ kind: z.literal('outdoor_day'), skyMaterial: material,
    boundaryMaterial: material.default('materials/tools/toolsskybox.vmat'),
    groundMaterial: material.default('materials/dev/reflectivity_30.vmat'),
    size: z.array(z.number().min(512).max(4096)).length(3).default([1024, 1024, 512]),
    fog: z.enum(['off', 'light']).default('light'),
  }).optional(),
  mapBuild: taskTemplate.refine(value => value.kind === 'valve_map', '新图构建须为 valve_map'),
  gameAddonRoot: z.string().refine(path.isAbsolute),
  scriptBuild: taskTemplate.refine(value => value.kind === 'valve_resource', '脚本构建须为 valve_resource').optional(),
  extraArtifacts: z.array(extraArtifact).max(30).optional(),
});
export const presetSelection = z.strictObject({ presetId: id, snapshotId: snapshot, script: z.boolean() });
export type MapPreset = z.infer<typeof mapPreset>;
