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
  register('map_plan_create', '从项目 presetId 或旧 templateId 准备独立新图。预设可生成白天白模环境及构建部署映射，script 可选、fog 可选 off/light；先预览再发布。', creationInput, input => planCreation(config,input), { readOnlyHint: false, idempotentHint: false });

  register('map_create_from_template', '发布已预览的新图和持久登记；目标必须空闲。', publishInput, input => createMap(config,input), { readOnlyHint: false });

  register('map_summary', '读取当前地图快照和统计，不包含实体列表。', mapQueryInput, async input => queryMap(config, 'summary', input, {}, summaryOutput));

  register('map_overview', '按 snapshotId 生成源图或 candidatePlanId 的结构俯视 SVG 与坐标 JSON，写入 .local/overview。zRange 选择楼层；默认隐藏天空边界和非关键实体。轮廓来自网格，虚线为包围盒近似，不能证明外观或碰撞。',
    overviewInput, input => createOverview(config, input), { idempotentHint: false });

  register('map_find_entities', '按实体类和名称筛选。传 spatial={} 返回世界摆放，可按世界 AABB 或距离筛选。翻页保留条件与 limit。', spatialFind,
    async input => queryMap<{ snapshotId: string }>(config, 'find', input, input, input.spatial ? spatialPage : findOutput));

  register('map_get_entity', '按 UUID 和快照读取属性及直接父级。传 spatial={} 附加实体在各实例中的世界摆放。', spatialGet,
    async input => queryMap(config, 'get', input, input, getOutput.extend({ spatial: spatialPage.optional() })));

  register('map_get_connections', '读取保存的地图 I/O，分页返回目标候选和原始连接证据；不推断运行时连接。', connectionInput, input => getConnections(config, input));

  register('map_entity_catalog', '列出实体类和可用字段。传 projectId 列出可放置模型与支持的类。', catalogInput, input => entityCatalog(config, input));

  register('map_geometry_catalog', '读取材质和可实例化组。传 spatial={} 分页查询对象 UUID 和父级。kind=overlay 返回投影面边界及材质，kind=smartprop 返回资产路径，SmartProp 的边界未知时请省略区域筛选。', spatialGeometry,
    async input => queryMap<{ snapshotId: string }>(config, 'geometry', input, input, input.spatial ? spatialPage : geometryCatalog));

  register('map_inspect_mesh', '绑定快照检查小型开放或闭合网格的顶点、面环、法线、材质和面角 UV。顶点使用 mesh_local。世界摆放用 map_geometry_catalog 的 spatial 查询，写入须另查编辑操作的支持范围。',
    mapQueryInput.extend({ snapshotId: snapshot, meshId: guid }).strict(),
    async input => queryMap(config, 'mesh', input, input, z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, meshId: guid, topologyHash: snapshot }).passthrough()));

  register('map_inspect_mesh_contact', '按快照检查两块静态网格的接触，返回重合区域和各面的保留面积。拼接计划另做引用检查。',
    mapQueryInput.extend({ snapshotId: snapshot, objectIds: meshPair }),
    async input => queryMap(config, 'mesh-contact', input, input,
      z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, objectIds: meshPair, kind: z.string(), joinableGeometry: z.boolean() }).passthrough()));

  register('map_edit_catalog',
    '列出操作名。传 operationType 查详细参数和调用层级，实体操作可加 className。查 compose 可列子操作和别名规则。',
    editCatalogInput, async input => editCatalog(input));

  register('map_plan_edit',
    '规划地图编辑，再用 map_apply_edit 生成候选。先用 map_edit_catalog 查操作参数。接续时传父候选 baseCandidatePlanId 和候选快照。',
    mapPlanEditInput, async input => {
      const parsed = editInput.safeParse(input);
      if (!parsed.success)
        throw new AppError('INVALID_ARGUMENT', 'operation 与支持的参数不符。请用 map_edit_catalog 按 operationType（实体操作可加 className）查询。\n' + validationSummary(parsed.error));
      return planEdit(config, parsed.data);
    }, { readOnlyHint: false, idempotentHint: false });

  register('map_apply_edit', '复核地图编辑计划并生成独立 VMAP 候选和字段差异。', applyInput,
    input => applyEdit(config, input), { readOnlyHint: false });

  register('map_preview_commit', '预览将最终候选的整条编辑链提升为正式源图，复核根快照、资源与语义差异。返回独立写回 planId，供 map_commit_candidate 和 map_restore_backup 使用；不替换源图。',
    promotionInput, input => previewCommit(config, input), { readOnlyHint: false, idempotentHint: false });

  register('map_commit_candidate', '将候选替换为登记源图，先核对备份；新 addon 未修改的起步图复用已有基准副本。整链提升先用 map_preview_commit，再传其返回的写回 planId。仅在用户授权且编辑器已关闭时调用；必须启用项目源图写入。', commitInput,
    input => writeSource(config, 'commit', input), { readOnlyHint: false, destructiveHint: true });

  register('map_restore_backup', '恢复该计划提交前的源图，先备份当前文件。只撤销对应提交；有后续编辑则拒绝。仅在用户要求恢复且编辑器已关闭时调用。', restoreInput,
    input => writeSource(config, 'restore', input), { readOnlyHint: false, destructiveHint: true });

  register('map_plan_patch', '仅用于移动单个 CT 出生点，其他编辑用 map_plan_edit。预览单个 CT 出生点局部位置修改；保存计划和基准副本，不生成候选、不覆盖源图。', planInput,
    input => planPatch(config, input), { readOnlyHint: false, idempotentHint: false });

  register('map_apply_patch', '仅用于 map_plan_patch 的 CT 出生点计划。应用已有计划，仅在 .local/p2 生成独立候选地图，不覆盖源图。重复成功计划返回原结果。', applyInput,
    input => applyPatch(config, input), { readOnlyHint: false });
}
