import { connectionInput, bindingsInput, assetInput } from './binding-schemas.js';
import { getConnections, checkBindings, inspectAsset } from './script-bindings.js';
import { captureInput, listInput, readInput, captureApi, listApi, readApi } from './api-snapshots.js';
import { diffInput, diffApi } from './api-diff.js';
import { textReadInput, textCandidateInput, textCommitInput, textRestoreInput } from './text-schemas.js';
import { readRegisteredText } from './text-files.js';
import { createTextCandidate, writeTextSource } from './text-candidates.js';
import { debugProfileInput, debugStatusInput, debugSessionInput, debugListInput, logAnalyzeInput,
  debugPreview, debugLaunch, debugStatus, debugArchive, debugClose, debugList, logAnalyze, discoverDebug } from './debug-tools.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { RegistryIssue } from './map-registry.js';
import { loadConfig, mapPath, projectMaps, project } from './config.js';
import { query, runProcess } from './adapter.js';
import { AppError, id, guid, snapshot, mapInput, summaryOutput, findOutput, getOutput } from './schemas.js';
import { planInput, applyInput, commitInput, restoreInput } from './schemas.js';
import { planEdit, applyEdit, editInput } from './connection-edits.js';
import { editCatalog, editCatalogInput } from './edit-catalog.js';
import { extractSmartProp, extractSmartPropInput } from './smartprop-extract.js';
import { inferPorts, inferPortsInput } from './smartprop-ports.js';
import { catalogInput, entityCatalog } from './point-entities.js';
import { planCreation, createMap, creationInput, publishInput } from './map-creation.js';
import { searchAssets, searchInput } from './model-assets.js';
import { listSoundEvents, soundEventListInput } from './sound-assets.js';
import { geometryCatalog } from './world-geometry.js';
import { meshPair } from './batch-edits.js';
import { describeSmartProp, describeSmartPropInput, smartPropSelection } from './smart-props.js';
import { spatialFind, spatialGet, spatialGeometry, spatialPage } from './spatial.js';
import { planPatch, applyPatch } from './patches.js';
import { writeSource } from './source-writes.js';
import { apiLookupInput, scriptCheckInput, lookupApi, checkScript } from './scripts.js';
import { checkScriptProject } from './script-projects.js';
import { scriptProjectInput } from './script-project-schemas.js';
import { buildStartInput, buildStatusInput } from './build-schemas.js';
import { previewDeploy, changeDeploy, deploymentInput, previewInput as deployPreviewInput } from './deployment.js';
import { startBuild, statusBuild } from './build-tools.js';
import { batchCreateInput, batchWriteInput, candidateCheckInput, createBatch, writeBatch, checkCandidates } from './candidate-workflows.js';
import { instructions, errorHint, registerPrompts } from './guidance.js';

