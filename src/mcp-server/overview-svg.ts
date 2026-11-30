import type { OverviewData, OverviewInput } from './map-overview.js';

const xml = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
const n = (v: number) => Number(v.toFixed(3));
const key = (cls: string | null) => !!cls && (/^info_player_|^trigger_|door/.test(cls) || ['func_button','func_movelinear'].includes(cls));
function color(cls: string | null) {
  if (cls === 'info_player_counterterrorist') return '#46b8ff';
  if (cls === 'info_player_terrorist') return '#ffad56';
  if (cls === 'info_player_start') return '#f5e7a8';
  if (cls?.startsWith('trigger_')) return '#be9cff';
  if (cls === 'func_button') return '#ff79ac';
  if (cls && /door|movelinear/.test(cls)) return '#70dbad';
  return '#91a5b7';
}
export function renderOverview(data: OverviewData, input: OverviewInput) {
  let geometryId = 0, entityId = 0;
  const objects = data.objects.map(o => ({ ...o, label: o.kind === 'entity' ? 'E' + ++entityId : 'G' + ++geometryId }));
  const points = objects.flatMap(o => o.bounds ? o.bounds : o.worldOrigin ? [o.worldOrigin] : []);
  const lo = [0, 1].map(i => points.length ? Math.min(...points.map(p => p[i])) : -128);
  const hi = [0, 1].map(i => points.length ? Math.max(...points.map(p => p[i])) : 128);
  const padding = lo.map((v, i) => Math.max((hi[i] - v) * .06, Math.abs(v) * 1e-6, Math.abs(hi[i]) * 1e-6, 32));
  const bounds = input.area ?? { min: lo.map((v, i) => v - padding[i]), max: hi.map((v, i) => v + padding[i]) };
  const plot = { x: 70, y: 160, w: 810, h: 620 };
  const scale = Math.min(plot.w / (bounds.max[0] - bounds.min[0]), plot.h / (bounds.max[1] - bounds.min[1]));
  const left = plot.x + (plot.w - (bounds.max[0] - bounds.min[0]) * scale) / 2;
  const top = plot.y + (plot.h - (bounds.max[1] - bounds.min[1]) * scale) / 2;
  const x = (v: number) => n(left + (v - bounds.min[0]) * scale);
  const y = (v: number) => n(top + (bounds.max[1] - v) * scale);
  let gridSize = input.gridSize;
  while (gridSize * scale < 60 || (bounds.max[0] - bounds.min[0] + bounds.max[1] - bounds.min[1]) / gridSize > 70) gridSize *= 2;
  const grid: string[] = [], ticks: string[] = [];
  for (let v = Math.ceil(bounds.min[0] / gridSize) * gridSize; v <= bounds.max[0]; v += gridSize) {
    grid.push(`<path d="M${x(v)},${plot.y}v${plot.h}" class="${v === 0 ? 'axis' : 'grid'}"/>`);
    ticks.push(`<text x="${x(v)}" y="${plot.y + plot.h + 24}" text-anchor="middle" class="tick">${n(v)}</text>`);
  }
  for (let v = Math.ceil(bounds.min[1] / gridSize) * gridSize; v <= bounds.max[1]; v += gridSize) {
    grid.push(`<path d="M${plot.x},${y(v)}h${plot.w}" class="${v === 0 ? 'axis' : 'grid'}"/>`);
    ticks.push(`<text x="${plot.x - 10}" y="${y(v) + 4}" text-anchor="end" class="tick">${n(v)}</text>`);
  }
  const geometry: string[] = [], markers: string[] = [], labels: string[] = [];
  const labelBoxes: number[][] = [];
  let hiddenLabels = 0, labelsUsed = 0;
  // Prioritize gameplay entity labels before spending the finite label budget on geometry.
  const ordered = [...objects.filter(o => o.kind === 'entity'), ...objects.filter(o => o.kind !== 'entity')];
  for (const o of ordered) {
    const title = `${o.label} | ${o.objectId}\n${o.className ?? o.kind} ${o.targetName ?? ''}\ninstancePath: ${o.instancePath.join('/')}\nworld: ${o.worldOrigin?.join(', ') ?? 'unknown'}\n${o.representation}${o.issue ? ': ' + o.issue : ''}`;
    const attrs = `data-object-id="${o.objectId}" data-instance-path="${o.instancePath.join('/')}"`;
    const c = o.issue ? '#dbb96f' : color(o.className);
    const shapes: string[] = [];
    for (const f of o.faces) {
      const d = f.points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0])},${y(p[1])}`).join(' ') + 'Z';
      shapes.push(`<path d="${d}" fill="${c}" fill-opacity=".08" stroke="${c}" stroke-width="1.3"/>`);
    }
    if (o.representation === 'bounds' && o.bounds) {
      const [a, b] = o.bounds;
      shapes.push(`<rect x="${x(a[0])}" y="${y(b[1])}" width="${n((b[0] - a[0]) * scale)}" height="${n((b[1] - a[1]) * scale)}" fill="none" stroke="${c}" stroke-dasharray="5 4"/>`);
    }
    if (shapes.length) geometry.push(`<g ${attrs}><title>${xml(title)}</title>${shapes.join('')}</g>`);
    if (o.worldOrigin && (o.kind === 'entity' || o.representation === 'origin')) {
      const [a, b] = o.worldOrigin;
      const px = x(a), py = y(b);
      const f = o.forward, length = f ? Math.hypot(f[0], f[1]) : 0;
      markers.push(`<g ${attrs}><title>${xml(title)}</title><circle cx="${px}" cy="${py}" r="${o.issue ? 5 : 6}" fill="${o.issue ? 'none' : c}" stroke="${c}" stroke-width="2"/>${length ? `<path d="M${px},${py}l${n(f![0] / length * 18)},${n(-f![1] / length * 18)}" stroke="${c}" stroke-width="2"/>` : ''}</g>`);
    }
    if (input.labels !== 'none' && (input.labels === 'all' || key(o.className))) {
      const p = o.kind === 'entity' || !o.bounds ? o.worldOrigin : o.bounds[0].map((v, i) => (v + o.bounds![1][i]) / 2);
      if (!p) continue;
      if (labelsUsed >= 60) { hiddenLabels++; continue; }
      const width = o.label.length * 8;
      const position = [[9,-9],[9,18],[-width-9,-9],[-width-9,18],[9,-27],[9,36]].map(([dx,dy]) => [x(p[0])+dx,y(p[1])+dy])
        .find(([lx,ly]) => lx >= plot.x && lx + width <= plot.x + plot.w && ly - 12 >= plot.y && ly + 3 <= plot.y + plot.h &&
          !labelBoxes.some(([a,b,c,d]) => lx < c && lx + width > a && ly - 12 < d && ly + 3 > b));
      if (!position) { hiddenLabels++; continue; }
      const [lx,ly] = position;
      labelBoxes.push([lx-2,ly-14,lx+width+2,ly+5]); labelsUsed++;
      labels.push(`<text x="${n(lx)}" y="${n(ly)}" class="object-label" style="fill:${c}">${xml(o.label)}</text>`);
    }
  }
  const issueCount = Object.values(data.issues).reduce((a, b) => a + b, 0);
  const rows = ordered.slice(0, 16).map((o, i) => {
    const cy = 208 + i * 32;
    return `<text x="930" y="${cy}" style="fill:${color(o.className)}" font-weight="600">${xml(o.label)}</text><text x="966" y="${cy}" class="row">${xml((o.kind === 'entity' ? o.className ?? o.kind : o.kind + (o.className ? ' · ' + o.className : '')).slice(0, 30))}</text><text x="966" y="${cy + 13}" class="small">${xml(o.objectId.slice(0, 8))} · ${xml(o.representation)}${o.issue ? ' · ?' : ''}</text>`;
  });
  const banner = data.truncated ? 'PARTIAL — object/geometry limit reached' : issueCount ? `STRUCTURE ONLY — ${issueCount} unresolved / approximate items` : 'STRUCTURE ONLY — appearance and collision are unverified';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="900" viewBox="0 0 1280 900">
<title>${xml(input.mapId)} — structural overview</title><desc>XY projection from VMAP. Not a game radar or collision proof. Snapshot ${data.snapshotId}.</desc>
<style>text{font-family:'Segoe UI','Microsoft YaHei',sans-serif;font-size:13px;fill:#d5e1ec}.heading{font-size:25px;font-weight:700}.notice{fill:#e9c782}.small{font-size:10px;fill:#8498ac}.row{font-size:12px}.tick{font-size:11px;fill:#8498ac}.grid{stroke:#304053;stroke-width:.6}.axis{stroke:#698099;stroke-width:1}.object-label{font-size:12px;font-weight:700;paint-order:stroke;stroke:#101b2a;stroke-width:3px}</style>
<defs><clipPath id="plot"><rect x="${plot.x}" y="${plot.y}" width="${plot.w}" height="${plot.h}"/></clipPath></defs>
<rect width="1280" height="900" fill="#101b2a"/>
<text x="42" y="48" class="heading">${xml(input.mapId.length > 70 ? input.mapId.slice(0, 67) + '…' : input.mapId)}</text><text x="42" y="76" class="small">${xml(input.projectId)} · ${input.candidatePlanId ? 'CANDIDATE ' + xml(input.candidatePlanId) : 'REGISTERED SOURCE'}</text>
<text x="42" y="99" class="small">snapshot ${data.snapshotId}</text>
<text x="42" y="127" class="notice">${xml(banner)}</text>
<rect x="${plot.x}" y="${plot.y}" width="${plot.w}" height="${plot.h}" fill="#152234" stroke="#34465b"/>
<g clip-path="url(#plot)">${geometry.join('')}${grid.join('')}${markers.join('')}${labels.join('')}</g>${ticks.join('')}
<text x="${plot.x + plot.w - 80}" y="${plot.y - 14}" class="tick">+Y ↑ / +X →</text>
<text x="930" y="169" font-weight="700">OBJECT INDEX</text><text x="930" y="187" class="small">Full UUID + instance path in SVG titles / JSON</text>${rows.join('')}
<text x="930" y="756" class="small">${objects.length} shown / ${data.eligible} eligible</text>
<text x="930" y="777" class="small">${data.skyFacesSkipped} sky faces omitted · ${hiddenLabels} labels hidden</text>
<text x="42" y="841">Z ${n(input.zRange.min)} … ${n(input.zRange.max)} HU · grid ${n(gridSize)} HU · top-down XY</text>
<text x="42" y="866" class="small">Solid: clipped mesh faces / lines · Dashed: bounds only · Hollow marker: unresolved geometry · Arrows: editor facing</text>
<text x="930" y="841" class="small">CT blue · T orange · Start yellow</text><text x="930" y="866" class="small">Button pink · Door green · Trigger violet</text></svg>`;
  return { svg, bounds, gridSize, hiddenLabels, objects };
}
