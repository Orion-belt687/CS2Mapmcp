import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { candidateQuery, id } from './schemas.js';

// Workflow guidance shown to any MCP client; keep it short and in sync with the tool registrations.
export const instructions = `CS2 Hammer 源图（VMAP）编辑服务。所有地图修改先生成候选，不直接改源图。
1. 新 addon 用 addon_create 创建并登记。project_inspect 核对 projectId、mapId、adapterAvailable、构建任务及部署目标。
2. 用 map_summary 取 snapshotId，后续查询和计划绑定同一快照；map_overview 可生成该源图或候选的结构概览。返回 MAP_CHANGED 时重新读取并定位对象。
3. 编辑前用 map_edit_catalog 查 operationType 的参数、坐标、材质和调用层级；compose 目录列出子操作与 alias 规则。map_plan_edit 的公开 schema 只列通用字段。
4. map_plan_edit 只做预览，map_apply_edit 生成 .local 下的候选。map_plan_patch / map_apply_patch 只能移动单个 CT 出生点，不是通用编辑入口。
5. 接续候选时，查询传 candidatePlanId，规划传 baseCandidatePlanId 和候选 snapshotId。构建将最终候选的 mapId、planId 放进 mapCandidate，使用同地图的已启用任务。
6. 试玩：build_start → build_status → deploy_preview → deploy_apply，必须在用户要求后调用。整链写回先 map_preview_commit，再用其返回的写回 planId 调用 map_commit_candidate。源图、文本写回及 deploy_apply 需要用户授权并关闭 Hammer。
7. 布局先定用途、地坪标高和玩家尺度，白模复读后再细化。资源先 asset_search，再按实体和编辑目录使用。
8. 结构复读、Valve 编译、部署、游戏内观感分属不同层级，向用户汇报时说明做到了哪一层。部署含声音库时转告 runtime.manualSteps，协助用户在 Asset Browser 手动 Recompile/Reload 并试听；readyToLoad 不代表事件已加载。`;

