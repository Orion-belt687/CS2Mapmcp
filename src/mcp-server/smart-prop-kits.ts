import { z } from 'zod';
import { AppError } from './schemas.js';
import { modelPath, smartPropPath } from './model-schemas.js';
import { registeredSmartProp } from './smart-prop-profiles.js';
import { add, angle, clean, dot, intersection, length, normal, projectUp, rotation, scale, sourceAngles, sub, up,
  type Vec3 } from './kit-geometry.js';
import kitData from './SmartPropKits.json' with { type: 'json' };

const kitId = z.string().regex(/^[a-z0-9_]{1,64}$/);
const vec = z.tuple([z.number(), z.number(), z.number()]);
const mapPoint = z.tuple([z.number().min(-32768).max(32768), z.number().min(-32768).max(32768), z.number().min(-32768).max(32768)]);
const unit = vec.refine(vector => Math.abs(length(vector) - 1) <= 1e-6);
const hash = z.string().regex(/^[A-F0-9]{64}$/);
const portSchema = z.strictObject({ position: vec, direction: unit, up: unit })
  .refine(port => Math.abs(dot(port.direction, port.up)) <= 1e-6);
const joints = { ports: z.tuple([portSchema, portSchema]), symmetric: z.boolean() };
const jointSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('smartprop'), asset: smartPropPath, ...joints }),
  z.strictObject({ kind: z.literal('model'), asset: modelPath, sha256: hash, rollSymmetric: z.boolean().default(false), ...joints }),
]);
const smartPropLine = z.strictObject({ kind: z.literal('smartprop'), asset: smartPropPath });
const modelLine = z.strictObject({ kind: z.literal('model'),
  modules: z.array(z.strictObject({ model: modelPath, sha256: hash, length: z.number().min(1).max(32768), start: vec.optional() })).min(1).max(16),
  filler: z.enum(['scale', 'none']).default('none'), axis: z.enum(['+X', '+Y', '+Z', '-X', '-Y', '-Z']), up: unit,
  maxRisePerUnit: z.number().nonnegative(), allowVertical: z.boolean(), rollSymmetric: z.boolean().default(false),
});
const kitSchema = z.strictObject({ id: kitId, straight: z.discriminatedUnion('kind', [smartPropLine, modelLine]),
  joints: z.array(jointSchema).min(1).max(16), angleTolerance: z.number().gt(0).max(5).default(0.5) });
export const smartPropKits = z.array(kitSchema).refine(entries => new Set(entries.map(kit => kit.id)).size === entries.length)
  .parse(kitData).map(kit => ({ ...kit, ...(kit.straight.kind === 'smartprop' ? { lineAsset: kit.straight.asset } : {}) }));
const kits = new Map(smartPropKits.map(kit => [kit.id, kit]));

export const kitRouteFit = z.strictObject({ kind: z.literal('kit_route'), kit: kitId, points: z.array(mapPoint).min(2).max(16) });
export const placeKitModel = z.strictObject({ type: z.literal('place_kit_model'), coordinateSpace: z.literal('local'),
  className: z.literal('prop_static'), kit: kitId, model: modelPath, origin: mapPoint, angles: vec,
  scales: vec.refine(values => values.filter(value => value !== 1).length <= 1 && values.every(value => value >= 1 / 32 && value <= 1)) });

type Kit = z.infer<typeof kitSchema>;
type Joint = z.infer<typeof jointSchema>;
type Port = z.infer<typeof portSchema>;
type PlacedJoint = { joint: Joint; angles: Vec3; origin: Vec3; incoming: Port; outgoing: Port; reverse: boolean };
const epsilon = 1e-6;
const unsupported = (message: string) => new AppError('SMARTPROP_KIT_ROUTE_UNSUPPORTED', message);
const smartProp = { type: 'place_smartprop', coordinateSpace: 'local' } as const;

function direction(delta: Vec3) {
  if (length(delta) < 0.01) throw unsupported('套件路线包含重复或过近的点。');
  return normal(delta);
}

function jointAngle(joint: Joint) {
  const [a, b] = joint.ports;
  return angle(scale(a.direction, -1), b.direction);
}