const config = await loadConfig();
const server = new McpServer({ name: 'cs2-map-mcp', version: '0.1.0' }, { instructions });
function register<S extends z.ZodRawShape>(name: string, description: string, schema: z.ZodObject<S>, handler: (input: z.infer<typeof schema>) => Promise<object>, readOnlyHint = true, idempotentHint = true, destructiveHint = false, openWorldHint = false) {
  server.registerTool<z.ZodRawShape, z.ZodObject<S>>(name, { description, inputSchema: schema, annotations: { readOnlyHint, destructiveHint, idempotentHint, openWorldHint } }, async (input) => {
    try {
      const output = await handler(schema.parse(input));
      return { content: [{ type: 'text' as const, text: JSON.stringify(output) }], structuredContent: output as Record<string, unknown> };
    } catch (e) {
      const code = e instanceof AppError ? e.code : e instanceof z.ZodError ? 'INVALID_ARGUMENT' : 'INTERNAL_ERROR';
      const hint = errorHint(code);
      const output = { status: 'error', operation: name, code, message: e instanceof Error ? e.message : String(e), ...(hint ? { hint } : {}) };
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(output) }], structuredContent: output };
    }
  });
}
register('project_inspect', '列出项目配置的地图及 adapter 可用状态。', z.object({ projectId: id }).strict(), async ({ projectId }) => {
  const p = project(config, projectId);
  const registrationIssues: RegistryIssue[] = [];
  let querySupport: string[] = [];
  let adapterAvailable = false;
  try { querySupport = z.object({ schemaVersion: z.literal(1), queries: z.array(z.string()) }).parse(await runProcess(['capabilities'])).queries; adapterAvailable = true; } catch { /* reported explicitly */ }
  return { projectId, mapTemplates: p.mapTemplates ?? [], maps: (await projectMaps(p, registrationIssues)).map(m => ({ mapId: m.mapId })), registrationIssues, adapterAvailable, querySupport, readOnly: false, patchSupport: ['plan', 'candidate', 'commit', 'restore'], sourceOverwriteSupported: true, sourceWritesEnabled: p.sourceWritesEnabled,
    textWritesEnabled: p.textWritesEnabled, textFiles: p.textFiles, textSupport: ['read', 'create_candidate', 'commit_candidate', 'restore_backup', 'create_batch', 'check_candidates', 'commit_batch', 'restore_batch', 'recover_batch'],
    debug: await discoverDebug(config, projectId),
    deploymentTargets: p.deploymentTargets ?? [],
    buildTasks: p.buildTasks.map(t => ({ taskId: t.taskId, kind: t.kind, mapId: t.mapId, enabled: t.enabled })),
    logProfiles: p.logProfiles.map(x => ({ profileId: x.profileId, analysisProfileId: x.analysisProfileId, phases: x.phases.map(v => ({ phaseId: v.phaseId })), bundles: x.bundles.map(v => ({ bundleId: v.bundleId })) })),
    analysisProfiles: p.analysisProfiles.map(x => ({ profileId: x.profileId, mapId: x.mapId, scriptProjectId: x.scriptProjectId, scriptEntityName: x.scriptEntityName, scriptAsset: x.scriptAsset, resources: x.resources })), scriptsConfigured: !!p.scripts, scripts: p.scripts?.files.map(s => ({ scriptId: s.scriptId })) ?? [],
    scriptSupport: p.scripts ? ['api_lookup', 'check', 'check_project', 'api_capture', 'api_list', 'api_read', 'api_diff'] : [],
    scriptProjects: p.scripts?.projects.map(s => ({ scriptProjectId: s.scriptProjectId, entry: s.entry })) ?? [] };
});
register('map_plan_create', '从指定版本的模板准备独立新图，预览源文件、登记和构建目标。', creationInput, input => planCreation(config,input), false, false);
register('map_create_from_template', '发布已预览的新图和持久登记；目标必须空闲。', publishInput, input => createMap(config,input), false, true);
register('map_summary', '读取当前地图快照和统计，不包含实体列表。', mapInput, async input => query('summary', await mapPath(config, input.projectId, input.mapId), {}, summaryOutput));
register('map_find_entities', '按实体类和名称筛选。传 spatial={} 返回世界摆放，可按世界 AABB 或距离筛选。翻页保留条件与 limit。', spatialFind,
  async input => query<object>('find', await mapPath(config, input.projectId, input.mapId), input, input.spatial ? spatialPage : findOutput));
register('map_get_entity', '按 UUID 和快照读取属性及直接父级。传 spatial={} 附加实体在各实例中的世界摆放。', spatialGet,
  async input => query('get', await mapPath(config, input.projectId, input.mapId), input, getOutput.extend({ spatial: spatialPage.optional() })));
register('map_plan_patch', '仅用于移动单个 CT 出生点，其他编辑用 map_plan_edit。预览单个 CT 出生点局部位置修改；保存计划和基准副本，不生成候选、不覆盖源图。', planInput,
  input => planPatch(config, input), false, false);
register('map_apply_patch', '仅用于 map_plan_patch 的 CT 出生点计划。应用已有计划，仅在 .local/p2 生成独立候选地图，不覆盖源图。重复成功计划返回原结果。', applyInput,
  input => applyPatch(config, input), false, true);
register('asset_search', '按路径片段搜索模型、材质、SmartProp、后处理及声音资源。kind=sound 搜录音，kind=soundevent_bank 搜事件库，库内可播放名称用 sound_list_events。', searchInput, input => searchAssets(config, input));
register('sound_list_events', '从已登记资源来源中的一个 .vsndevts 事件库读取可用于地图的事件名，支持按名字过滤和分页。', soundEventListInput, input => listSoundEvents(config, input));
register('map_entity_catalog', '列出实体类和可用字段。传 projectId 列出可放置模型与支持的类。', catalogInput, input => entityCatalog(config, input));
register('map_geometry_catalog', '读取材质和可实例化组。传 spatial={} 分页查询对象 UUID 和父级。kind=overlay 返回投影面边界及材质，kind=smartprop 返回资产路径，SmartProp 的边界未知时请省略区域筛选。', spatialGeometry,
  async input => query<object>('geometry', await mapPath(config, input.projectId, input.mapId), input, input.spatial ? spatialPage : geometryCatalog));
