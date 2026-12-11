import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './schemas.js';
import { digest, within } from './script-project-fs.js';
import { pulseAnimationUses, type AnimationUse } from './pulse-analysis.js';

export type ResourceInspection = { file: string; resolution: string; sha256: string | null; reason?: string;
  declarations: { kind: string; name: string; evidence: { file: string; line: number; kind: string }; type?: string }[];
  references: { path: string; field: string; line: number }[]; animationUses?: AnimationUse[] };

// Deliberately restricted text-KV3 parser. No source execution or regex extraction of declarations.
export function parseResourceKv3(text: string) {
  const headerEnd = text.trimStart().startsWith('<!--') ? text.indexOf('-->') : -1;
  let i = headerEnd < 0 ? 0 : headerEnd + 3, count = 0;
  const positions = new WeakMap<object, number>();
  const skip = () => { for (;;) {
    while (/\s/.test(text[i] ?? '') && i < text.length) i++;
    if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i++; }
    else if (text.startsWith('/*', i)) { const end = text.indexOf('*/', i + 2); if (end < 0) throw new Error('comment'); i = end + 2; }
    else break;
  } };
  const token = (): string => { skip(); const start = i;
    if (text[i] === '"') { i++; while (i < text.length) { if (text[i] === '\\') { i += 2; continue; } if (text[i++] === '"') return JSON.parse(text.slice(start, i)); } throw new Error('string'); }
    while (i < text.length && /[A-Za-z0-9_.+\-]/.test(text[i])) i++;
    if (i === start) throw new Error(`token at ${i}`); return text.slice(start, i);
  };
  const value = (depth: number): any => {
    if (depth > 64 || ++count > 100000) throw new Error('budget'); skip(); const start = i;
    if (text[i] === '{') { i++; const obj = Object.create(null); positions.set(obj, start); skip();
      while (text[i] !== '}') { const k = token(); skip(); if (text[i++] !== '=') throw new Error('equals'); if (Object.hasOwn(obj, k)) throw new Error('duplicate'); obj[k] = value(depth + 1); skip(); if (text[i] === ',') i++; skip(); }
      i++; return obj;
    }
    if (text[i] === '[') { i++; const arr: any[] = []; positions.set(arr, start); skip(); while (text[i] !== ']') { arr.push(value(depth + 1)); skip(); if (text[i] === ',') i++; skip(); } i++; return arr; }
    const quoted = text[i] === '"', t = token(); skip();
    if (!quoted && text[i] === ':') { i++; if (!['resource', 'resource_name', 'panorama'].includes(t)) throw new Error('annotation'); return value(depth + 1); }
    if (quoted) return t;
    if (t === 'true') return true; if (t === 'false') return false; if (t === 'null') return null;
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) return Number(t);
    throw new Error('unsupported literal');
  };
  const root = value(0); skip(); if (i !== text.length) throw new Error('trailing');
  return { root, line: (o: object) => text.slice(0, positions.get(o) ?? 0).split('\n').length };
}
export async function inspectResource(projectRoot: string, resourceRoot: string, relative: string): Promise<ResourceInspection> {
  const root = await realpath(projectRoot), base = path.resolve(root, resourceRoot), file = path.resolve(base, relative.replaceAll('\\', '/'));
  if (!within(root, base) || !within(base, file) || path.isAbsolute(relative) || relative.includes(':')) throw new AppError('PATH_NOT_ALLOWED', '资源路径越界。');
  const extension = path.extname(file).toLowerCase();
  if (!['.vpulse', '.vmdl', '.vanmgrph'].includes(extension)) return { file, resolution: 'unsupported_format', declarations: [], references: [], sha256: null };
  let bytes: Buffer;
  try {
    const actual = await realpath(file);
    if (!within(base, actual) || !within(root, actual)) throw new AppError('PATH_NOT_ALLOWED', '资源真实路径越界。');
    const h = await open(actual, 'r');
    try { const before = await h.stat({ bigint: true });
      if (!before.isFile()) throw new AppError('PATH_NOT_ALLOWED', '资源必须为普通文件。');
      const b = Buffer.alloc(1024 * 1024 + 1); let n = 0;
      while (n < b.length) { const r = await h.read(b, n, b.length - n, null); if (!r.bytesRead) break; n += r.bytesRead; }
      if (n > 1024 * 1024) throw new AppError('RESOURCE_INPUT_LIMIT', '资源超过 1 MiB。');
      const after = await h.stat({ bigint: true });
      if (before.size !== BigInt(n) || after.size !== before.size || after.mtimeNs !== before.mtimeNs)
        throw new AppError('INPUT_CHANGED', '读取期间资源变化。');
      bytes = b.subarray(0, n);
    } finally { await h.close(); }
  } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { file, resolution: 'external_unverified', declarations: [], references: [], sha256: null, reason: '配置根内未找到；VPK 和游戏挂载未检查。' }; throw e; }
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return { file, sha256: digest(bytes), resolution: 'unsupported_format', reason: '资源不是有效 UTF-8 文本。', declarations: [], references: [] }; }
  const format = extension === '.vpulse' ? 'generic:version{7412167c-06e9-4698-aff2-e63eb59037e7}' : extension === '.vmdl' ? 'modeldoc41:version{12fc9d44-453a-4ae4-b4d9-7e2ac0bbd4e0}' : 'animgraph19:version{0adb35b7-2585-4302-8d05-e2825b4518ac}';
  const header = text.slice(0, text.indexOf('-->') + 3);
  const model40 = extension === '.vmdl' && header.includes('format:modeldoc40:version{da0ab1f8-9722-4910-94b8-10b6a08c0934}');
  if (!header.startsWith('<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d}') || !(header.includes(`format:${format}`) || model40)) return { file, sha256: digest(bytes), resolution: 'unsupported_format', declarations: [], references: [] };
  let parsed: ReturnType<typeof parseResourceKv3>;
  try { parsed = parseResourceKv3(text); } catch { return { file, sha256: digest(bytes), resolution: 'unsupported_format', reason: '文本 KV3 结构超出当前解析子集或文件损坏。', declarations: [], references: [] }; }
  if (!parsed.root || typeof parsed.root !== 'object' || Array.isArray(parsed.root) ||
      extension === '.vpulse' && !Array.isArray(parsed.root.m_Cells) ||
      extension === '.vanmgrph' && !Array.isArray(parsed.root.m_localParameters) ||
      extension === '.vmdl' && (!parsed.root.rootNode || typeof parsed.root.rootNode !== 'object'))
    return { file, sha256: digest(bytes), resolution: 'unsupported_format', reason: '资源根结构不受支持。', declarations: [], references: [] };
  const declarations: { kind: string; name: string; evidence: { file: string; line: number; kind: string }; type?: string }[] = [];
  const references: { path: string; field: string; line: number }[] = [];
  const add = (kind: string, name: unknown, node: object, type?: string) => { if (typeof name === 'string' && name) declarations.push({ kind, name, evidence: { file, line: parsed.line(node), kind: 'resource_declaration' }, ...(type ? { type } : {}) }); };
  if (extension === '.vpulse') for (const node of parsed.root.m_Cells ?? []) {
    if (node?._class === 'CPulseCell_Inflow_Method' && node.m_bIsPublic === true) add('pulse_entry', node.m_MethodName, node);
    if (node?._class === 'CPulseCell_Step_SetAnimGraphParam') add('animation_parameter_use', node.m_ParamName, node);
  }
  if (extension === '.vanmgrph') for (const node of parsed.root.m_localParameters ?? []) if (/^C(?:Float|Bool|Int|Enum|Vector|Quaternion)AnimParameter$/.test(node?._class ?? '')) add('animation_parameter', node.m_name, node, node._class);
  if (extension === '.vmdl') {
    const walk = (node: any) => {
      if (!node || typeof node !== 'object') return;
      if (node._class === 'MaterialGroup') { add('material_group', node.name, node); for (const remap of node.remaps ?? []) if (typeof remap.to === 'string') references.push({ path: remap.to, field: 'remaps.to', line: parsed.line(node) }); }
      if (typeof node.anim_graph_name === 'string' && node.anim_graph_name) references.push({ path: node.anim_graph_name, field: 'anim_graph_name', line: parsed.line(node) });
      for (const child of node.children ?? []) walk(child);
    }; walk(parsed.root.rootNode);
  }
  if (declarations.length + references.length > 1000) throw new AppError('RESOURCE_OUTPUT_LIMIT', '资源声明及引用超过 1000 项。');
  const animationUses = extension === '.vpulse' ? pulseAnimationUses(parsed.root, file, parsed.line) : [];
  if (animationUses.length > 1000) throw new AppError('RESOURCE_OUTPUT_LIMIT', 'Pulse 动画关联超过 1000 项。');
  return { file, sha256: digest(bytes), resolution: 'resolved', declarations, references, animationUses };
}
