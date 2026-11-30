import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { mapPath, workspace, type Config } from './config.js';
import { queryMap, resolveCandidate } from './map-edit-input.js';
import { hashFile, noLinks } from './patches.js';
import { AppError, guid, mapQueryInput, patchVector, snapshot } from './schemas.js';
import { renderOverview } from './overview-svg.js';

const number = z.number().refine(n => Number.isFinite(Math.fround(n)), '坐标须为有限 float32');
const xy = z.array(number).length(2);
export const overviewInput = mapQueryInput.extend({ snapshotId: snapshot,
  zRange: z.object({ min: number, max: number }).strict().refine(v => v.min < v.max, 'min 必须小于 max').default({ min: -16, max: 128 }),
  area: z.object({ min: xy, max: xy }).strict().refine(v => v.min.every((n, i) => n < v.max[i]), 'min 必须逐轴小于 max').optional(),
  gridSize: z.number().min(16).max(4096).default(128),
  maxObjects: z.int().min(1).max(2000).default(2000),
  includeSky: z.boolean().default(false), allEntities: z.boolean().default(false),
  labels: z.enum(['key', 'all', 'none']).default('all'),
});
const item = z.object({ objectId: guid, parentId: guid, instancePath: z.array(guid), kind: z.string(),
  className: z.string().nullable(), targetName: z.string().nullable(), worldOrigin: patchVector.nullable(), forward: patchVector.nullable(),
  bounds: z.array(patchVector).length(2).nullable(), representation: z.enum(['faces', 'bounds', 'origin']), issue: z.string().nullable(),
  faces: z.array(z.object({ faceId: z.int(), material: z.string(), points: z.array(patchVector) })),
});
export const overviewData = z.object({ snapshotId: snapshot, objects: z.array(item).max(2000), eligible: z.int(),
  truncated: z.boolean(), skyFacesSkipped: z.int(), outsideHeight: z.int(), issues: z.record(z.string(), z.int()),
  pointCount: z.int(), coordinateSpace: z.literal('world'), evidence: z.literal('editor_structure_only') });
export type OverviewData = z.infer<typeof overviewData>;
export type OverviewInput = z.infer<typeof overviewInput>;

export async function createOverview(config: Config, input: OverviewInput) {
  const data = await queryMap(config, 'overview', input, { ...input, spatial: {} }, overviewData);
  const source = input.candidatePlanId
    ? (await resolveCandidate(config, { ...input, planId: input.candidatePlanId })).candidatePath
    : await mapPath(config, input.projectId, input.mapId);
  if (await hashFile(source) !== data.snapshotId) throw new AppError('MAP_CHANGED', '生成概览期间输入已变化，请重新查询快照。');
  const reportId = randomUUID(), directory = path.join(workspace, '.local/overview', reportId);
  const rendered = renderOverview(data, input);
  await noLinks(directory);
  await mkdir(directory, { recursive: true });
  const svgPath = path.join(directory, 'overview.svg'), jsonPath = path.join(directory, 'overview.json');
  const limitations = [
    '编辑器结构的 XY 俯视投影，+X 向右、+Y 向上，单位为 Hammer；不是游戏雷达。',
    '高度范围裁剪网格面；不推断封闭体积、遮挡、碰撞或可达性。窗口在不同高度范围下呈现不同轮廓。',
    '虚线只表示包围盒近似；模型与 SmartProp 缺少几何时仅标原点。未知项和截断均在报告中列明。',
    '同图实例按编辑器世界摆放展开；不求值外部 prefab、SmartProp 或运行时 parentname。',
  ];
  const report = { reportId, ...input, ...data, sourcePath: source, bounds: rendered.bounds,
    effectiveGridSize: rendered.gridSize, hiddenLabels: rendered.hiddenLabels, objects: rendered.objects, limitations };
  await writeFile(jsonPath, JSON.stringify(report, null, 2), { flag: 'wx' });
  await writeFile(svgPath, rendered.svg, { flag: 'wx' });
  return { reportId, projectId: input.projectId, mapId: input.mapId, snapshotId: data.snapshotId,
    ...(input.candidatePlanId ? { candidatePlanId: input.candidatePlanId } : {}), zRange: input.zRange,
    objectCount: data.objects.length, eligible: data.eligible, truncated: data.truncated,
    issues: data.issues, skyFacesSkipped: data.skyFacesSkipped, bounds: rendered.bounds,
    effectiveGridSize: rendered.gridSize, hiddenLabels: rendered.hiddenLabels,
    artifacts: { svg: { path: svgPath, sha256: await hashFile(svgPath) }, json: { path: jsonPath, sha256: await hashFile(jsonPath) } },
    examples: rendered.objects.filter(o => o.kind === 'entity').slice(0, 12).map(o => ({ label: o.label, objectId: o.objectId,
      instancePath: o.instancePath, className: o.className, worldOrigin: o.worldOrigin, representation: o.representation })),
    limitations };
}
