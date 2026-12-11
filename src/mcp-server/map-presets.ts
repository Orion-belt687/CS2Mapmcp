import path from 'node:path';
import { z } from 'zod';
import type { Config } from './config.js';
import { mapPreset, type MapPreset } from './map-preset-schemas.js';
import { receipt, sourceRelative, registeredCreations, type RegistryIssue } from './map-registry.js';
import { buildTask } from './build-schemas.js';
import { digest } from './script-project-fs.js';
import { AppError } from './schemas.js';

type Project = Config['projects'][number];
type Receipt = z.infer<typeof receipt>;
const issuesByProject = new WeakMap<Project, RegistryIssue[]>();
export const presetIssues = (p: Project) => issuesByProject.get(p) ?? [];
export const presetHash = (preset: MapPreset) => digest(JSON.stringify(preset));
export function selectedPreset(p: Project, presetId: string) {
  const preset = p.mapPresets?.find(item => item.presetId === presetId);
  if (!preset) throw new AppError('MAP_PRESET_NOT_FOUND', '项目未登记此新图预设。');
  return preset;
}
export function presetScriptPaths(mapId: string) {
  const folder = path.posix.dirname(sourceRelative(mapId));
  const resourceRoot = folder + '/script-resource';
  return { folder, resourceRoot, asset: 'maps/scripts/' + mapId + '.vjs',
    entry: resourceRoot + '/maps/scripts/' + mapId + '.js', tsconfig: resourceRoot + '/tsconfig.json' };
}
export function provision(p: Project, saved: Receipt) {
  if (!saved.preset) return null;
  const preset = selectedPreset(p, saved.preset.presetId);
  if (presetHash(preset) !== saved.preset.snapshotId) throw new AppError('MAP_PRESET_CHANGED', '新图预设版本已变化；需要审查登记迁移。');
  if (preset.templateId !== saved.templateId) throw new AppError('MAP_PRESET_CHANGED', '预设模板与建图登记不符。');
  const mapId = saved.mapId, script = presetScriptPaths(mapId), mapPath = sourceRelative(mapId);
  if (saved.preset.script && (!p.scripts || !preset.scriptBuild || !preset.starter))
    throw new AppError('PRESET_SCRIPT_NOT_CONFIGURED', '启用脚本需要项目 API、预设脚本构建和 starter 配置。');
  const values: Record<string, string> = { mapId, mapPath, mapDirectory: script.folder,
    scriptSource: script.entry, scriptEntry: script.asset.slice(0, -4) + '.js', scriptArtifact: script.asset + '_c' };
  function expand(value: string) {
    const rendered = value.replace(/\{(mapId|mapPath|mapDirectory|scriptSource|scriptEntry|scriptArtifact)\}/g, (_, name) => values[name]);
    if (/\{(?!work\}|output\})[^}]*\}/.test(rendered)) throw new AppError('BUILD_TEMPLATE_INVALID', '新图预设包含未知占位符。');
    return rendered;
  }
  function task(template: MapPreset['mapBuild'], suffix: string) {
    const args = template.args.map(expand);
    if (saved.preset!.script) args.push('--script-source', script.entry, '--script-entry', values.scriptEntry);
    return buildTask.parse({ ...template, taskId: mapId + '.' + suffix, mapId, args,
      versionArgs: template.versionArgs.map(expand), inputs: template.inputs.map(expand),
      workingDirectory: expand(template.workingDirectory), outputDirectory: expand(template.outputDirectory), artifacts: template.artifacts.map(expand) });
  }
  const mapBuild = task(preset.mapBuild, 'map');
  if (!mapBuild.args.some(arg => [mapPath, '{work}/' + mapPath].includes(arg.replaceAll('\\', '/'))))
    throw new AppError('BUILD_TEMPLATE_INVALID', '地图构建预设必须引用 {mapPath}。');
  const scriptBuild = saved.preset.script ? task(preset.scriptBuild!, 'script') : null;
  const target = { mapId, gameAddonRoot: preset.gameAddonRoot, mapTaskId: mapBuild.taskId,
    ...(preset.extraArtifacts?.length ? { extraArtifacts: preset.extraArtifacts } : {}),
    ...(scriptBuild ? { scriptTaskId: scriptBuild.taskId, scriptArtifact: script.asset + '_c' } : {}) };
  const scriptId = mapId + '.script';
  return { buildTasks: scriptBuild ? [mapBuild, scriptBuild] : [mapBuild], deploymentTarget: target,
    script: scriptBuild ? { scriptId, file: { scriptId, path: script.entry },
      project: { scriptProjectId: scriptId, sourceRoot: script.resourceRoot, entry: script.entry, tsconfigPath: script.tsconfig,
        replacedApiDeclarations: [], ambientDeclarations: [], allowedPackages: [] },
      profile: { profileId: scriptId, mapId, scriptProjectId: scriptId, scriptEntityName: 'preset_script',
        scriptAsset: script.asset, scriptArtifactRoot: preset.gameAddonRoot, resourceRoot: script.resourceRoot, resources: [] },
      textFiles: [{ fileId: scriptId, path: script.entry }, { fileId: mapId + '.tsconfig', path: script.tsconfig }] } : null };
}

