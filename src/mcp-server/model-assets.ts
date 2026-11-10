import { open } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { project, type Config } from './config.js';
import { hashFile, noLinks } from './patches.js';
import { modelRegistration, propClass } from './model-schemas.js';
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
async function packedModelHash(directory: string, resource: string) {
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
        if (ext !== 'vmdl_c' || folder + '/' + name + '.' + ext !== resource) continue;
        const inline = archive === 0x7fff;
        const file = inline ? directory : directory.replace(/_dir\.vpk$/i, '_' + String(archive).padStart(3, '0') + '.vpk');
        const hash = createHash('sha256').update(tree.subarray(i - preload, i));
        if (!preload && !size) throw invalid();
        if (size) hash.update(await bytes(file, inline ? 28 + tree.length + offset : offset, size));
        return hash.digest('hex').toUpperCase();
      }
    }
  }
  throw invalid();
}

export async function modelHash(config: Config, projectId: string, cls: z.infer<typeof propClass>, model: string) {
  const entry: z.infer<typeof modelRegistration> | undefined = project(config, projectId).modelAssets?.find(r => r.model === model);
  if (!entry || !entry.classes.includes(cls)) throw invalid();
  const resource = model + '_c';
  try {
    if (entry.source.kind === 'vpk') return await packedModelHash(entry.source.directory, resource);
    const file = path.join(entry.source.gameAddonRoot, resource);
    await noLinks(file);
    return await hashFile(file);
  } catch { throw invalid(); }
}
