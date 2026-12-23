import { marker, registeredCreations, type RegistryIssue } from './map-registry.js';
import { analysisProfile } from './binding-schemas.js';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AppError, id } from './schemas.js';
import { scriptProjectConfig } from './script-project-schemas.js';
import { textFileConfig } from './text-schemas.js';
import { logProfile, validateLogProfiles } from './log-profile-schemas.js';
import { buildTask } from './build-schemas.js';
import { assetSource, modelRegistration } from './model-schemas.js';
import { mapPreset, deploymentTarget } from './map-preset-schemas.js';

export const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const absolute = z.string().refine(path.isAbsolute, '必须为绝对路径');
const scripts = z.object({ apiDirectory: absolute,
  files: z.array(z.object({ scriptId: id, path: z.string().min(1) }).strict()), projects: z.array(scriptProjectConfig).default([]) }).strict();
const schema = z.object({ configVersion: z.literal(1),
  addonCreation: z.strictObject({ gameRoot: absolute, templatePath: absolute.optional() }).optional(),
  projects: z.array(z.object({ projectId: id,
  rootPath: absolute, analysisProfiles: z.array(analysisProfile).max(32).default([]), sourceWritesEnabled: z.boolean().default(false),
  mapTemplates: z.array(z.strictObject({ templateId: id, mapId: id, snapshotId: z.string().regex(/^[A-F0-9]{64}$/), description: z.string().min(1) })).max(32).optional(),
  mapPresets: z.array(mapPreset).max(32).optional(),
  assetSources: z.array(assetSource).max(16).optional(),
  soundToolsGameRoot: absolute.optional(),
  modelAssets: z.array(modelRegistration).max(256).optional(),
  textWritesEnabled: z.boolean().default(false), textFiles: z.array(textFileConfig).max(128).default([]), scripts: scripts.optional(),
  deploymentTargets: z.array(deploymentTarget).max(32).optional(),
  logProfiles: z.array(logProfile).max(16).default([]),
  buildTasks: z.array(buildTask).max(32).default([]),
  maps: z.array(z.object({ mapId: id, path: z.string().min(1) }).strict()) }).strict()) }).strict();