function matchJoint(joint: Joint, point: Vec3, incoming: Vec3, outgoing: Vec3, tolerance: number): PlacedJoint | undefined {
  const turn = angle(incoming, outgoing);
  if (Math.abs(jointAngle(joint) - turn) > tolerance || turn < epsilon || turn > 180 - epsilon) return;
  const pivot = intersection(...joint.ports);
  if (!pivot) throw unsupported(`接头 ${joint.asset} 的接口轴线没有可用交点。`);
  for (const reverse of joint.symmetric ? [false, true] : [false]) {
    const [enter, exit] = reverse ? [joint.ports[1], joint.ports[0]] : joint.ports;
    const arrive = scale(incoming, -1);
    const rotate = rotation(normal(add(enter.direction, exit.direction)), enter.direction,
      normal(add(arrive, outgoing)), arrive);
    const origin = clean(sub(point, rotate(pivot)));
    const port = (value: Port): Port => ({ position: clean(add(origin, rotate(value.position))),
      direction: rotate(value.direction), up: rotate(value.up) });
    const match = (value: Port, target: Vec3) => {
      if (angle(value.direction, target) > tolerance + epsilon) return false;
      if (joint.kind === 'model' && joint.rollSymmetric) return true;
      const top = projectUp(target, up);
      return length(top) < epsilon || angle(value.up, top) <= tolerance + epsilon;
    };
    const a = port(enter), b = port(exit);
    if (match(a, arrive) && match(b, outgoing))
      return { joint, angles: sourceAngles(rotate), origin, incoming: a, outgoing: b, reverse };
  }
}

function checkSlope(segment: Vec3, maxSlope: number, allowVertical: boolean, index: number) {
  const run = Math.hypot(segment[0], segment[1]);
  if (run < epsilon ? !allowVertical : Math.abs(segment[2]) > run * maxSlope + epsilon)
    throw unsupported(`第 ${index + 1} 段的坡度或竖直方向超出直段档案范围。`);
}

function straightModelRotation(line: z.infer<typeof modelLine>, direction: Vec3, port: Port | undefined) {
  const axis = 'XYZ'.indexOf(line.axis[1]);
  const local: Vec3 = [0, 0, 0];
  local[axis] = line.axis[0] === '-' ? -1 : 1;
  if (Math.abs(dot(local, line.up)) > epsilon) throw unsupported('直管轴向与上方向必须垂直。');
  const top = projectUp(direction, port?.up ?? up);
  const worldUp = normal(length(top) < epsilon ? projectUp(direction, [1, 0, 0]) : top);
  return { axis, rotate: rotation(local, line.up, direction, worldUp) };
}

type Module = z.infer<typeof modelLine>['modules'][number];
function modelLengths(line: z.infer<typeof modelLine>, distance: number): Array<{ module: Module; size: number }> {
  const modules = [...line.modules].sort((a, b) => b.length - a.length);
  const exact = new Map<number, Module[]>([[0, []]]);
  // Keep the shortest decomposition for each occupied distance, capped by compose's step budget.
  for (const [occupied, parts] of exact) {
    if (Math.abs(occupied - distance) < 0.001)
      return parts.map(module => ({ module, size: module.length }));
    if (parts.length >= 32) continue;
    for (const module of modules) {
      const next = Math.round((occupied + module.length) * 1000) / 1000;
      if (next <= distance + 0.001 && !exact.has(next)) exact.set(next, [...parts, module]);
      if (exact.size > 32768) throw unsupported('直管模块组合超过求解预算。');
    }
  }
  if (line.filler === 'scale') {
    for (const [occupied, parts] of [...exact].sort(([a], [b]) => b - a)) {
      if (parts.length >= 32) continue;
      const remainder = distance - occupied;
      const module = [...modules].reverse().find(candidate => candidate.length >= remainder && remainder >= candidate.length / 32);
      if (module) return [...parts.map(module => ({ module, size: module.length })), { module, size: remainder }];
    }
  }
  throw unsupported(`直管模块无法覆盖 ${distance.toFixed(3)} 单位，余量处理为 ${line.filler}。`);
}

function modelPieces(kit: Kit, line: z.infer<typeof modelLine>, start: Vec3, end: Vec3, port: Port | undefined) {
  const delta = sub(end, start);
  const forward = normal(delta);
  const { axis, rotate } = straightModelRotation(line, forward, port);
  let cursor = start;
  return modelLengths(line, length(delta)).map(({ module, size }) => {
    const scales: Vec3 = [1, 1, 1];
    scales[axis] = size / module.length;
    const anchor: Vec3 = module.start ? [...module.start] : [0, 0, 0];
    anchor[axis] *= scales[axis];
    const origin = clean(sub(cursor, rotate(anchor)));
    cursor = add(cursor, scale(forward, size));
    return placeKitModel.parse({ type: 'place_kit_model', coordinateSpace: 'local', className: 'prop_static',
      kit: kit.id, model: module.model, origin, angles: sourceAngles(rotate), scales });
  });
}