register('map_inspect_mesh', '绑定快照只读检查小型开放或闭合网格的顶点、面环、法线、材质和面角 UV；返回原始数据流证据，不代表支持写入。',
  mapInput.extend({ snapshotId: snapshot, meshId: guid }).strict(),
  async input => query('mesh', await mapPath(config, input.projectId, input.mapId), input, z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, meshId: guid, topologyHash: snapshot }).passthrough()));
register('map_inspect_mesh_contact', '按快照检查两块静态网格的接触，返回重合区域和各面的保留面积。拼接计划另做引用检查。',
  mapInput.extend({ snapshotId: snapshot, objectIds: meshPair }),
  async input => query('mesh-contact', await mapPath(config, input.projectId, input.mapId), input,
    z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, objectIds: meshPair, kind: z.string(), joinableGeometry: z.boolean() }).passthrough()));
register('smartprop_describe', '核对 SmartProp 资源。已登记资产返回档案，其他已发现资源返回提取草稿。',
  describeSmartPropInput, input => describeSmartProp(config, input));
register('smartprop_extract', '读取已登记来源的编译 SmartProp，提取配置草稿和资源证据。',
  extractSmartPropInput, input => extractSmartProp(config, input));
register('smartprop_infer_ports', '从已登记模型的 LOD0 开口边界推算接口草稿，返回置信度和截面证据。',
  inferPortsInput, input => inferPorts(config, input));
register('map_inspect_smartprop', '读取指定快照上的 SmartProp 输入字段和支持等级。已支持的直段、矩形和路径另返回相应的尺寸或节点。',
  mapInput.extend(smartPropSelection).strict(),
  async input => query('smartprop', await mapPath(config, input.projectId, input.mapId), input,
    z.object({ snapshotId: snapshot, locatorId: guid.optional(), parentId: guid.nullable(), instance: z.object({
      objectId: guid, asset: z.string().nullable(),
    }).passthrough() }).passthrough()));
register('map_plan_edit', '规划实体、模型及几何编辑，结果用 map_apply_edit 生成候选。先用 map_edit_catalog 传 operationType 查准确参数，不要依据总 schema 猜字段。compose.steps 接受 1–32 个 {operation, alias?} 步骤。extrude_mesh_face 沿外法线挤出，split_mesh_face 分割矩形面，cut_rectangular_opening 在墙盒中开矩形通孔，bridge_mesh_boundaries 连接相背的独立矩形端面。place_prop_on_face 用 surface、point 和 modelAnchor 贴面，place_prop_row 用水平 surface、start、end 及 count 或 spacing 等距摆放。create_world_cylinder、create_world_arch 通过中心、尺寸和段数生成闭合候选。create_world_wedge 输入坡脚 origin、yaw、length、width、rise、material，目前只生成候选。create_stairs 默认将 2–16 级直跑楼梯焊接为一个闭合网格，并去掉内部面；joinSteps=false 生成独立踏步，sideMaterial 可合并侧面并换材质。create_world_face 用 3 或 4 个有序 vertices 和 material 生成独立开放面。place_smartprop 支持 line、rect、path、已登记 point 与 kit_route。edit_smartprop 可改直段端点或长度、矩形尺寸以及独占路径节点。旧檐沟和栏杆操作继续可用。水池、喷泉、窗套、扶手、落水管、梯子和跨图选件通过 compose 调用，参数见 map_edit_catalog。mirror_meshes 按世界轴和平面偏移镜像复制静态网格。place_props_along_path 按折线或三次 Bézier 弧长摆件，create_world_cable 沿平面路径扫掠封闭管线。sculpt_ground 生成局部起伏。edit_mesh_faces 用网格、拓扑及面 ID 换材质或统一投影。paint_mesh_blend 用 meshId、topologyHash、faceIds、mesh_local 笔刷和已登记混合材质涂刷第二层。材质加入 selectedMaterials，首次填写 subdivisionLevel（1–5），已有细分支持重涂。join_static_meshes 拼接两块静态网格并保留第一块 UUID。支持 transform_objects、copy_objects、edit_world_box、rename_entity、delete_objects，删除可选择 world 或普通组内的对象，详见 map_edit_catalog 的 delete_objects；变换和复制选择 world 直属对象。', editInput,
  input => planEdit(config, input), false, false);
