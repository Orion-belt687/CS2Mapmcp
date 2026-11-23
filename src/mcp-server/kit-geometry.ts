export type Vec3 = [number, number, number];
type Frame = [Vec3, Vec3, Vec3];
export const up: Vec3 = [0, 0, 1];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, n: number): Vec3 => [a[0] * n, a[1] * n, a[2] * n];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3) => Math.hypot(...a);
export const normal = (a: Vec3) => scale(a, 1 / length(a));
export const projectUp = (direction: Vec3, reference: Vec3) => sub(reference, scale(direction, dot(reference, direction)));
const degrees = 180 / Math.PI;
export const angle = (a: Vec3, b: Vec3) => Math.atan2(length(cross(a, b)), dot(a, b)) * degrees;
export const clean = (v: Vec3): Vec3 => v.map(value => Math.abs(value) < 1e-10 ? 0 : value) as Vec3;

function frame(first: Vec3, second: Vec3): Frame {
  const third = normal(cross(first, second));
  return [first, cross(third, first), third];
}

export function rotation(localFirst: Vec3, localSecond: Vec3, worldFirst: Vec3, worldSecond: Vec3) {
  const local = frame(localFirst, localSecond);
  const world = frame(worldFirst, worldSecond);
  return (p: Vec3): Vec3 => clean(add(add(scale(world[0], dot(p, local[0])), scale(world[1], dot(p, local[1]))),
    scale(world[2], dot(p, local[2]))));
}

export function sourceAngles(rotate: (p: Vec3) => Vec3): Vec3 {
  const forward = rotate([1, 0, 0]);
  const left = rotate([0, 1, 0]);
  const top = rotate(up);
  const horizontal = Math.hypot(forward[0], forward[1]);
  const pitch = Math.atan2(-forward[2], horizontal);
  const roll = horizontal > 1e-9 ? Math.atan2(left[2], top[2]) : 0;
  const yaw = horizontal > 1e-9 ? Math.atan2(forward[1], forward[0]) : Math.atan2(-left[0], left[1]);
  return clean([pitch * degrees, yaw * degrees, roll * degrees]);
}

export function intersection(a: { position: Vec3; direction: Vec3 }, b: { position: Vec3; direction: Vec3 }) {
  const delta = sub(b.position, a.position);
  const cosine = dot(a.direction, b.direction);
  const determinant = 1 - cosine * cosine;
  if (determinant < 1e-8) return;
  const x = dot(delta, a.direction), y = dot(delta, b.direction);
  const first = (x - y * cosine) / determinant;
  const second = (x * cosine - y) / determinant;
  const p = add(a.position, scale(a.direction, first)), q = add(b.position, scale(b.direction, second));
  if (first > 0.001 || second > 0.001 || length(sub(p, q)) > 0.001) return;
  return scale(add(p, q), 0.5);
}