// Next-step hints for common error codes; returned beside code/message.
const hints: Record<string, string> = {
  MAP_CHANGED: '重新对同一地图或候选调用 map_summary，再查询目标对象、面 ID 和 topologyHash。',
  INPUT_CHANGED: '计划依赖的输入已变化。重新查询快照并重新规划。',
  CANDIDATE_CHANGED: '候选文件在计划后被修改。重新 map_apply_edit 或重新规划。',
  MESH_TOPOLOGY_CHANGED: '网格拓扑已变化。用 map_inspect_mesh 重新取 topologyHash 和面 ID。',
  CANDIDATE_NOT_READY: '先用 map_apply_edit 成功生成候选，再按同一项目和地图的 planId 查询或接续。',
  SNAPSHOT_REQUIRED: '先用 map_summary 或 text_read 获取 snapshotId。',
  CANDIDATE_ONLY: '用 map_preview_commit 传最终 candidatePlanId 预览整条候选链；用户授权后用预览返回的写回 planId 调用 map_commit_candidate。',
  CANDIDATE_CHAIN_LIMIT: '提升预览最多支持 128 轮候选。请先提升较短的链，再基于新源图继续编辑。',
  SOURCE_WRITES_DISABLED: '项目未启用源图写入，需要用户在工程配置中开启 sourceWritesEnabled。',
  TEXT_WRITES_DISABLED: '项目未启用文本写入，需要用户在工程配置中开启 textWritesEnabled。',
  SOURCE_BUSY: '另一项写入正在进行，等待完成后重试；不要强行删除锁。',
  SOURCE_FILE_IN_USE: '关闭占用源文件的程序后重新核对地图快照，再重试。',
  ADDON_CREATION_DISABLED: '在本机配置中设置 addonCreation.gameRoot 为 CS2 的 game 目录，再重启 MCP。',
  PATH_NOT_ALLOWED: '路径不在工程登记范围内。用 project_inspect 查看可用的地图、文本和资源来源。',
  MAP_NOT_FOUND: '该地图未登记。用 project_inspect 查看工程中的 mapId。',
  ENTITY_NOT_SUPPORTED: '该实体类不受此操作支持。用 map_entity_catalog 查可用的实体类。',
  ENTITY_NOT_FOUND: '按当前快照找不到该对象。用 map_find_entities 或 map_geometry_catalog 重新查询 UUID。',
  MESH_NOT_FOUND: '按当前快照找不到该网格。用 map_geometry_catalog 重新查询。',
  MESH_NOT_SUPPORTED: '该网格形状超出此操作的支持范围。用 map_inspect_mesh 核对，或换用其他操作。',
  MATERIAL_NOT_FOUND: '用 map_edit_catalog 核对该操作支持的材质。地图目录用 map_geometry_catalog 查，已登记来源用 asset_search kind=material 查。',
  MATERIAL_NOT_SUPPORTED: '用 map_edit_catalog 查该操作的固定材质范围。',
  MATERIAL_DIMENSIONS_UNVERIFIED: '用 map_edit_catalog 查已验证纹理尺寸的材质。实景材质须加入计划顶层 selectedMaterials，并匹配登记哈希。',
  BLEND_MATERIAL_UNVERIFIED: '用 map_edit_catalog 查 paint_mesh_blend 的支持名单。在计划顶层 selectedMaterials 加入选用的材质，并核对登记的编译资源版本。',
  ASSET_AMBIGUOUS: '多个资源来源含同名资源。请用户在工程配置中逐项登记来源。',
  SMARTPROP_UNSUPPORTED: '只能使用 map_edit_catalog 列出的 SmartProp 资产。',
  SMARTPROP_PROFILE_NOT_FOUND: '用 map_edit_catalog（operationType=place_smartprop）查看已登记资产。未列出的资源需要核实资产档案。',
  SMARTPROP_PARAMETER_INVALID: '查看 smartprop_describe 的参数名称、类型和允许范围。',
  SMARTPROP_VARIANT_INVALID: '查看 smartprop_describe 中的已登记变体。',
  SMARTPROP_RECT_SIZE_INVALID: '用 smartprop_describe 核对 width 和 height 控件的尺寸范围。',
  SMARTPROP_PATH_SHARED: '确认目标原生路径只由当前 SmartProp 使用，或用 place_smartprop 新建一条路径。',
  SMARTPROP_KIT_ROUTE_UNSUPPORTED: '查看 map_edit_catalog 的 kits，按登记角度、直段坡度及模块长度重新布置。',
  RESOURCE_PROBE_UNAVAILABLE: '运行 dotnet build src/ResourceProbe/ResourceProbe.csproj，再调用资源提取或接口推算。',
  RESOURCE_PROBE_FAILED: '核对已登记来源中的编译资源，以及探针支持的数据块。',
  SMARTPROP_RESOURCE_CHANGED: 'SmartProp 资源版本与登记不符，需要开发者重新核对定位器结构。',
  CONFIG_INVALID: '工程配置有误，需要用户修复配置文件；可用 project_inspect 查看 registrationIssues。',
  INVALID_ARGUMENT: '参数不符合 schema。用 map_edit_catalog 传 operationType 查看准确参数后重试。',
  PLAN_INVALID: '计划不可用或已过期。重新调用对应的 plan 工具。',
  NO_CHANGE: '本次操作不会改变地图，检查目标值是否与当前一致。',
};
export const errorHint = (code: string) => hints[code];

const mapArgs = { projectId: id.describe('工程 ID'), mapId: id.describe('地图 ID') };
const text = (body: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: body } }] });

