import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { query } from './adapter.js';
import { geometryCatalog } from './world-geometry.js';
import { mapPath, project, type Config } from './config.js';
import { hashFile, noLinks } from './patches.js';
import { assetSource, propClass, modelPath, smartPropPath } from './model-schemas.js';
import { AppError } from './schemas.js';

const invalid = () => new AppError('MODEL_RESOURCE_INVALID', '模型未登记、无法读取或 VPK 条目无效。');
async function bytes(file: string, offset: number, length: number) {
  await noLinks(file);
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || length > 128 * 1024 * 1024 || offset + length > stat.size) throw invalid();
    const data = Buffer.alloc(length);
    for (let n = 0; n < length;) {
      const { bytesRead } = await handle.read(data, n, length - n, offset + n);
      if (!bytesRead) throw invalid();
      n += bytesRead;
    }
    return data;
  } finally { await handle.close(); }
}

// VPK v2 directory entries may split one resource between preload data and an archive chunk.
async function* packedEntries(directory: string) {
  const header = await bytes(directory, 0, 28);
  if (header.readUInt32LE(0) !== 0x55aa1234 || header.readUInt32LE(4) !== 2) throw invalid();
  const tree = await bytes(directory, 28, header.readUInt32LE(8));
  let i = 0;
  function token() {
    const end = tree.indexOf(0, i);
    if (end < 0) throw invalid();
    const value = tree.toString('utf8', i, end);
    i = end + 1;
    return value;
  }
  for (let ext; (ext = token());) {
    for (let folder; (folder = token());) {
      for (let name; (name = token());) {
        if (i + 18 > tree.length || tree.readUInt16LE(i + 16) !== 0xffff) throw invalid();
        const preload = tree.readUInt16LE(i + 4), archive = tree.readUInt16LE(i + 6);
        const offset = tree.readUInt32LE(i + 8), size = tree.readUInt32LE(i + 12);
        i += 18 + preload;
        if (i > tree.length) throw invalid();
        if (!packedExtensions.has(ext)) continue;
        const inline = archive === 0x7fff;
        const file = inline ? directory : directory.replace(/_dir\.vpk$/i, '_' + String(archive).padStart(3, '0') + '.vpk');
        yield { resource: folder + '/' + name + '.' + ext, file, size,
          offset: inline ? 28 + tree.length + offset : offset, preload: tree.subarray(i - preload, i) };
      }
    }
  }
}

type Source = z.infer<typeof assetSource>;
const packedExtensions = new Set(['vmdl_c', 'vmat_c', 'vpost_c', 'vsmart_c', 'vsnd_c', 'vsndevts_c', 'vpcf_c']);
const assetKind = z.enum(['model', 'material', 'postprocessing', 'smartprop', 'sound', 'soundevent_bank']);
type AssetKind = z.infer<typeof assetKind>;
function location(source: Source) {
  return path.resolve(source.kind === 'vpk' ? source.directory : source.gameAddonRoot);
}
const materialPath = /^materials\/(?:[\w-]+\/)*[\w-]+\.vmat$/;
function validName(name: string, kind: AssetKind) {
  if (kind === 'model') return modelPath.safeParse(name).success;
  if (kind === 'smartprop') return smartPropPath.safeParse(name).success;
  if (kind === 'postprocessing') return name.length <= 256 && /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.vpost$/.test(name);
  if (kind === 'sound' || kind === 'soundevent_bank') return name.length <= 256 &&
    /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(vsnd|vsndevts)$/.test(name) &&
    name.endsWith(kind === 'sound' ? '.vsnd' : '.vsndevts');
  return name.length <= 256 && materialPath.test(name);
}
async function* looseNames(root: string, relative: string): AsyncGenerator<string> {
  const dir = path.join(root, relative);
  await noLinks(dir);
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  for (const entry of entries) {
    const name = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isDirectory()) yield* looseNames(root, name);
    else if (entry.isFile()) yield name;
  }
}

async function* looseSmartProps(root: string) {
  yield* looseNames(root, 'models');
  yield* looseNames(root, 'smartprops');
}

export const searchInput = z.strictObject({ projectId: z.string().min(1), kind: assetKind,
  mapId: z.string().min(1).optional(), query: z.string().trim().min(1).max(256), offset: z.int().nonnegative().default(0), limit: z.int().min(1).max(100).default(20) });
