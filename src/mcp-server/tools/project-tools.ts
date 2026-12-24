import { z } from 'zod';
import { runProcess } from '../adapter.js';
import { buildStartInput, buildStatusInput } from '../build-schemas.js';
import { startBuild, statusBuild } from '../build-tools.js';
import { project, projectMaps, type Config } from '../config.js';
import { discoverDebug } from '../debug-tools.js';
import { previewDeploy, changeDeploy, deploymentInput, previewInput as deployPreviewInput } from '../deployment.js';
import type { RegistryIssue } from '../map-registry.js';
import { id } from '../schemas.js';
import type { RegisterTool } from './register-tool.js';
import { addonInput, createAddon } from '../addon-creation.js';

export function registerProjectTools(register: RegisterTool, config: Config) {
  register('addon_create', '创建 addon 和白天起步图，登记构建与部署。须启用 addonCreation、用户要求创建且 CS2/Hammer 已关闭，禁止覆盖现有 addon。', addonInput, input => createAddon(config, input),
    { readOnlyHint: false, idempotentHint: false, openWorldHint: true });

  register('project_inspect', '核对地图、adapterAvailable、写入权限、构建任务及部署目标。', z.object({ projectId: id }).strict(), async ({ projectId }) => {
    const p = project(config, projectId);
    const registrationIssues: RegistryIssue[] = [];
    let querySupport: string[] = [];
    let adapterAvailable = false;
    try { querySupport = z.object({ schemaVersion: z.literal(1), queries: z.array(z.string()) }).parse(await runProcess(['capabilities'])).queries; adapterAvailable = true; } catch { /* reported explicitly */ }
    return { projectId, mapTemplates: p.mapTemplates ?? [], mapPresets: p.mapPresets?.map(preset => ({ presetId: preset.presetId, description: preset.description, templateId: preset.templateId, starter: preset.starter ?? null, scriptAvailable: !!preset.scriptBuild && !!p.scripts })) ?? [], maps: (await projectMaps(p, registrationIssues)).map(m => ({ mapId: m.mapId })), registrationIssues, adapterAvailable, querySupport, readOnly: false, patchSupport: ['plan', 'candidate', 'commit', 'restore'], sourceOverwriteSupported: true, sourceWritesEnabled: p.sourceWritesEnabled,
      textWritesEnabled: p.textWritesEnabled, textFiles: p.textFiles, textSupport: ['read', 'create_candidate', 'commit_candidate', 'restore_backup', 'create_batch', 'check_candidates', 'commit_batch', 'restore_batch', 'recover_batch'],
      debug: await discoverDebug(config, projectId),
      deploymentTargets: p.deploymentTargets ?? [],
      buildTasks: p.buildTasks.map(t => ({ taskId: t.taskId, kind: t.kind, mapId: t.mapId, enabled: t.enabled })),
      logProfiles: p.logProfiles.map(x => ({ profileId: x.profileId, analysisProfileId: x.analysisProfileId, phases: x.phases.map(v => ({ phaseId: v.phaseId })), bundles: x.bundles.map(v => ({ bundleId: v.bundleId })) })),
      analysisProfiles: p.analysisProfiles.map(x => ({ profileId: x.profileId, mapId: x.mapId, scriptProjectId: x.scriptProjectId, scriptEntityName: x.scriptEntityName, scriptAsset: x.scriptAsset, resources: x.resources })), scriptsConfigured: !!p.scripts, scripts: p.scripts?.files.map(s => ({ scriptId: s.scriptId })) ?? [],
      scriptSupport: p.scripts ? ['api_lookup', 'check', 'check_project', 'api_capture', 'api_list', 'api_read', 'api_diff'] : [],
      scriptProjects: p.scripts?.projects.map(s => ({ scriptProjectId: s.scriptProjectId, entry: s.entry })) ?? [] };
  });

  register('build_start', '构建配置可执行代码，仅按用户要求运行已审查且启用的任务。副本可叠加文本候选；valve_map 用 mapCandidate 传同图最终候选。只构建，不装依赖、部署或启动游戏。', buildStartInput, input => startBuild(config, input), { readOnlyHint: false, idempotentHint: false, openWorldHint: true });

  register('build_status', '查隔离构建进度及脱敏诊断，复核产物和日志哈希。部署与游戏表现另验。', buildStatusInput, input => statusBuild(config, input));

  register('deploy_preview', '预览登记产物及回退信息，最多 32 项。地图传 mapBuildId，脚本传 scriptBuildId，其他任务用 extraBuilds，每次构建只列一次。', deployPreviewInput, input => previewDeploy(config, input), { readOnlyHint: false, idempotentHint: false });

  register('deploy_apply', '用户授权并关闭 CS2/Hammer 后，按预览的 deploymentId 备份并安装试玩包。readyToLoad 仅指文件就绪；有声音库须转告 runtime.manualSteps，手动 Recompile/Reload 并试听。', deploymentInput, input => changeDeploy(config, 'apply', input), { readOnlyHint: false, destructiveHint: true });

  register('deploy_restore', '用户授权并关闭 CS2/Hammer 后，按部署 ID 恢复原文件，移除本次新增且匹配的文件，报告冲突。', deploymentInput, input => changeDeploy(config, 'restore', input), { readOnlyHint: false, destructiveHint: true });
}
