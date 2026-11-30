import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { candidateQuery, id } from './schemas.js';

// Workflow guidance shown to any MCP client; keep it short and in sync with the tool registrations.
export const instructions = `CS2 Hammer 源图（VMAP）编辑服务。所有地图修改先生成候选，不直接改源图。
1. 先调用 project_inspect 确认 projectId、mapId、adapterAvailable，以及构建任务和部署目标。
2. 用 map_summary 取 snapshotId，后续查询和计划绑定同一快照；map_overview 可生成该源图或候选的结构概览。返回 MAP_CHANGED 时重新读取并定位对象。
3. 编辑前用 map_edit_catalog 查 operationType 的参数、坐标、材质和调用层级；compose 目录列出子操作与 alias 规则。map_plan_edit 的公开 schema 只列通用字段。
4. map_plan_edit 只做预览，map_apply_edit 生成 .local 下的候选。map_plan_patch / map_apply_patch 只能移动单个 CT 出生点，不是通用编辑入口。
5. 接续候选时，查询传 candidatePlanId，规划传 baseCandidatePlanId 和候选 snapshotId。构建将最终候选的 mapId、planId 放进 mapCandidate，使用同地图的已启用任务。
6. 试玩：build_start → build_status → deploy_preview → deploy_apply，必须在用户要求后调用。整链写回先 map_preview_commit，再用其返回的写回 planId 调用 map_commit_candidate。源图、文本写回及 deploy_apply 需要用户授权并关闭 Hammer。
7. 先 asset_search 找登记资源，再按 map_entity_catalog 和 map_edit_catalog 的允许范围使用。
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
    description: '按项目模板建一张新图并完成第一轮候选。',
    argsSchema: { projectId: id.describe('工程 ID'), theme: z.string().max(512).describe('地图主题与玩法要求') },
  }, ({ projectId, theme }) => text(`在工程 ${projectId} 中按主题“${theme}”新建地图：
1. project_inspect 查看 mapPresets 和 mapTemplates；优先选已登记的项目预设。没有可用模板或预设时请用户登记。
2. map_plan_create 传 presetId（或旧 templateId）预览新图、环境、构建和部署配置；script 可选、fog 可选 off/light。向用户确认 mapId、源路径及配置后再调用 map_create_from_template。
3. map_summary 取 snapshotId，先规划布局（主区域尺寸、出生点、路线），向用户说明。
4. 用 map_edit_catalog 查参数，在已有布局上编辑。预设已含白模和环境时先查询，避免重复生成；编辑仍通过 map_plan_edit 和 map_apply_edit。
5. 预设会自动登记新图任务与部署目标，用 project_inspect 核对。用户要求试玩时再构建并部署；地图传 mapBuildId，启用脚本时另传 scriptBuildId；登记的额外资源按任务用 extraBuilds 传构建 ID。同一任务的多个产物只传一次。旧模板缺任务时请用户补登记。`));
  server.registerPrompt('continue_map_edit', {
    title: '接续编辑地图',
    description: '读取地图当前基线并规划下一轮修改。',
    argsSchema: { ...mapArgs, ...candidateQuery, request: z.string().max(1024).describe('本轮要做的修改') },
  }, ({ projectId, mapId, candidatePlanId, request }) => text(`接续编辑 ${projectId}/${mapId}，本轮要求：“${request}”。
1. 用 map_summary 取 snapshotId。${candidatePlanId ? `查询传 candidatePlanId=${candidatePlanId}。` : '有交接候选时传 candidatePlanId，否则查询登记源图。'}
2. 用 map_find_entities、map_geometry_catalog 或 map_inspect_mesh 在同一地图版本上重新定位对象、面 ID 和 topologyHash。
3. 用 map_edit_catalog 查参数。map_plan_edit 使用所查到的快照，接续候选时同时传 baseCandidatePlanId，然后调用 map_apply_edit。
4. 用户要求试玩时再调用 build_start / deploy_*；用户认可且操作支持写回时，才在 Hammer 关闭后调用 map_commit_candidate。
5. 汇报快照、planId、构建或部署 ID，以及哪些效果只做了结构复读、哪些已经编译或经玩家确认。`));
}
