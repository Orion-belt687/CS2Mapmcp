import path from 'node:path';
import { readFile, realpath, stat } from 'node:fs/promises';
import { z } from 'zod';
import { workspace } from '../mcp-server/config.js';
import { AppError } from '../mcp-server/schemas.js';
import { noLinks } from '../mcp-server/patches.js';

export const debugId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const relative = z.string().min(1).max(512).refine(s => !path.isAbsolute(s) && !/[\x00-\x1f:]/.test(s) &&
  !s.replaceAll('\\', '/').split('/').some(p => p === '..'), '必须为根目录内的相对路径');
export const profileSchema = z.object({ profileId: debugId, projectId: debugId, addon: z.string().regex(/^[a-z0-9_]{1,64}$/),
  map: relative.refine(s => /^maps\/[a-zA-Z0-9_/-]+\.vmap$/.test(s)),
  logs: z.array(z.object({ logId: debugId, sourceKind: z.enum(['runtime', 'build', 'manual']),
    root: z.enum(['game', 'imports']), path: relative.refine(s => /\.(?:log|txt)$/i.test(s)) }).strict()).min(1).max(8)
}).strict();
export const configSchema = z.object({ configVersion: z.literal(1), gameRoot: z.string().refine(path.isAbsolute).optional(),
  launchVia: z.enum(['direct', 'steam']).default('direct'), steamExecutable: z.string().refine(path.isAbsolute).optional(),
  profiles: z.array(profileSchema).min(1).max(32) }).strict();
export type DebugConfig = z.infer<typeof configSchema>;
export type DebugProfile = z.infer<typeof profileSchema>;
export const debugRoot = path.join(workspace, '.local/p4');
export function within(root: string, file: string) {
  const r = path.relative(root, file);
  return r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r);
}
export function debugConfigPath() { return path.resolve(process.env.CS2_MCP_DEBUG_CONFIG ?? path.join(workspace, 'config/debug.local.json')); }
export async function loadDebugConfig(file = debugConfigPath()): Promise<DebugConfig> {
  let bytes: string;
  try { bytes = await readFile(file, 'utf8'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError('DEBUG_NOT_CONFIGURED', '缺少本机调试配置；请准备 config/debug.local.json，或设置 CS2_MCP_DEBUG_CONFIG。'); throw e; }
  const config = configSchema.parse(JSON.parse(bytes));
  if (new Set(config.profiles.map(p => p.profileId)).size !== config.profiles.length || config.profiles.some(p =>
    new Set(p.logs.map(l => l.logId)).size !== p.logs.length || new Set(p.logs.map(l => `${l.root}:${l.path.toLowerCase()}`)).size !== p.logs.length))
    throw new AppError('DEBUG_CONFIG_INVALID', '调试配置的 profileId、logId 或日志路径重复。');
  return config;
}
export async function resolveProfile(config: DebugConfig, profileId: string) {
  const profile = config.profiles.find(p => p.profileId === profileId);
  if (!profile) throw new AppError('DEBUG_PROFILE_NOT_FOUND', '调试配置未登记。');
  const configuredRoot = process.env.CS2_GAME_ROOT || config.gameRoot;
  if (!configuredRoot) throw new AppError('CS2_GAME_ROOT_NOT_CONFIGURED', '请在本机配置填写 gameRoot，或设置 CS2_GAME_ROOT；项目不预设 CS2 安装盘符。');
  if (!path.isAbsolute(configuredRoot) || /^(?:\\\\|\/\/)/.test(configuredRoot)) throw new AppError('PATH_NOT_ALLOWED', 'gameRoot 必须是本机绝对路径，不能是网络或设备路径。');
  const resolveInput = async (file: string) => {
    try { return await realpath(file); }
    catch (e) {
      if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? ''))
        throw new AppError('DEBUG_INPUT_INVALID', '登记的安装、addon 目录或地图不存在；请核对 gameRoot 与 profile。');
      throw e;
    }
  };
  const gameRoot = await resolveInput(configuredRoot), installRoot = path.dirname(gameRoot);
  const executable = path.join(gameRoot, 'bin/win64/cs2.exe');
  const contentRoot = path.join(installRoot, 'content/csgo_addons', profile.addon);
  const outputRoot = path.join(gameRoot, 'csgo_addons', profile.addon);
  const mapPath = path.resolve(contentRoot, profile.map);
  for (const file of [executable, contentRoot, outputRoot, mapPath]) {
    await noLinks(file);
    const actual = await resolveInput(file);
    if (!within(installRoot, actual)) throw new AppError('PATH_NOT_ALLOWED', '调试工程路径越过当前安装。');
  }
  if (!(await stat(executable)).isFile() || !(await stat(mapPath)).isFile()) throw new AppError('DEBUG_INPUT_INVALID', '缺少 CS2 可执行文件或登记源地图。');
  const args = ['-tools', '-addon', profile.addon, '-condebug'];
  let launcher = { method: 'direct' as 'direct' | 'steam', executable, args, workingDirectory: gameRoot };
  if (config.launchVia === 'steam') {
    const client = process.env.CS2_STEAM_EXE || config.steamExecutable;
    if (!client) throw new AppError('STEAM_CLIENT_NOT_CONFIGURED', 'Steam 启动方式需要 steamExecutable 或 CS2_STEAM_EXE；不从游戏库位置推断客户端路径。');
    if (!path.isAbsolute(client) || /^(?:\\\\|\/\/)/.test(client) || path.basename(client).toLowerCase() !== 'steam.exe')
      throw new AppError('PATH_NOT_ALLOWED', 'Steam 客户端必须是登记的本机 steam.exe 绝对路径。');
    await noLinks(client); const actual = await resolveInput(client);
    if (!(await stat(actual)).isFile()) throw new AppError('DEBUG_INPUT_INVALID', '登记的 Steam 客户端不是普通文件。');
    launcher = { method: 'steam', executable: actual, args: ['-applaunch', '730', ...args], workingDirectory: path.dirname(actual) };
  }
  return { profile, gameRoot, executable, args, launcher, contentRoot, outputRoot, mapPath };
}
export async function resolveLog(gameRoot: string, log: DebugProfile['logs'][number]) {
  const base = log.root === 'game' ? gameRoot : path.join(debugRoot, 'imports');
  const file = path.resolve(base, log.path);
  if (!within(base, file) || /^(?:\\\\|\/\/)/.test(file)) throw new AppError('PATH_NOT_ALLOWED', '日志路径越界。');
  await noLinks(file);
  try { if (!within(base, await realpath(file))) throw new AppError('PATH_NOT_ALLOWED', '日志真实路径越界。'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return file;
}
