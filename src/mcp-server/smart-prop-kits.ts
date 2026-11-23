import { z } from 'zod';
import { AppError } from './schemas.js';
import { smartPropPath } from './model-schemas.js';
import { pathPoint } from './path-geometry.js';
import kitData from './SmartPropKits.json' with { type: 'json' };

const pair = z.tuple([z.number(), z.number()]);
const kitId = z.string().regex(/^[a-z0-9_]{1,64}$/);
const jointSchema = z.strictObject({ asset: smartPropPath, angleDegrees: z.number().gt(0).lt(180),
  pivot: pair, ports: z.tuple([pair, pair]) });
const kitList = z.array(z.strictObject({ id: kitId, lineAsset: smartPropPath, joints: z.array(jointSchema).min(1) }))
  .refine(entries => new Set(entries.map(kit => kit.id)).size === entries.length).parse(kitData);
const kits = new Map(kitList.map(kit => [kit.id, kit]));
export const smartPropKits = kitList;

export const kitRouteFit = z.strictObject({ kind: z.literal('kit_route'), kit: kitId,
  points: z.array(pathPoint).min(2).max(16) });

type Vec2 = [number, number];
type Joint = z.infer<typeof jointSchema>;
type PlacedJoint = { asset: string; yaw: number; origin: number[]; incoming: number[]; outgoing: number[]; reverse: boolean };
const epsilon = 1e-6;
const difference = (a: readonly number[], b: readonly number[]): Vec2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
const heading = (v: Vec2) => Math.atan2(v[1], v[0]);
const unsupported = (message: string) => new AppError('SMARTPROP_KIT_ROUTE_UNSUPPORTED', message);

function direction(v: Vec2): Vec2 {
  const length = Math.hypot(...v);
  if (length < 0.01) throw unsupported('套件路线包含重复或过近的点。');
  return [v[0] / length, v[1] / length];
}

function matchJoint(joint: Joint, point: number[], incoming: Vec2, outgoing: Vec2): PlacedJoint | undefined {
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(incoming, outgoing)))) * 180 / Math.PI;
  if (Math.abs(joint.angleDegrees - angle) > 0.001) return;
  // Ports are ordered in the travel direction of the native straight asset.
  for (const reverse of [false, true]) {
    const [enter, exit] = reverse ? [joint.ports[1], joint.ports[0]] : joint.ports;
    const localEnter = direction(difference(enter, joint.pivot));
    const localExit = direction(difference(exit, joint.pivot));
    const radians = heading([-incoming[0], -incoming[1]]) - heading(localEnter);
    const sin = Math.sin(radians), cos = Math.cos(radians);
    const rotate = ([x, y]: Vec2): Vec2 => [x * cos - y * sin, x * sin + y * cos];
    if (dot(rotate(localExit), outgoing) < 1 - epsilon) continue;
    const pivot = rotate(joint.pivot);
    const origin = [point[0] - pivot[0], point[1] - pivot[1], point[2]];
    const port = (offset: Vec2) => {
      const rotated = rotate(offset);
      return [origin[0] + rotated[0], origin[1] + rotated[1], origin[2]];
    };
    const degrees = Math.atan2(sin, cos) * 180 / Math.PI;
    return { asset: joint.asset, yaw: degrees, origin, incoming: port(enter), outgoing: port(exit), reverse };
  }
}

export function expandKitRoute(fit: z.infer<typeof kitRouteFit>) {
  const kit = kits.get(fit.kit);
  if (!kit) throw unsupported('套件未登记，请查询 map_edit_catalog 中的 kits。');
  if (fit.points.some(point => point[2] !== fit.points[0][2]))
    throw unsupported('套件路线的点须同高。');
  if (Math.hypot(...difference(fit.points[0], fit.points.at(-1)!)) < 0.01)
    throw unsupported('当前套件需要首末点分开的开放路线。');
  const edges = fit.points.slice(1).map((point, index) => direction(difference(point, fit.points[index])));
  const points = fit.points.filter((_, i) => i === 0 || i === fit.points.length - 1 || dot(edges[i - 1], edges[i]) < 1 - epsilon);
  const directions = points.slice(1).map((point, index) => direction(difference(point, points[index])));
  const joints: Array<PlacedJoint | undefined> = new Array(points.length);
  for (let i = 1; i < points.length - 1; i++) {
    let selected: PlacedJoint | undefined;
    for (const joint of kit.joints) {
      selected = matchJoint(joint, points[i], directions[i - 1], directions[i]);
      if (selected) break;
    }
    if (!selected) throw unsupported(`路线拐点 ${i + 1} 没有匹配的转角件。`);
    joints[i] = selected;
  }
  const operations = [];
  const base = { type: 'place_smartprop', coordinateSpace: 'local' } as const;
  for (let i = 0; i < directions.length; i++) {
    const before = joints[i];
    const after = joints[i + 1];
    const start = before?.outgoing ?? points[i];
    const end = after?.incoming ?? points[i + 1];
    if (dot(difference(end, start), directions[i]) < 0.01)
      throw unsupported(`第 ${i + 1} 段在扣除接头占用后没有可用长度。`);
    if (before && after && before.reverse !== after.reverse)
      throw unsupported(`第 ${i + 1} 段两端要求相反的饰边朝向。`);
    const reverse = before?.reverse ?? after?.reverse ?? false;
    operations.push({ ...base, asset: kit.lineAsset, fit: { kind: 'line',
      start: reverse ? end : start, end: reverse ? start : end } });
    if (after) operations.push({ ...base, asset: after.asset, fit: { kind: 'point',
      origin: after.origin, angles: [0, after.yaw, 0] } });
  }
  return operations;
}
