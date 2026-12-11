import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Config } from './config.js';
import { add, clean, cross, dot, length, normal, projectUp, scale, sub, up, type Vec3 } from './kit-geometry.js';
import { probeAssetBytes } from './model-assets.js';
import { modelPath } from './model-schemas.js';
import { probeResource } from './smartprop-extract.js';
import { AppError } from './schemas.js';

type Mesh = { positions: Vec3[]; triangleIndices: number[] };
type Section = { direction: Vec3; offset: number; points: Vec3[]; area: number; closedRings: number };
const eps = 0.003;
const output = z.object({ meshes: z.array(z.object({ positions: z.array(z.tuple([z.number(), z.number(), z.number()])),
  triangleIndices: z.array(z.int().nonnegative()) })) });

function boundarySections(meshes: Mesh[]) {
  const vertices: Vec3[] = [], indexes = new Map<string, number>();
  const edges = new Map<string, { a: number; b: number; inside: number; count: number }>();
  for (const { positions, triangleIndices } of meshes) {
    const ids = positions.map(point => {
      const key = point.map(value => Math.round(value * 1000)).join(',');
      let id = indexes.get(key);
      if (id === undefined) { id = vertices.push(point) - 1; indexes.set(key, id); }
      return id;
    });
    for (let i = 0; i < triangleIndices.length; i += 3) {
      const [a, b, c] = triangleIndices.slice(i, i + 3).map(index => ids[index]);
      if (a === b || a === c || b === c) continue;
      for (const [u, v, inside] of [[a, b, c], [b, c, a], [c, a, b]]) {
        const key = u < v ? `${u},${v}` : `${v},${u}`;
        const edge = edges.get(key);
        if (edge) edge.count++;
        else edges.set(key, { a: u, b: v, count: 1, inside });
      }
    }
  }
  const graph = new Map<number, Array<{ next: number; inside: number }>>();
  for (const { a, b, inside, count } of edges.values()) if (count === 1) {
    if (!graph.has(a)) graph.set(a, []);
    if (!graph.has(b)) graph.set(b, []);
    graph.get(a)!.push({ next: b, inside });
    graph.get(b)!.push({ next: a, inside });
  }
  const sections: Section[] = [];
  const visited = new Set<number>();
  for (const root of graph.keys()) {
    if (visited.has(root)) continue;
    const component = [root];
    visited.add(root);
    for (const vertex of component) for (const { next } of graph.get(vertex)!) if (!visited.has(next)) {
      visited.add(next); component.push(next);
    }
    if (component.length < 3 || component.some(id => graph.get(id)!.length !== 2)) continue;
    const ring: Vec3[] = [], inside: Vec3[] = [];
    let previous = -1, current = root;
    do {
      const next = graph.get(current)!.find(edge => edge.next !== previous)!;
      ring.push(vertices[current]);
      inside.push(vertices[next.inside]);
      [previous, current] = [current, next.next];
    } while (current !== root);
    const base = ring[0];
    let areaVector: Vec3 = [0, 0, 0];
    for (let i = 1; i < ring.length - 1; i++) areaVector = add(areaVector, cross(sub(ring[i], base), sub(ring[i + 1], base)));
    const area = length(areaVector) / 2;
    if (area <= eps) continue;
    let direction = normal(areaVector);
    if (ring.some(point => Math.abs(dot(sub(point, base), direction)) > eps)) continue;
    const side = inside.reduce((sum, point) => sum + dot(sub(point, base), direction), 0);
    if (Math.abs(side) < eps) continue;
    if (side > 0) direction = scale(direction, -1);
    const offset = dot(base, direction);
    const same = sections.find(section => dot(direction, section.direction) > 1 - 1e-6 && Math.abs(offset - section.offset) <= eps);
    if (same) { same.points.push(...ring); same.area += area; same.closedRings++; }
    else sections.push({ direction, offset, area, points: ring, closedRings: 1 });
  }
  return { vertices, sections };
}

