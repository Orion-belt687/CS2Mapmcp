import path from 'node:path';
import { z } from 'zod';
import { id, guid } from './schemas.js';

export const buildRelative = z.string().min(1).max(512).refine(s => !path.isAbsolute(s) &&
  !/[\x00-\x1f:]/.test(s) && !s.replaceAll('\\', '/').split('/').some(v => ['..', '.git', '.local'].includes(v.toLowerCase())));
export const buildTask = z.object({ taskId: id, kind: z.enum(['script_bundle', 'valve_resource', 'valve_map']),
  mapId: id.optional(), executable: z.string().min(1).refine(s => s === 'node' || path.isAbsolute(s)),
  args: z.array(z.string().max(2048)).max(64), versionArgs: z.array(z.string().max(512)).min(1).max(8).default(['--version']),
  inputs: z.array(buildRelative).min(1).max(128), workingDirectory: buildRelative.default('.'),
  outputDirectory: buildRelative.refine(s => s !== '.'),
  artifacts: z.array(buildRelative).min(1).max(128),
  timeoutMs: z.number().int().min(100).max(600000).default(120000),
  enabled: z.boolean().default(false)
}).strict();
export type BuildTask = z.infer<typeof buildTask>;
export const buildStartInput = z.object({ projectId: id, taskId: id,
  mapCandidate: z.object({ mapId: id, planId: guid }).strict().optional(),
  candidatePlanId: guid.optional(), candidateBatchId: guid.optional() }).strict();
export const buildStatusInput = z.object({ projectId: id, buildId: guid }).strict();
