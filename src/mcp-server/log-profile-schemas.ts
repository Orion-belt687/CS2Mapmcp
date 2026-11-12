import { z } from 'zod';
import path from 'node:path';
import { id, snapshot, AppError } from './schemas.js';
const relative = z.string().min(1).max(512).refine(s => !/^(?:[\\/]|[a-z]:)/i.test(s) && !s.includes(':') && !s.split(/[\\/]/).includes('..'));
const pinned = z.object({ path: relative, sha256: snapshot }).strict();
export const logProfile = z.object({ profileId: id, analysisProfileId: id.optional(),
  materialRoot: z.string().refine(s => path.isAbsolute(s) && !/^(?:\\\\|\/\/)/.test(s)).optional(),
  phases: z.array(z.object({ phaseId: id, marker: z.string().min(1).max(128) }).strict()).max(32).default([]),
  bundles: z.array(z.object({ bundleId: id, logPath: relative, product: pinned, sourceMap: pinned,
    sources: z.array(pinned.extend({ mapSource: z.string().min(1).max(512) }).strict()).min(1).max(64) }).strict()).max(8).default([])
}).strict();
export type Profile = z.infer<typeof logProfile>;

export function validateLogProfiles(profiles: Profile[]) {
  for (const p of profiles) {
    for (const values of [p.phases.map(v => v.phaseId), p.phases.map(v => v.marker), p.bundles.map(v => v.bundleId), p.bundles.map(v => v.logPath)])
      if (new Set(values).size !== values.length) throw new AppError('CONFIG_INVALID', '日志 profile 的阶段、标记或产物重复。');
    if (p.bundles.some(b => new Set(b.sources.map(s => s.mapSource)).size !== b.sources.length))
      throw new AppError('CONFIG_INVALID', 'source map 的源码键重复。');
  }
}