function aabbSections(vertices: Vec3[]): Section[] {
  const bounds = vertices.reduce(([lo, hi], point): [Vec3, Vec3] =>
    [lo.map((value, i) => Math.min(value, point[i])) as Vec3, hi.map((value, i) => Math.max(value, point[i])) as Vec3],
    [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]] as [Vec3, Vec3]);
  const span = sub(bounds[1], bounds[0]);
  return [0, 1, 2].flatMap(axis => [-1, 1].map(sign => {
    const direction: Vec3 = [0, 0, 0];
    direction[axis] = sign;
    const extent = bounds[sign > 0 ? 1 : 0][axis];
    const rest = [(axis + 1) % 3, (axis + 2) % 3];
    const points: Vec3[] = [0, 1, 2, 3].map(corner => {
      const point: Vec3 = [0, 0, 0];
      point[axis] = extent;
      point[rest[0]] = bounds[corner & 1][rest[0]];
      point[rest[1]] = bounds[(corner >> 1) & 1][rest[1]];
      return point;
    });
    const area = span[(axis + 1) % 3] * span[(axis + 2) % 3];
    return { direction, offset: sign * extent, area, points, closedRings: 0 };
  }));
}

function sectionPort(section: Section, otherDirection: Vec3) {
  const rawUp = projectUp(section.direction, up);
  const transverse = projectUp(section.direction, otherDirection);
  const top = normal(length(rawUp) > eps ? rawUp : length(transverse) > eps ? transverse : projectUp(section.direction, [1, 0, 0]));
  const lateral = cross(section.direction, top);
  const extents = (axis: Vec3) => {
    let lo = Infinity, hi = -Infinity;
    for (const point of section.points) { const n = dot(point, axis); lo = Math.min(lo, n); hi = Math.max(hi, n); }
    return { midpoint: (lo + hi) / 2, size: hi - lo };
  };
  const height = extents(top), width = extents(lateral);
  const position = add(scale(section.direction, section.offset), add(scale(top, height.midpoint), scale(lateral, width.midpoint)));
  return { position: clean(position), direction: clean(section.direction), up: clean(top),
    area: section.area, closedRings: section.closedRings, sectionSize: [width.size, height.size] };
}

export function inferModelPorts(meshes: Mesh[]) {
  const { vertices, sections } = boundarySections(meshes);
  if (!vertices.length) throw new AppError('RESOURCE_PROBE_FAILED', '模型没有可读的 LOD0 顶点。');
  const byArea = (a: Section, b: Section) => b.area - a.area;
  const assess = (candidates: Section[]) => {
    const [a, b] = candidates.sort(byArea).slice(0, 2);
    return a && b ? [sectionPort(a, b.direction), sectionPort(b, a.direction)] : [];
  };
  const rings = assess(sections);
  const equal = (a: number, b: number) => Math.abs(a - b) <= Math.max(eps, Math.max(a, b) * 0.05);
  const [a, b] = rings;
  const sameCrossSection = !!a && !!b && equal(a.area, b.area) && a.sectionSize.slice().sort((x,y) => x-y)
    .every((n, i) => equal(n, b.sectionSize.slice().sort((x,y) => x-y)[i]));
  const closed = rings.length === 2;
  const matched = closed && sameCrossSection;
  return { ports: matched ? rings : assess(aabbSections(vertices)), confidence: { status: matched ? 'matched_boundaries' : 'needs_review',
    closed, sameCrossSection, source: matched ? 'coplanar_boundary_rings' : 'aabb_extrema', planarSectionsFound: sections.length } };
}

export const inferPortsInput = z.strictObject({ projectId: z.string().min(1), model: modelPath });
export async function inferPorts(config: Config, { projectId, model }: z.infer<typeof inferPortsInput>) {
  const resource = await probeAssetBytes(config, projectId, model, 'model');
  const { meshes } = await probeResource('model', resource, output);
  return { model, sha256: createHash('sha256').update(resource).digest('hex').toUpperCase(), ...inferModelPorts(meshes) };
}