export function registeredKitModelHash(kitId: string, model: string) {
  const kit = kits.get(kitId);
  const joint = kit?.joints.find(joint => joint.kind === 'model' && joint.asset === model);
  return joint?.kind === 'model' ? joint.sha256 : kit?.straight.kind === 'model'
    ? kit.straight.modules.find(module => module.model === model)?.sha256 : undefined;
}

export function expandKitRoute(fit: z.infer<typeof kitRouteFit>) {
  const kit = kits.get(fit.kit);
  if (!kit) throw unsupported('套件未登记，请查询 map_edit_catalog 中的 kits。');
  if (length(sub(fit.points[0], fit.points.at(-1)!)) < 0.01)
    throw unsupported('当前套件需要首末点分开的开放路线。');
  const edges = fit.points.slice(1).map((point, index) => direction(sub(point, fit.points[index])));
  const points = fit.points.map((point, index) => ({ point, index }))
    .filter(({ index }) => index === 0 || index === fit.points.length - 1 || angle(edges[index - 1], edges[index]) > epsilon);
  const directions = points.slice(1).map(({ point }, index) => direction(sub(point, points[index].point)));
  const placed = new Map<number, PlacedJoint>();
  for (let i = 1; i < points.length - 1; i++) {
    const turn = angle(directions[i - 1], directions[i]);
    const joints = [...kit.joints].sort((a, b) => Math.abs(jointAngle(a) - turn) - Math.abs(jointAngle(b) - turn));
    let joint: PlacedJoint | undefined;
    for (const part of joints) {
      joint = matchJoint(part, points[i].point, directions[i - 1], directions[i], kit.angleTolerance);
      if (joint) break;
    }
    if (!joint) throw unsupported(`路线拐点 ${points[i].index + 1} 为 ${turn.toFixed(2)}°，最接近的登记角度为 ${jointAngle(joints[0]).toFixed(2)}°。`);
    placed.set(i, joint);
  }
  const operations = [];
  for (const [i, heading] of directions.entries()) {
    const before = placed.get(i), after = placed.get(i + 1);
    const start = before?.outgoing.position ?? points[i].point;
    const end = after?.incoming.position ?? points[i + 1].point;
    const delta = sub(end, start);
    if (dot(delta, heading) < 0.01) throw unsupported(`第 ${i + 1} 段在扣除接头占用后没有可用长度。`);
    if (kit.straight.kind === 'smartprop') {
      const profile = registeredSmartProp(kit.straight.asset);
      const spec = profile?.fits[0] === 'line' && 'slope' in profile.frame ? profile.frame.slope : undefined;
      if (!spec) throw unsupported('套件未登记可用的 SmartProp 直段。');
      checkSlope(delta, spec.maxRisePerUnit, spec.allowVertical ?? false, i);
      if (before && after && before.reverse !== after.reverse)
        throw unsupported(`第 ${i + 1} 段两端要求相反的饰边朝向。`);
      const reverse = before?.reverse ?? after?.reverse ?? false;
      operations.push({ ...smartProp, asset: kit.straight.asset, fit: { kind: 'line',
        start: reverse ? end : start, end: reverse ? start : end } });
    } else {
      checkSlope(delta, kit.straight.maxRisePerUnit, kit.straight.allowVertical, i);
      if (!kit.straight.rollSymmetric && before && after && angle(before.outgoing.up, after.incoming.up) > kit.angleTolerance + epsilon)
        throw unsupported(`第 ${i + 1} 段两端要求不同的截面滚转。`);
      operations.push(...modelPieces(kit, kit.straight, start, end, before?.outgoing ?? after?.incoming));
    }
    if (after?.joint.kind === 'smartprop') operations.push({ ...smartProp, asset: after.joint.asset, fit: { kind: 'point',
      origin: after.origin, angles: after.angles } });
    if (after?.joint.kind === 'model') operations.push(placeKitModel.parse({ type: 'place_kit_model', coordinateSpace: 'local',
      className: 'prop_static', kit: kit.id, model: after.joint.asset, origin: after.origin, angles: after.angles, scales: [1, 1, 1] }));
    if (operations.length > 32) throw unsupported('单个套件展开超过 32 个步骤。');
  }
  return operations;
}
