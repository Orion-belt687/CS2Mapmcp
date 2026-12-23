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
  register('addon_create', '创建独立 CS2 addon 及可直接编辑的白天起步图，自动登记固定构建与部署目标。需本机启用 addonCreation、用户要求创建且 CS2/Hammer 已关闭；现有 addon 不可覆盖。', addonInput, input => createAddon(config, input),
    { readOnlyHint: false, idempotentHint: false, openWorldHint: true });

  register('project_inspect', '列出项目配置的地图及 adapter 可用状态。', z.object({ projectId: id }).strict(), async ({ projectId }) => {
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

  register('build_start', '执行已审查并启用的固定构建任务，在 .local 副本准备输入，可叠加本项目文本候选和 valve_map 任务绑定的地图编辑候选；异步记录工具/输入/日志/产物，不安装依赖、不部署或运行游戏。构建配置是可执行代码，仅在用户要求构建时调用。', buildStartInput, input => startBuild(config, input), { readOnlyHint: false, idempotentHint: false, openWorldHint: true });

  register('build_status', '查询指定项目构建记录及有限脱敏诊断，复核产物/日志哈希；成功只代表隔离构建，不代表已部署或游戏验证。', buildStatusInput, input => statusBuild(config, input));

  register('deploy_preview', '按登记清单预览地图、可选脚本及额外编译资源，最多 32 项。地图用 mapBuildId，脚本用 scriptBuildId；其他任务用 extraBuilds:[{taskId,buildId}]，同一构建的多个产物只传一次。保存来源哈希、目标原状态及恢复信息。', deployPreviewInput, input => previewDeploy(config, input), { readOnlyHint: false, idempotentHint: false });

  register('deploy_apply', '关闭 CS2/Hammer 后，按预览备份并安装整套试玩产物，返回逐项进度和恢复参数；只接受部署 ID。readyToLoad 仅表示文件就绪，runtime 列出声音库手动 Recompile/Reload 与试听步骤。', deploymentInput, input => changeDeploy(config, 'apply', input), { readOnlyHint: false, destructiveHint: true });

  register('deploy_restore', '关闭 CS2/Hammer 后，按部署 ID 恢复原文件并移除本次新增的匹配文件，报告后续修改冲突。', deploymentInput, input => changeDeploy(config, 'restore', input), { readOnlyHint: false, destructiveHint: true });
}