export type Config = z.infer<typeof schema>;
function expandConfigPaths(raw: any) {
  const expand = (value: string) => value.replace(/\$\{([^}]+)\}/g, (_, name: string) => {
    if (!['CS2_GAME_ROOT', 'MG_HACHIMI_ROOT'].includes(name) || !process.env[name])
      throw new AppError('CONFIG_ENV_NOT_SET', `配置路径需要环境变量 ${name}；也可在本机配置中填写绝对路径。`);
    return process.env[name]!;
  });
  if (typeof raw?.addonCreation?.gameRoot === 'string') raw.addonCreation.gameRoot = expand(raw.addonCreation.gameRoot);
  if (typeof raw?.addonCreation?.templatePath === 'string') raw.addonCreation.templatePath = expand(raw.addonCreation.templatePath);
  for (const p of Array.isArray(raw?.projects) ? raw.projects : []) {
    if (typeof p.rootPath === 'string') p.rootPath = expand(p.rootPath);
    if (typeof p.soundToolsGameRoot === 'string') p.soundToolsGameRoot = expand(p.soundToolsGameRoot);
    for (const source of [...(p.assetSources ?? []), ...(p.modelAssets ?? []).map((m: { source: unknown }) => m.source)]) {
      if (typeof source?.directory === 'string') source.directory = expand(source.directory);
      if (typeof source?.contentAddonRoot === 'string') source.contentAddonRoot = expand(source.contentAddonRoot);
      if (typeof source?.gameAddonRoot === 'string') source.gameAddonRoot = expand(source.gameAddonRoot);
    }
    for (const target of p.deploymentTargets ?? []) if (typeof target.gameAddonRoot === 'string') target.gameAddonRoot = expand(target.gameAddonRoot);
    if (p.mapScriptEntries !== undefined) {
      const entries = z.array(z.strictObject({ name: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), mapId: id,
        scriptEntityName: id, tsconfigPath: scriptProjectConfig.shape.tsconfigPath, gameAddonRoot: absolute.optional() })).max(32).parse(p.mapScriptEntries);
      if (!p.scripts) throw new AppError('CONFIG_INVALID','地图脚本入口需要本机脚本 API 配置。');
      for (const entry of entries) {
        const name = entry.name, file = 'maps/scripts/' + name + '.js';
        (p.textFiles ??= []).push({fileId:name,path:file});
        (p.scripts.files ??= []).push({scriptId:name,path:file});
        (p.scripts.projects ??= []).push({scriptProjectId:name,sourceRoot:'maps/scripts',entry:file,tsconfigPath:entry.tsconfigPath});
        (p.analysisProfiles ??= []).push({profileId:name,scriptProjectId:name,mapId:entry.mapId,scriptEntityName:entry.scriptEntityName,
          scriptAsset:'maps/scripts/' + name + '.vjs',scriptArtifactRoot:entry.gameAddonRoot});
      }
      delete p.mapScriptEntries;
    }
    if (typeof p.scripts?.apiDirectory === 'string') p.scripts.apiDirectory = expand(p.scripts.apiDirectory);
    for (const profile of Array.isArray(p.logProfiles) ? p.logProfiles : []) if (typeof profile.materialRoot === 'string') profile.materialRoot = expand(profile.materialRoot);
    for (const preset of p.mapPresets ?? []) if (typeof preset.gameAddonRoot === 'string') preset.gameAddonRoot = expand(preset.gameAddonRoot);
    for (const task of [...(Array.isArray(p.buildTasks) ? p.buildTasks : []), ...(p.mapPresets ?? []).flatMap((preset: any) => [preset.mapBuild, preset.scriptBuild].filter(Boolean))]) {
      if (typeof task.executable === 'string') task.executable = expand(task.executable);
      for (const field of ['args', 'versionArgs']) if (Array.isArray(task[field])) task[field] = task[field].map((v: unknown) => typeof v === 'string' ? expand(v) : v);
    }
  }
  return raw;
}
export async function loadConfig(): Promise<Config> {
  const config = schema.parse(expandConfigPaths(JSON.parse(await readFile(process.env.CS2_MCP_CONFIG ?? path.join(workspace, 'config/projects.local.json'), 'utf8'))));
  await (await import('./addon-creation.js')).hydrateAddons(config);
  if (new Set(config.projects.map(p => p.projectId)).size !== config.projects.length || config.projects.some(p => new Set(p.maps.map(m => m.mapId)).size !== p.maps.length))
    throw new AppError('CONFIG_INVALID', '项目或地图 ID 重复。');
  if (config.projects.some(p => p.scripts && new Set(p.scripts.files.map(s => s.scriptId)).size !== p.scripts.files.length))
    throw new AppError('CONFIG_INVALID', '脚本 ID 重复。');
  for (const p of config.projects) if (new Set(p.mapPresets?.map(item => item.presetId)).size !== (p.mapPresets?.length ?? 0) ||
      p.mapPresets?.some(item => !p.mapTemplates?.some(template => template.templateId === item.templateId)))
    throw new AppError('CONFIG_INVALID', '新图预设 ID 重复或引用的模板未登记。');
  await (await import('./map-presets.js')).hydratePresets(config);
  for (const p of config.projects) {
    if (new Set(p.mapTemplates?.map(t => t.templateId)).size !== (p.mapTemplates?.length ?? 0)
      || p.mapTemplates?.some(t => !p.maps.some(m => m.mapId === t.mapId)))
      throw new AppError('CONFIG_INVALID', '模板 ID 重复或模板源图未登记。');
    if (p.modelAssets && new Set(p.modelAssets.map(m => m.model)).size !== p.modelAssets.length)
      throw new AppError('CONFIG_INVALID', '模型资源登记重复。');
    if (new Set(p.buildTasks.map(v => v.taskId)).size !== p.buildTasks.length)
      throw new AppError('CONFIG_INVALID', '构建 taskId 重复。');
    if (new Set(p.deploymentTargets?.map(t => t.mapId)).size !== (p.deploymentTargets?.length ?? 0))
      throw new AppError('CONFIG_INVALID', '部署地图登记重复。');
    validateLogProfiles(p.logProfiles);
    if (new Set(p.logProfiles.map(v => v.profileId)).size !== p.logProfiles.length || p.logProfiles.some(v => v.analysisProfileId && !p.analysisProfiles.some(a => a.profileId === v.analysisProfileId)))
      throw new AppError('CONFIG_INVALID', '日志 profile ID 重复或关联 profile 未登记。');
    if (new Set(p.textFiles.map(f => f.fileId)).size !== p.textFiles.length || new Set(p.textFiles.map(f => f.path.replaceAll('\\', '/').toLowerCase())).size !== p.textFiles.length)
      throw new AppError('CONFIG_INVALID', '文本文件 ID 或路径重复。');
    const projects = p.scripts?.projects ?? [];
    const issues: RegistryIssue[] = [];
    const maps = p.analysisProfiles.length ? await projectMaps(p, issues) : p.maps;
    const knownMaps = new Set([...maps, ...issues].map(m => m.mapId));
    if (new Set(p.analysisProfiles.map(x => x.profileId)).size !== p.analysisProfiles.length || p.analysisProfiles.some(x => !knownMaps.has(x.mapId) || !projects.some(s => s.scriptProjectId === x.scriptProjectId) || new Set(x.resources.map(r => r.resourceId)).size !== x.resources.length)) throw new AppError('CONFIG_INVALID', '关联配置 ID、地图、脚本或资源登记无效。');
    if (new Set(projects.map(s => s.scriptProjectId)).size !== projects.length || projects.some(s => new Set(s.allowedPackages.map(p => p.name)).size !== s.allowedPackages.length))
      throw new AppError('CONFIG_INVALID', '脚本工程 ID 或允许的包名重复。');
  }
  return config;
}
export function project(config: Config, projectId: string) {
  const result = config.projects.find(p => p.projectId === projectId);
  if (!result) throw new AppError('PROJECT_NOT_FOUND', '项目未配置。');
  return result;
}
export async function projectMaps(p: Config['projects'][number], issues: RegistryIssue[] = []) {
  issues.push(...(await import('./map-presets.js')).presetIssues(p));
  const maps = [...p.maps];
  for (const m of await registeredCreations(p.rootPath, p.projectId, issues)) {
    if (maps.some(v => v.mapId.toLowerCase() === m.mapId.toLowerCase())) {
      issues.push({ mapId: m.mapId, file: path.join(p.rootPath, path.dirname(m.path), marker), code: 'MAP_REGISTRATION_CONFLICT' });
      continue;
    }
    maps.push(m);
  }
  return maps.filter(map => !issues.some(issue => issue.mapId.toLowerCase() === map.mapId.toLowerCase()));
}
export async function mapPath(config: Config, projectId: string, mapId: string) {
  const p = project(config, projectId);
  const issues: RegistryIssue[] = [];
  const m = (await projectMaps(p, issues)).find(m => m.mapId === mapId);
  const invalid = issues.find(issue => issue.mapId.toLowerCase() === mapId.toLowerCase());
  if (invalid) throw new AppError(invalid.code, '请检查地图登记：' + invalid.file);
  if (!m) throw new AppError('MAP_NOT_FOUND', '地图未配置。');
  try {
    const root = await realpath(p.rootPath);
    const resolved = await realpath(path.resolve(root, m.path));
    const relative = path.relative(root, resolved);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || path.extname(resolved).toLowerCase() !== '.vmap')
      throw new AppError('PATH_NOT_ALLOWED', '地图必须位于项目根目录内且扩展名为 .vmap。');
    if (!(await stat(resolved)).isFile()) throw new AppError('PATH_NOT_ALLOWED', '地图必须为普通文件。');
    return resolved;
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('MAP_READ_FAILED', '配置的地图路径无法读取。');
  }
}