export function registerPrompts(server: McpServer) {
  server.registerPrompt('start_map_from_template', {
    title: '从模板新建地图',
    description: '按用途规划空间、玩家尺度和路线，从项目预设建图并复读白模候选。',
    argsSchema: { projectId: id.describe('工程 ID'), theme: z.string().max(512).describe('地图主题与玩法要求') },
  }, ({ projectId, theme }) => text(`在工程 ${projectId} 中按主题“${theme}”新建地图：
1. project_inspect 查看 mapPresets 和 mapTemplates，优先用已登记预设。先用简短草案说明主要区域的用途、相邻关系、长宽与地坪标高、出入口及主路线；玩法或规模不明且会改变布局时再询问，其余假设写明。
2. 按用途选择布局重点：室内检查房间与门窗比例、家具占地和剩余通道；展示或休闲图检查游览路线、视线焦点和空间层次；对战图另说明出生区、交战视线、掩体与撤离路线。每个大空间给出用途，尺寸按实际活动和容纳人数确定。
3. map_plan_create 传 presetId（或旧 templateId）预览新图与配置；script 可选、fog 可选 off/light。说明 mapId、正式源路径及预设，按用户授权调用 map_create_from_template。无可用预设或模板时请用户登记。
4. map_summary 取 snapshotId；查询预设已有内容。建筑以玩家站立的地坪顶面为标高，分别确定室内净高、墙厚、门窗净开口和窗台相对地坪高度。约 72 单位的 CT/T 站姿预览仅作比例参照，眼高与碰撞另验。先做一个典型房间或门窗比例样本，按用途留余量，复读后再扩展；不要把整栋等比放大作为局部问题的修法。
5. map_edit_catalog 查参数，用 map_plan_edit / map_apply_edit 先做区域体块和主路线，再做门窗、楼梯，最后材质与道具。复读必须传最终 candidatePlanId 与其快照，用空间查询核对样本净尺寸、出入口位置和家具后的剩余通道；布局或楼层需要对照时用 map_overview 的 zRange/XY 范围分区检查。未知模型边界明确标记，结构概览不证明碰撞或可达性。
6. 向用户说明实际完成的布局、关键尺寸、与草案的差异及待试玩项目。用户要求试玩时再构建部署，地图传 mapBuildId、可选脚本传 scriptBuildId，额外任务用 extraBuilds，同任务多产物只传一次；声音库遵循 runtime.manualSteps。正式写回另走 map_preview_commit → map_commit_candidate，并确认授权与 Hammer 关闭。`));
  server.registerPrompt('continue_map_edit', {
    title: '接续编辑地图',
    description: '接续同一源图或候选，核对地坪、邻接空间与关键尺寸，生成并复读本轮修改。',
    argsSchema: { ...mapArgs, ...candidateQuery, request: z.string().max(1024).describe('本轮要做的修改') },
  }, ({ projectId, mapId, candidatePlanId, request }) => text(`接续编辑 ${projectId}/${mapId}，本轮要求：“${request}”。
1. 用 map_summary 取 snapshotId。${candidatePlanId ? `查询传 candidatePlanId=${candidatePlanId}。` : '有交接候选时传 candidatePlanId，否则查询登记源图。'}
2. 用 map_find_entities、map_geometry_catalog 的 spatial={} 或 map_inspect_mesh 查询受影响对象与相邻地坪、墙体和出入口，取得 world 摆放、面 ID 和 topologyHash。先说清本轮要改变的用途或尺寸，并列出应保留的标高、开口及相邻路线；局部修改按需读取。
3. 建筑尺寸以实际站立地坪顶面为基准，核对净尺寸而非外包围尺寸；门、通行窗与射击窗分别按用途确定开口。新增家具后检查剩余通道；改楼梯检查上下平台标高。先在一个典型位置验证比例，再扩展同类修改。
4. map_edit_catalog 查参数。map_plan_edit 使用所查到的快照，接续候选时同时传 baseCandidatePlanId，再 map_apply_edit。复读新候选时传 candidatePlanId；对照本轮目标及保留项，布局或楼层变化可用 map_overview 分区检查。包围盒、模型边界未知或缺少碰撞证据时，明确列为待 Hammer/游戏确认。
5. 用户要求试玩时再构建部署；正式写回先 map_preview_commit 预览整链，再用返回的独立写回 planId 调 map_commit_candidate，并确认授权与 Hammer 关闭。
6. 汇报具体变化、关键尺寸和验证结果。区分结构复读、Valve 编译、部署和玩家体验；平面位置正确不等于视线、碰撞或玩法已经通过。`));
}
