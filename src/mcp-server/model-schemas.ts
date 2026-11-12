import { z } from 'zod';
import path from 'node:path';

export const propClass = z.enum(['prop_static', 'prop_dynamic', 'prop_physics_multiplayer']);
export const modelPath = z.string().max(256).regex(/^models\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.vmdl$/);
const absolute = z.string().refine(path.isAbsolute);
export const modelRegistration = z.object({
  model: modelPath, classes: z.array(propClass).min(1),
  source: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('vpk'), directory: absolute.refine(p => /_dir\.vpk$/i.test(p)) }),
    z.strictObject({ kind: z.literal('addon'), gameAddonRoot: absolute })
  ])
}).strict();
