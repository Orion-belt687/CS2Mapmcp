import { z } from 'zod';
import type { Config } from '../config.js';
import { connectionInput } from '../binding-schemas.js';
import { meshPair } from '../batch-edits.js';
import { planEdit, applyEdit } from '../connection-edits.js';
import { editCatalog, editCatalogInput } from '../edit-catalog.js';
import { planCreation, createMap, creationInput, publishInput } from '../map-creation.js';
import { queryMap } from '../map-edit-input.js';
import { editInput, mapPlanEditInput } from '../map-edit-records.js';
import { planPatch, applyPatch } from '../patches.js';
import { catalogInput, entityCatalog } from '../point-entities.js';
import { AppError, guid, snapshot, mapQueryInput, summaryOutput, findOutput, getOutput, planInput, applyInput, commitInput, restoreInput } from '../schemas.js';
import { getConnections } from '../script-bindings.js';
import { writeSource } from '../source-writes.js';
import { spatialFind, spatialGet, spatialGeometry, spatialPage } from '../spatial.js';
import { geometryCatalog } from '../world-geometry.js';
import type { RegisterTool } from './register-tool.js';
import { validationSummary } from '../validation-errors.js';
import { previewCommit, promotionInput } from '../candidate-promotion.js';
import { createOverview, overviewInput } from '../map-overview.js';

export function registerMapTools(register: RegisterTool, config: Config) {
  register('map_plan_create', '在已有项目预览建图。用 presetId 或 templateId，预设可选脚本和雾效，发布前核对路径。', creationInput, input => planCreation(config,input), { readOnlyHint: false, idempotentHint: false });

  register('map_create_from_template', '按用户授权发布已预览的新图和登记，目标必须空闲。', publishInput, input => createMap(config,input), { readOnlyHint: false });

  register('map_summary', '读取源图或候选统计。查询和计划须沿用返回的 snapshotId；MAP_CHANGED 时重读并定位。', mapQueryInput, async input => queryMap(config, 'summary', input, {}, summaryOutput));

  register('map_overview', '生成结构俯视 SVG 和坐标 JSON（.local/overview）。zRange 选层，默认隐藏天空边界与非关键实体。虚线为包围盒，模型或 SmartProp 可能只标原点；外观、视线、碰撞须实测。',
    overviewInput, input => createOverview(config, input), { idempotentHint: false });

  register('map_find_entities', '按类名或目标名筛选；spatial={} 查世界摆放、AABB 或距离。翻页保留条件与 limit。', spatialFind,
    async input => queryMap<{ snapshotId: string }>(config, 'find', input, input, input.spatial ? spatialPage : findOutput));

  register('map_get_entity', '按 UUID 和快照查属性与直接父级；spatial={} 附各实例世界摆放。', spatialGet,
    async input => queryMap(config, 'get', input, input, getOutput.extend({ spatial: spatialPage.optional() })));

  register('map_get_connections', '分页查已保存的地图 I/O、目标候选和连接证据，不推断运行时连接。', connectionInput, input => getConnections(config, input));

  register('map_entity_catalog', '查实体类与字段；传 projectId 查可放置模型及支持的类。', catalogInput, input => entityCatalog(config, input));

  register('map_geometry_catalog', '查材质、实例组；spatial={} 分页查 UUID 与父级。overlay 含投影面边界及材质，smartprop 含资产路径，边界未知时省略区域筛选。', spatialGeometry,
    async input => queryMap<{ snapshotId: string }>(config, 'geometry', input, input, input.spatial ? spatialPage : geometryCatalog));

  register('map_inspect_mesh', '查小型网格的面环、法线、材质和 UV。顶点使用 mesh_local。世界摆放查 map_geometry_catalog 的 spatial；可写范围另查编辑目录。',
    mapQueryInput.extend({ snapshotId: snapshot, meshId: guid }).strict(),
    async input => queryMap(config, 'mesh', input, input, z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, meshId: guid, topologyHash: snapshot }).passthrough()));

  register('map_inspect_mesh_contact', '查静态网格的重合区和各面保留面积；拼接仍需检查引用。',
    mapQueryInput.extend({ snapshotId: snapshot, objectIds: meshPair }),
    async input => queryMap(config, 'mesh-contact', input, input,
      z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, objectIds: meshPair, kind: z.string(), joinableGeometry: z.boolean() }).passthrough()));

  register('map_edit_catalog',
    '列出编辑操作。传 operationType 查参数、坐标、材质及层级，实体可加 className；compose 列子操作与别名规则。',
    editCatalogInput, async input => editCatalog(input));

  register('map_plan_edit',
    '仅预览。先查 map_edit_catalog；接续传 baseCandidatePlanId 和父候选快照。再用 map_apply_edit 生成候选。',
    mapPlanEditInput, async input => {
      const parsed = editInput.safeParse(input);
      if (!parsed.success)
        throw new AppError('INVALID_ARGUMENT', 'operation 与支持的参数不符。请用 map_edit_catalog 按 operationType（实体操作可加 className）查询。\n' + validationSummary(parsed.error));
      return planEdit(config, parsed.data);
    }, { readOnlyHint: false, idempotentHint: false });

  register('map_apply_edit', '复核计划，在 .local 生成 VMAP 候选和字段差异。用返回的 planId 作 candidatePlanId 复读。', applyInput,
    input => applyEdit(config, input), { readOnlyHint: false });

  register('map_preview_commit', '只预览整链写回，核对根快照、资源和语义差异。返回独立写回 planId，供提交和恢复使用。',
    promotionInput, input => previewCommit(config, input), { readOnlyHint: false, idempotentHint: false });

  register('map_commit_candidate', '仅在用户授权、启用源图写入且 CS2/Hammer 关闭后写回。先核对备份，未改起步图复用基准。整链用 map_preview_commit 返回的写回 planId。', commitInput,
    input => writeSource(config, 'commit', input), { readOnlyHint: false, destructiveHint: true });

  register('map_restore_backup', '按写回计划恢复源图并备份当前版本，拒绝覆盖后续编辑。须用户要求恢复且 CS2/Hammer 已关闭。', restoreInput,
    input => writeSource(config, 'restore', input), { readOnlyHint: false, destructiveHint: true });

  register('map_plan_patch', '只预览单个 CT 出生点的局部移动，保存基准，不改源图。通用编辑用 map_plan_edit。', planInput,
    input => planPatch(config, input), { readOnlyHint: false, idempotentHint: false });

  register('map_apply_patch', '仅应用单个 CT 出生点计划，在 .local/p2 生成候选，不改源图。成功后重试返回原结果。', applyInput,
    input => applyPatch(config, input), { readOnlyHint: false });
}
