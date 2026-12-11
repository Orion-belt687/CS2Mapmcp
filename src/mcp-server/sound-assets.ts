import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { type Config, project } from './config.js';
import { readSoundEventBank } from './model-assets.js';
import { noLinks } from './patches.js';
import { parseResourceKv3 } from './resource-declarations.js';
import { AppError, id } from './schemas.js';

const run = promisify(execFile);
export const soundEventListInput = z.strictObject({
  projectId: id,
  bank: z.string().min(1).max(256),
  query: z.string().trim().max(160).default(''),
  offset: z.int().nonnegative().default(0),
  limit: z.int().min(1).max(100).default(20),
});

export async function soundBankNames(config: Config, projectId: string, bank: string, sourceKind?: 'addon' | 'vpk') {
  const gameRoot = project(config, projectId).soundToolsGameRoot;
  if (!gameRoot) throw new AppError('SOUND_TOOLS_NOT_CONFIGURED', '为工程配置 soundToolsGameRoot（CS2 的 game 目录）。');
  const executable = path.join(gameRoot, 'bin/win64/resourceinfo.exe');
  const csgo = path.join(gameRoot, 'csgo');
  await noLinks(executable);
  await noLinks(path.join(csgo, 'gameinfo.gi'));
  const { source, bytes } = await readSoundEventBank(config, projectId, bank, sourceKind);
  const directory = await mkdtemp(path.join(tmpdir(), 'cs2-mcp-sound-'));
  const file = path.join(directory, 'bank.vsndevts_c');
  let dump: string;
  try {
    await writeFile(file, bytes, { flag: 'wx' });
    try {
      ({ stdout: dump } = await run(executable, ['-game', csgo, '-i', file, '-b', 'DATA', '-baremode'],
        { cwd: path.dirname(executable), timeout: 15000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }));
    } catch {
      throw new AppError('SOUND_RESOURCE_READ_FAILED', 'Valve resourceinfo 无法读取声音事件库。');
    }
  } finally {
    await unlink(file).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
    await rmdir(directory);
  }
  let root: unknown;
  try { ({ root } = parseResourceKv3(dump)); }
  catch { throw new AppError('SOUND_FORMAT_UNSUPPORTED', '事件库 DATA 超出支持的 KV3 结构。'); }
  if (!root || Array.isArray(root) || typeof root !== 'object') throw new AppError('SOUND_FORMAT_UNSUPPORTED', '事件库需要 KV3 对象。');
  const names = Object.keys(root).filter(name => /^[A-Za-z0-9_.-]{1,160}$/.test(name)).sort((a, b) => a.localeCompare(b, 'en'));
  return { bank, source, sha256: createHash('sha256').update(bytes).digest('hex').toUpperCase(), names };
}

export async function listSoundEvents(config: Config, input: z.infer<typeof soundEventListInput>) {
  const bank = await soundBankNames(config, input.projectId, input.bank);
  const needle = input.query.toLowerCase();
  const names = bank.names.filter(name => name.toLowerCase().includes(needle));
  const end = input.offset + input.limit;
  return { ...bank,
    total: names.length, nextOffset: end < names.length ? end : null, names: names.slice(input.offset, end) };
}
