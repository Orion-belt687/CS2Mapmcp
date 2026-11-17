import path from 'node:path';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { z } from 'zod';
import { AppError, id, snapshot } from './schemas.js';

export const newMapId = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/)
  .refine(v => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(v), '保留文件名');
export const receipt = z.strictObject({ version: z.literal(1), projectId: id, templateId: id, templateSnapshotId: snapshot,
  mapId: newMapId, planId: z.string().uuid() });
export const creationRoot = 'maps/mcp_created';
export const marker = '.mcp-map.json';
export const sourceRelative = (mapId: string) => creationRoot + '/' + mapId + '/' + mapId + '.vmap';
export const missing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';

export async function registeredCreations(root: string, projectId: string) {
  const directory = path.join(root, creationRoot);
  let entries;
  try {
    if (!(await lstat(directory)).isDirectory()) throw new AppError('PATH_NOT_ALLOWED', '建图目录必须是普通目录。');
    entries = await readdir(directory, { withFileTypes: true });
  } catch (err) { if (missing(err)) return []; throw err; }
  const maps = [];
  for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !newMapId.safeParse(entry.name).success) continue;
    const file = path.join(directory, entry.name, marker);
    try {
      if (!(await lstat(file)).isFile()) throw new AppError('CONFIG_INVALID', '新图登记文件无效。');
      const saved = receipt.parse(JSON.parse(await readFile(file,'utf8')));
      if (saved.projectId === projectId && saved.mapId === entry.name)
        maps.push({ mapId: saved.mapId, path: sourceRelative(saved.mapId) });
    } catch (err) { if (!missing(err)) throw err; }
  }
  return maps;
}