function checkEntry<T>(list: T[], item: T, id: keyof T) {
  const existing = list.find(value => value[id] === item[id]);
  if (existing && JSON.stringify(existing) !== JSON.stringify(item)) throw new AppError('MAP_PRESET_CONFLICT', '自动登记与已有配置冲突：' + String(item[id]));
}
export function activatePreset(p: Project, saved: Receipt, apply = true) {
  const generated = provision(p, saved);
  if (!generated) return null;
  for (const task of generated.buildTasks) checkEntry(p.buildTasks, task, 'taskId');
  checkEntry(p.deploymentTargets ?? [], generated.deploymentTarget, 'mapId');
  if (generated.script) {
    checkEntry(p.scripts!.files, generated.script.file, 'scriptId');
    checkEntry(p.scripts!.projects, generated.script.project, 'scriptProjectId');
    checkEntry(p.analysisProfiles, generated.script.profile, 'profileId');
    for (const file of generated.script.textFiles) checkEntry(p.textFiles, file, 'fileId');
  }
  if (!apply) return generated;
  for (const task of generated.buildTasks) if (!p.buildTasks.some(value => value.taskId === task.taskId)) p.buildTasks.push(task);
  if (!p.deploymentTargets?.some(value => value.mapId === saved.mapId)) (p.deploymentTargets ??= []).push(generated.deploymentTarget);
  if (generated.script) {
    if (!p.scripts!.files.some(value => value.scriptId === generated.script!.scriptId)) p.scripts!.files.push(generated.script.file);
    if (!p.scripts!.projects.some(value => value.scriptProjectId === generated.script!.scriptId)) p.scripts!.projects.push(generated.script.project);
    if (!p.analysisProfiles.some(value => value.profileId === generated.script!.scriptId)) p.analysisProfiles.push(generated.script.profile);
    for (const file of generated.script.textFiles) if (!p.textFiles.some(value => value.fileId === file.fileId)) p.textFiles.push(file);
  }
  return generated;
}
export async function hydratePresets(config: Config) {
  for (const p of config.projects) {
    const issues: RegistryIssue[] = [];
    for (const map of await registeredCreations(p.rootPath, p.projectId, issues)) {
      if (!map.creation.preset) continue;
      try { activatePreset(p, map.creation); }
      catch (error) { issues.push({ mapId: map.mapId, file: path.join(p.rootPath, path.dirname(map.path), '.mcp-map.json'),
        code: error instanceof AppError ? error.code : 'MAP_REGISTRATION_INVALID' }); }
    }
    issuesByProject.set(p, issues);
  }
}
