import { z } from 'zod';
import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { SourceMap, type SourceMapPayload } from 'node:module';
import { AppError } from './schemas.js';
import type { Config } from './config.js';
import { within, digest } from './script-project-fs.js';
import { readTextBytes } from './text-files.js';
import { noLinks } from './patches.js';
import { decodeLog, redactLog, isChat } from './log-analysis.js';

import { type Profile } from './log-profile-schemas.js';
type Parsed = Pick<ReturnType<typeof import('./log-analysis.js').analyzeLogText>, 'decoding' | 'events'>;
const mapSchema = z.object({ version: z.literal(3), file: z.string().optional(), sourceRoot: z.string().default(''),
  sources: z.array(z.string().max(512)).max(64), names: z.array(z.string().max(512)).max(10000).default([]),
  sourcesContent: z.array(z.string().nullable()).max(64).optional(), mappings: z.string().max(256 * 1024),
  x_google_ignoreList: z.array(z.number().int().nonnegative()).max(64).optional(), ignoreList: z.array(z.number().int().nonnegative()).max(64).optional()
}).strict();

export async function enrichLog(p: Config['projects'][number], profileId: string | undefined, bytes: Buffer, parsed: Parsed) {
  if (!profileId) return { profile: null, phaseEvidence: null, bundleEvidence: [], events: parsed.events };
  const profile = p.logProfiles.find(v => v.profileId === profileId);
  if (!profile) throw new AppError('LOG_PROFILE_NOT_FOUND', '日志分析 profile 未登记。');
  const materialRoot = profile.materialRoot ?? p.rootPath;
  const { lines } = decodeLog(bytes), omitted = new Set(parsed.decoding.omittedLineNumbers);
  const observations = profile.phases.map(phase => {
    let count = 0; let firstLine: number | null = null, lastLine: number | null = null;
    for (let i = 0; i < lines.length; i++) if (!omitted.has(i + 1) && !isChat(lines[i]) && lines[i].includes(phase.marker)) {
      count++; firstLine ??= i + 1; lastLine = i + 1;
    }
    return { phaseId: phase.phaseId, status: count ? 'observed' : 'not_observed', count, firstLine, lastLine };
  });
  const phaseEvidence = { observations, firstObservedOrder: observations.filter(v => v.firstLine !== null)
    .sort((a, b) => a.firstLine! - b.firstLine!).map(v => v.phaseId),
    interpretation: 'literal_markers_in_archive_not_execution_or_success_proof',
    missingMeans: 'not_observed_not_failed', chronology: 'line_order_in_this_log_only_no_cross_log_clock_alignment',
    coverage: parsed.decoding.status };
  let total = 0;
  const cache = new Map<string, Buffer>();
  async function readPinned(input: Profile['bundles'][number]['product']) {
    await noLinks(materialRoot);
    const root = await realpath(materialRoot);
    const requested = path.resolve(root, input.path);
    if (!within(root, requested)) throw new AppError('PATH_NOT_ALLOWED', '日志关联材料越过项目根目录。');
    await noLinks(requested);
    const actual = await realpath(requested);
    if (!within(root, actual)) throw new AppError('PATH_NOT_ALLOWED', '日志关联材料真实路径越界。');
    let b = cache.get(actual);
    if (!b) {
      b = await readTextBytes(actual, 8 * 1024 * 1024); total += b.length;
      if (total > 16 * 1024 * 1024) throw new AppError('LOG_ASSOCIATION_LIMIT', '关联材料总量超过 16 MiB。');
      cache.set(actual, b);
    }
    if (digest(b) !== input.sha256) throw new AppError('LOG_ARTIFACT_CHANGED', '产物、source map 或源码哈希与登记不符。');
    return b;
  }
  const bundleEvidence: { bundleId: string; status: string; code?: string; productSha256: string; sourceMapSha256: string }[] = [];
  const loaded: { bundle: Profile['bundles'][number]; map: SourceMap; sourceLines: Map<string, string[]>; productLines: string[] }[] = [];
  for (const bundle of profile.bundles) {
    try {
      const product = await readPinned(bundle.product), mapBytes = await readPinned(bundle.sourceMap);
      const data = mapSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(mapBytes)));
      if ([...(data.ignoreList ?? []), ...(data.x_google_ignoreList ?? [])].some(i => i >= data.sources.length))
        throw new AppError('LOG_SOURCE_MAP_INVALID', 'source map ignoreList 索引越界。');
      // An explicit source key is an opaque map identifier, never a filesystem path to follow.
      if (data.sourceRoot || data.sources.length !== new Set(data.sources).size || !/^[A-Za-z0-9+/;,]*$/.test(data.mappings))
        throw new AppError('LOG_SOURCE_MAP_UNSUPPORTED', '只支持无 sourceRoot 的普通 v3 source map，sources 必须唯一。');
      const sourceLines = new Map<string, string[]>();
      for (const source of bundle.sources) {
        const index = data.sources.indexOf(source.mapSource);
        if (index < 0) throw new AppError('LOG_SOURCE_MAP_INVALID', '登记的源码键不存在于 source map。');
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await readPinned(source));
        if (data.sourcesContent?.[index] != null && data.sourcesContent[index] !== text)
          throw new AppError('LOG_SOURCE_MAP_INVALID', 'sourcesContent 与登记源码不一致。');
        sourceLines.set(source.mapSource, text.split(/\r\n|\n|\r/));
      }
      loaded.push({ bundle, map: new SourceMap(data as SourceMapPayload), sourceLines,
        productLines: new TextDecoder('utf-8', { fatal: true }).decode(product).split(/\r\n|\n|\r/) });
      bundleEvidence.push({ bundleId: bundle.bundleId, status: 'local_hashes_verified_runtime_identity_unknown', productSha256: bundle.product.sha256, sourceMapSha256: bundle.sourceMap.sha256 });
    } catch (e) {
      bundleEvidence.push({ bundleId: bundle.bundleId, status: 'unavailable', code: e instanceof AppError ? e.code : 'LOG_ASSOCIATION_INVALID', productSha256: bundle.product.sha256, sourceMapSha256: bundle.sourceMap.sha256 });
    }
  }
  const events = parsed.events.map(event => ({ ...event, candidates: event.candidates.map(candidate => {
    const sourceMappings = [];
    for (const { bundle, map, sourceLines, productLines } of loaded) {
      if (candidate.kind !== 'script_location' || candidate.path !== bundle.logPath || !candidate.line || !candidate.column) continue;
      if (!Number.isSafeInteger(candidate.line) || !Number.isSafeInteger(candidate.column) ||
          candidate.line > productLines.length || candidate.column > productLines[candidate.line - 1].length + 1) continue;
      const entry = map.findEntry(candidate.line - 1, candidate.column - 1);
      // Node may return a segment on an earlier line: it is not a mapping for this call site.
      if (!('originalSource' in entry) || entry.generatedLine !== candidate.line - 1) continue;
      const source = bundle.sources.find(s => s.mapSource === entry.originalSource), text = sourceLines.get(entry.originalSource);
      if (!source || !text || !Number.isInteger(entry.originalLine) || !Number.isInteger(entry.originalColumn) || entry.originalLine < 0 ||
          entry.originalLine >= text.length || entry.originalColumn < 0 || entry.originalColumn > text[entry.originalLine].length) continue;
      sourceMappings.push({ bundleId: bundle.bundleId, path: redactLog(source.path), line: entry.originalLine + 1, column: entry.originalColumn + 1,
        generatedSegment: { line: entry.generatedLine + 1, column: entry.generatedColumn + 1 },
        sourceSha256: source.sha256, resolution: 'source_map_candidate_runtime_identity_unknown',
        basis: 'exact_log_path_and_pinned_local_product_map_source_hashes', precision: 'source_map_segment_start' });
    }
    return { ...candidate, reason: sourceMappings.length ? '已按登记的本地 source map 关联源码候选；当次游戏加载身份仍未知。' : candidate.reason, sourceMappings };
  }) }));
  const association = p.analysisProfiles.find(v => v.profileId === profile.analysisProfileId);
  return { profile: { profileId, materialRootKind: profile.materialRoot ? 'registered_secondary_root' : 'project_root', association: association ? { analysisProfileId: association.profileId, mapId: association.mapId,
    scriptProjectId: association.scriptProjectId, scriptEntityName: redactLog(association.scriptEntityName), basis: 'configured_not_runtime_verified' } : null },
    phaseEvidence, bundleEvidence, events };
}