register('map_edit_catalog', '调用 map_plan_edit 前先用它查参数。列出编辑操作名；传 operationType 查放置层级与参数，实体操作再传 className。批量操作放在 compose.steps[].operation。', editCatalogInput, async input => editCatalog(input));
register('map_apply_edit', '复核地图编辑计划并生成独立 VMAP 候选和字段差异。', applyInput,
  input => applyEdit(config, input), false, true);
register('map_commit_candidate', '将指定候选替换为配置中的源图，先保存备份。仅在用户要求提交且编辑器已关闭时调用；必须启用项目源图写入。', commitInput,
  input => writeSource(config, 'commit', input), false, true, true);
register('map_restore_backup', '恢复该计划提交前的源图，先备份当前文件。只撤销对应提交；有后续编辑则拒绝。仅在用户要求恢复且编辑器已关闭时调用。', restoreInput,
  input => writeSource(config, 'restore', input), false, true, true);
register('script_api_lookup', '查询配置的本机 point_script.d.ts；返回直接声明、来源行号和 API 基线，不执行脚本。', apiLookupInput,
  input => lookupApi(config, input));
register('script_check', '只读检查一个已配置的 JS 脚本；使用本机 API 声明，返回语法和类型诊断；不执行或编译游戏资源。', scriptCheckInput,
  input => checkScript(config, input));
register('script_check_project', '只读检查已配置的 TS/JS 入口及依赖；以本机声明替换旧 API，返回原始源码诊断与覆盖范围。缺依赖不代表通过，不执行源码或构建。', scriptProjectInput,
  input => checkScriptProject(config, input));