export async function searchAssets(config: Config, input: z.infer<typeof searchInput>) {
  const p = project(config, input.projectId);
  const sources = new Map<string, Source>();
  const registeredSources = input.kind === 'model' ? (p.modelAssets ?? []).map(m => m.source) : [];
  for (const source of [...registeredSources, ...(p.assetSources ?? [])])
    sources.set(location(source), source);
  const catalog = input.mapId && input.kind === 'material'
    ? await query('geometry', await mapPath(config, input.projectId, input.mapId), {}, geometryCatalog)
    : undefined;
  const catalogNames = new Set(catalog?.materials);
  const located = new Set<string>();
  const modelSourceCounts = new Map<string, number>();
  const matches = [];
  const needle = input.query.toLowerCase();
  for (const source of sources.values()) {
    const root = location(source);
    const entries = source.kind === 'vpk' ? packedEntries(root)
      : input.kind === 'smartprop' ? looseSmartProps(root)
      : looseNames(root, input.kind === 'model' ? 'models' : input.kind === 'material' ? 'materials' : '');
    for await (const entry of entries) {
      const compiled = typeof entry === 'string' ? entry : entry.resource;
      if (!compiled.endsWith('_c') || !compiled.toLowerCase().includes(needle)) continue;
      const name = compiled.slice(0,-2);
      if (!validName(name, input.kind)) continue;
      const registered = p.modelAssets?.find(m => m.model === name);
      const searchable = p.assetSources?.some(s => location(s) === root);
      if (!searchable && (!registered || location(registered.source) !== root)) continue;
      if (input.kind === 'model' && !registered) modelSourceCounts.set(name, (modelSourceCounts.get(name) ?? 0) + 1);
      const classes = registered ? (location(registered.source) === root ? registered.classes : []) : searchable ? ['prop_static'] : [];
      located.add(name);
      matches.push({ name, kind: input.kind, source, compiled, inMapCatalog: catalog ? catalogNames.has(name) : null, classes: input.kind === 'model' ? classes : undefined,
        dependencies: null, metadata: { compiledBytes: typeof entry === 'string' ? null : entry.preload.length + entry.size } });
    }
  }
  for (const name of catalogNames) {
    if (!located.has(name) && name.toLowerCase().includes(needle))
      matches.push({ name, kind: input.kind, source: null, compiled: null, inMapCatalog: true, dependencies: null, metadata: null });
  }
  matches.sort((a,b) => a.name.localeCompare(b.name,'en') || (a.source ? location(a.source) : '').localeCompare(b.source ? location(b.source) : '', 'en'));
  const end = input.offset + input.limit;
  const results = await Promise.all(matches.slice(input.offset,end).map(async item => {
    let editableSource: string | null = null;
    if (item.source?.kind === 'addon' && item.source.contentAddonRoot) {
      const file = path.join(item.source.contentAddonRoot, item.name);
      await noLinks(file);
      try { if ((await stat(file)).isFile()) editableSource = file; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    if ((modelSourceCounts.get(item.name) ?? 0) > 1)
      return { ...item, classes: [], placementIssue: 'ASSET_AMBIGUOUS', editableSource };
    return { ...item, editableSource };
  }));
  return { total: matches.length, results, nextOffset: end < matches.length ? end : null };
}

async function resourceHash(source: Source, name: string): Promise<string | undefined> {
  const resource = name + '_c';
  if (source.kind === 'addon') {
    const file = path.join(source.gameAddonRoot, resource);
    await noLinks(file);
    try { if ((await stat(file)).isFile()) return await hashFile(file); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return;
  }
  for await (const entry of packedEntries(source.directory)) {
    if (entry.resource !== resource) continue;
    if (!entry.preload.length && !entry.size) throw invalid();
    const hash = createHash('sha256').update(entry.preload);
    if (entry.size) hash.update(await bytes(entry.file, entry.offset, entry.size));
    return hash.digest('hex').toUpperCase();
  }
}

export async function readSoundEventBank(config: Config, projectId: string, name: string, sourceKind?: Source['kind']) {
  if (!validName(name, 'soundevent_bank')) throw new AppError('INVALID_ARGUMENT', '需要规范的 .vsndevts 资源路径。');
  const compiled = name + '_c';
  const maxLength = 4 * 1024 * 1024;
  let result: { source: Source; bytes: Buffer } | undefined;
  for (const source of uniqueAssetSources(config, projectId)) {
    if (sourceKind && source.kind !== sourceKind) continue;
    let content: Buffer | undefined;
    if (source.kind === 'vpk') {
      for await (const entry of packedEntries(source.directory)) {
        if (entry.resource !== compiled) continue;
        if (entry.size + entry.preload.length > maxLength) throw new AppError('RESOURCE_INPUT_LIMIT', '声音事件库超过 4 MiB。');
        content = entry.size ? Buffer.concat([entry.preload, await bytes(entry.file, entry.offset, entry.size)]) : entry.preload;
        break;
      }
    } else {
      const file = path.join(source.gameAddonRoot, compiled);
      await noLinks(file);
      try {
        const info = await stat(file);
        if (!info.isFile() || info.size > maxLength) throw new AppError('RESOURCE_INPUT_LIMIT', '声音事件库必须是 4 MiB 内的文件。');
        content = await bytes(file, 0, info.size);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    if (!content) continue;
    if (result) throw new AppError('ASSET_AMBIGUOUS', '多个资源来源含有同名声音事件库：' + name);
    result = { source, bytes: content };
  }
  if (!result) throw new AppError('ASSET_NOT_FOUND', '配置的资源来源中没有声音事件库：' + name);
  return result;
}

export async function discoveredHash(config: Config, projectId: string, name: string) {
  if (!validName(name, 'material') && !validName(name, 'model')) throw invalid();
  return configuredResourceHash(config, projectId, name);
}
export async function smartPropHash(config: Config, projectId: string, name: string) {
  if (!validName(name, 'smartprop')) throw new AppError('SMARTPROP_RESOURCE_INVALID', 'SmartProp 资源路径无效。');
  return configuredResourceHash(config, projectId, name);
}
export async function probeAssetBytes(config: Config, projectId: string, name: string, kind: 'smartprop' | 'model') {
  if (!validName(name, kind)) throw new AppError('INVALID_ARGUMENT', '资源路径无效。');
  const compiled = name + '_c';
  const limit = 32 * 1024 * 1024;
  const checkSize = (size: number) => {
    if (size === 0 || size > limit) throw new AppError('RESOURCE_INPUT_LIMIT', '编译资源必须为非空且不超过 32 MiB。');
  };
  let result: Buffer | undefined;
  for (const source of uniqueAssetSources(config, projectId)) {
    let content: Buffer | undefined;
    if (source.kind === 'vpk') {
      for await (const entry of packedEntries(source.directory)) {
        if (entry.resource !== compiled) continue;
        checkSize(entry.preload.length + entry.size);
        content = entry.size ? Buffer.concat([entry.preload, await bytes(entry.file, entry.offset, entry.size)]) : entry.preload;
        break;
      }
    } else {
      const file = path.join(source.gameAddonRoot, compiled);
      await noLinks(file);
      try {
        const info = await stat(file);
        if (!info.isFile()) continue;
        checkSize(info.size);
        content = await bytes(file, 0, info.size);
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    if (!content) continue;
    if (result) throw new AppError('ASSET_AMBIGUOUS', '多个资源来源含有同名条目：' + name);
    result = content;
  }
  if (!result) throw new AppError('ASSET_NOT_FOUND', '配置的搜索来源中没有资源：' + name);
  return result;
}
export async function particleHash(config: Config, projectId: string, name: string) {
  if (!/^particles\/(?:[\w-]+\/)*[\w-]+\.vpcf$/.test(name)) throw invalid();
  return configuredResourceHash(config, projectId, name);
}
export async function environmentResourceHash(config: Config, projectId: string, name: string) {
  if (!validName(name, 'material') && !(name.length <= 256 && /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.vpost$/.test(name)))
    throw new AppError('ENVIRONMENT_RESOURCE_INVALID', '环境资源名无效。');
  return configuredResourceHash(config, projectId, name);
}
function uniqueAssetSources(config: Config, projectId: string) {
  const sources = project(config, projectId).assetSources ?? [];
  return new Map(sources.map(source => [location(source), source])).values();
}
async function configuredResourceHash(config: Config, projectId: string, name: string) {
  let found: string | undefined;
  for (const source of uniqueAssetSources(config, projectId)) {
    const hash = await resourceHash(source, name);
    if (!hash) continue;
    if (found) throw new AppError('ASSET_AMBIGUOUS', '多个资源来源含有同名条目：' + name);
    found = hash;
  }
  if (!found) throw new AppError('ASSET_NOT_FOUND', '配置的搜索来源中没有资源：' + name);
  return found;
}
export async function modelHash(config: Config, projectId: string, cls: z.infer<typeof propClass>, model: string) {
  const entry = project(config, projectId).modelAssets?.find(r => r.model === model);
  if (!entry && cls === 'prop_static') return discoveredHash(config, projectId, model);
  if (!entry || !entry.classes.includes(cls)) throw invalid();
  try {
    const hash = await resourceHash(entry.source, model);
    if (hash) return hash;
  } catch { throw invalid(); }
  throw invalid();
}