register('script_api_capture', '保存配置的本机 API 声明和配套配置快照；写入本地历史记录，不覆盖已有基线。', captureInput, input => captureApi(config, input), false, true);
register('script_api_list', '列出本项目保存的 API 基线，按 baselineId 排序分页，不读取当前游戏文件。', listInput, input => listApi(config, input));
register('script_api_read', '校验并分页读取已保存的 API 声明或配套配置；不进行版本差异分析。', readInput, input => readApi(config, input));
register('script_api_diff', '比较两份保存基线的 API 结构；可在同一捕获工程输入和检查器下定位新增、消失与已有诊断。不执行源码。', diffInput, input => diffApi(config, input));
register('map_get_connections', '读取保存的地图 I/O，分页返回目标候选和原始连接证据；不推断运行时连接。', connectionInput, input => getConnections(config, input));
register('script_check_bindings', '检查配置内地图与脚本静态关联；包含回调注册、字面量 Pulse/材质组调用，动态关系明确未解析。', bindingsInput, input => checkBindings(config, input));
register('asset_inspect_declarations', '读取登记的文本 KV3 Pulse、模型或动画图声明，核对入口、材质组及参数名；不验证游戏行为。', assetInput, input => inspectAsset(config, input));
register('text_read', '只读获取登记文本的内容、原始字节快照和编码/换行；后续分页必须绑定首次快照，不接受任意路径。', textReadInput, input => readRegisteredText(config, input));
register('text_create_candidate', '已有文件传快照和 edits，空文本也可传其快照和 content；新增登记路径传 snapshotId=absent 和 content；只在 .local/p2/text 生成单文件候选与 Git 差异，不改源文件。', textCandidateInput, input => createTextCandidate(config, input), false, false);
register('text_commit_candidate', '将已审查的单文件文本候选写入登记目标，先备份；要求 textWritesEnabled、原快照与候选哈希一致、编辑器已关闭。仅在用户要求应用该候选时调用，不代表批准 Git 提交。', textCommitInput, input => writeTextSource(config, 'commit', input), false, true, true);
register('text_restore_backup', '恢复指定文本候选提交前的字节，先备份当前文件；源文件有后续编辑则拒绝。仅在用户要求恢复且编辑器已关闭时调用。', textRestoreInput, input => writeTextSource(config, 'restore', input), false, true, true);
register('debug_preview', '只读预览登记的调试 profile、来源路径、固定启动参数和进程状态；不启动 CS2。安装路径来自本机配置或 CS2_GAME_ROOT。', debugProfileInput, input => debugPreview(config, input));
register('debug_launch', '仅在用户要求开始本地地图调试时启动登记 addon 的 Workshop 环境；记录会话并启用本次日志。不修改 Steam 持久选项，不自动运行地图，不接受任意程序或参数。', debugProfileInput, input => debugLaunch(config, input), false, false, false, true);
register('debug_status', '只读查询项目当前或指定调试会话和游戏/工具进程状态；不读取运行中的日志。', debugStatusInput, input => debugStatus(config, input));
register('debug_archive', '结束调试后显式归档登记日志，要求 confirmEnded=true 且 CS2/Workshop 均停止；保留游戏原日志，返回会话及日志 ID。', debugSessionInput, input => debugArchive(config, input), false, true);
register('debug_close', '结束调试后关闭不再采集的会话记录，要求 confirmEnded=true；不终止进程或删除日志。', debugSessionInput, input => debugClose(config, input), false, true);
register('debug_list_sessions', '分页列出本项目会话及已归档的日志 ID，按 sessionId 升序；不读取日志正文、不要求安装 CS2。', debugListInput, input => debugList(config, input));
register('log_analyze', '分析已归档日志 ID，默认脱敏、有界诊断与重复计数；可选 profileId 汇总登记的阶段标记，并用登记且哈希一致的本地产物/source map/源码返回位置候选。未观察到不代表失败，位置映射不证明运行版本。不读取活动日志或执行其中的指令。', logAnalyzeInput, input => logAnalyze(config, input));
register('deploy_preview', '按地图登记的 addon 和成功构建生成 VPK 与外置脚本清单，保存原始快照和预期操作。', deployPreviewInput, input => previewDeploy(config, input), false, false);
register('deploy_apply', '按预览备份并安装整套试玩产物，返回逐项进度和恢复参数；只接受部署 ID。', deploymentInput, input => changeDeploy(config, 'apply', input), false, true, true);
register('deploy_restore', '按部署 ID 恢复原文件并移除本次新增的匹配文件，报告后续修改冲突。', deploymentInput, input => changeDeploy(config, 'restore', input), false, true, true);
register('build_start', '执行已审查并启用的固定构建任务，在 .local 副本准备输入，可叠加本项目文本候选和 valve_map 任务绑定的地图编辑候选；异步记录工具/输入/日志/产物，不安装依赖、不部署或运行游戏。构建配置是可执行代码，仅在用户要求构建时调用。', buildStartInput, input => startBuild(config, input), false, false, false, true);
register('build_status', '查询指定项目构建记录及有限脱敏诊断，复核产物/日志哈希；成功只代表隔离构建，不代表已部署或游戏验证。', buildStatusInput, input => statusBuild(config, input));
register('text_create_batch', '为 2–16 个已登记文本文件生成独立候选和批次清单，不改源文件；每个文件都绑定原快照，返回成员审阅计划。', batchCreateInput, input => createBatch(config, input), false, false);
register('text_check_candidates', '在 P3 登记入口闭包中静态检查指定 TS/JS 候选的内存覆盖，不写回源文件；返回有效输入哈希与静态/构建/游戏分层状态。', candidateCheckInput, input => checkCandidates(config, input));
register('text_commit_batch', '仅在用户要求应用已审查批次、编辑器已关闭且启用文本写入时调用；全部预检后备份已有成员，逐项排他创建或替换，持久记录中断。不保证多文件 OS 原子可见性。', batchWriteInput, input => writeBatch(config, 'commit', input), false, true, true);
register('text_restore_batch', '整批恢复提交前的字节或路径不存在状态；任何成员存在后续修改均拒绝。要求编辑器关闭，保存恢复前备份。', batchWriteInput, input => writeBatch(config, 'restore', input), false, true, true);
register('text_recover_batch', '用户核对中断后显式恢复整批基准；只接受仍为原始或候选哈希的成员，遇到第三种内容整批拒绝，保留备份与日志。', batchWriteInput, input => writeBatch(config, 'recover', input), false, true, true);
registerPrompts(server);
await server.connect(new StdioServerTransport());
