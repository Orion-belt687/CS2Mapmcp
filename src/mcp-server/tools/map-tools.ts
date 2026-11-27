import { z } from 'zod';
import type { Config } from '../config.js';
import { connectionInput } from '../binding-schemas.js';
import { meshPair } from '../batch-edits.js';
import { planEdit, applyEdit } from '../connection-edits.js';
import { editCatalog, editCatalogInput } from '../edit-catalog.js';
import { planCreation, createMap, creationInput, publishInput } from '../map-creation.js';
import { queryMap } from '../map-edit-input.js';
import { editInput } from '../map-edit-records.js';
import { planPatch, applyPatch } from '../patches.js';
import { catalogInput, entityCatalog } from '../point-entities.js';
import { guid, snapshot, mapQueryInput, summaryOutput, findOutput, getOutput, planInput, applyInput, commitInput, restoreInput } from '../schemas.js';
import { getConnections } from '../script-bindings.js';
import { writeSource } from '../source-writes.js';
import { spatialFind, spatialGet, spatialGeometry, spatialPage } from '../spatial.js';
import { geometryCatalog } from '../world-geometry.js';
import type { RegisterTool } from './register-tool.js';

export function registerMapTools(register: RegisterTool, config: Config) {
  register('map_plan_create', '从指定版本的模板准备独立新图，预览源文件、登记和构建目标。', creationInput, input => planCreation(config,input), { readOnlyHint: false, idempotentHint: false });

  register('map_create_from_template', '发布已预览的新图和持久登记；目标必须空闲。', publishInput, input => createMap(config,input), { readOnlyHint: false });

  register('map_summary', '读取当前地图快照和统计，不包含实体列表。', mapQueryInput, async input => queryMap(config, 'summary', input, {}, summaryOutput));

  register('map_find_entities', '按实体类和名称筛选。传 spatial={} 返回世界摆放，可按世界 AABB 或距离筛选。翻页保留条件与 limit。', spatialFind,
    async input => queryMap<{ snapshotId: string }>(config, 'find', input, input, input.spatial ? spatialPage : findOutput));

  register('map_get_entity', '按 UUID 和快照读取属性及直接父级。传 spatial={} 附加实体在各实例中的世界摆放。', spatialGet,
    async input => queryMap(config, 'get', input, input, getOutput.extend({ spatial: spatialPage.optional() })));

  register('map_get_connections', '读取保存的地图 I/O，分页返回目标候选和原始连接证据；不推断运行时连接。', connectionInput, input => getConnections(config, input));

  register('map_entity_catalog', '列出实体类和可用字段。传 projectId 列出可放置模型与支持的类。', catalogInput, input => entityCatalog(config, input));

  register('map_geometry_catalog', '读取材质和可实例化组。传 spatial={} 分页查询对象 UUID 和父级。kind=overlay 返回投影面边界及材质，kind=smartprop 返回资产路径，SmartProp 的边界未知时请省略区域筛选。', spatialGeometry,
    async input => queryMap<{ snapshotId: string }>(config, 'geometry', input, input, input.spatial ? spatialPage : geometryCatalog));

  register('map_inspect_mesh', '绑定快照只读检查小型开放或闭合网格的顶点、面环、法线、材质和面角 UV；返回原始数据流证据，不代表支持写入。',
    mapQueryInput.extend({ snapshotId: snapshot, meshId: guid }).strict(),
    async input => queryMap(config, 'mesh', input, input, z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, meshId: guid, topologyHash: snapshot }).passthrough()));

  register('map_inspect_mesh_contact', '按快照检查两块静态网格的接触，返回重合区域和各面的保留面积。拼接计划另做引用检查。',
    mapQueryInput.extend({ snapshotId: snapshot, objectIds: meshPair }),
    async input => queryMap(config, 'mesh-contact', input, input,
      z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, objectIds: meshPair, kind: z.string(), joinableGeometry: z.boolean() }).passthrough()));

  register('map_edit_catalog', '调用 map_plan_edit 前先用它查参数。列出编辑操作名；传 operationType 查放置层级与参数，实体操作再传 className。批量操作放在 compose.steps[].operation。', editCatalogInput, async input => editCatalog(input));

  register('map_plan_edit',
    '规划实体、模型及几何编辑，结果用 map_apply_edit 生成候选。' +
    '接续时传 baseCandidatePlanId 和父候选快照。' +
    '先用 map_edit_catalog 传 operationType 查准确参数，不要依据总 schema 猜字段。' +
    'compose.steps 接受 1–32 个 {operation, alias?} 步骤。' +
    'extrude_mesh_face 沿外法线挤出，split_mesh_face 分割矩形面，cut_rectangular_opening 在墙盒中开矩形通孔，bridge_mesh_boundaries 连接相背的独立矩形端面。' +
    'place_prop_on_face 用 surface、point 和 modelAnchor 贴面，place_prop_row 用水平 surface、start、end 及 count 或 spacing 等距摆放。' +
    'create_world_cylinder、create_world_arch 通过中心、尺寸和段数生成闭合候选。' +
    'create_world_wedge 输入坡脚 origin、yaw、length、width、rise、material，目前只生成候选。' +
    'create_stairs 默认将 2–16 级直跑楼梯焊接为一个闭合网格，并去掉内部面；joinSteps=false 生成独立踏步，sideMaterial 可合并侧面并换材质。' +
    'create_world_face 用 3 或 4 个有序 vertices 和 material 生成独立开放面。' +
    'place_smartprop 支持 line、rect、path、已登记 point 与 kit_route。' +
    'edit_smartprop 可改直段端点或长度、矩形尺寸以及独占路径节点。' +
    '旧檐沟和栏杆操作继续可用。' +
    '水池、喷泉、窗套、扶手、落水管、梯子和跨图选件通过 compose 调用，参数见 map_edit_catalog。' +
    'mirror_meshes 按世界轴和平面偏移镜像复制静态网格。' +
    'place_props_along_path 按折线或三次 Bézier 弧长摆件，create_world_cable 沿平面路径扫掠封闭管线。' +
    'sculpt_ground 生成局部起伏。' +
    'edit_mesh_faces 用网格、拓扑及面 ID 换材质或统一投影。' +
    'paint_mesh_blend 用 meshId、topologyHash、faceIds、mesh_local 笔刷和已登记混合材质涂刷第二层。' +
    '材质加入 selectedMaterials，首次填写 subdivisionLevel（1–5），已有细分支持重涂。' +
    'join_static_meshes 拼接两块静态网格并保留第一块 UUID。' +
    '支持 transform_objects、copy_objects、edit_world_box、rename_entity、delete_objects，删除可选择 world 或普通组内的对象，详见 map_edit_catalog 的 delete_objects；变换和复制选择 world 直属对象。', editInput,
    input => planEdit(config, input), { readOnlyHint: false, idempotentHint: false });

  register('map_apply_edit', '复核地图编辑计划并生成独立 VMAP 候选和字段差异。', applyInput,
    input => applyEdit(config, input), { readOnlyHint: false });

  register('map_commit_candidate', '将指定候选替换为配置中的源图，先保存备份。仅在用户要求提交且编辑器已关闭时调用；必须启用项目源图写入。', commitInput,
    input => writeSource(config, 'commit', input), { readOnlyHint: false, destructiveHint: true });

  register('map_restore_backup', '恢复该计划提交前的源图，先备份当前文件。只撤销对应提交；有后续编辑则拒绝。仅在用户要求恢复且编辑器已关闭时调用。', restoreInput,
    input => writeSource(config, 'restore', input), { readOnlyHint: false, destructiveHint: true });

  register('map_plan_patch', '仅用于移动单个 CT 出生点，其他编辑用 map_plan_edit。预览单个 CT 出生点局部位置修改；保存计划和基准副本，不生成候选、不覆盖源图。', planInput,
    input => planPatch(config, input), { readOnlyHint: false, idempotentHint: false });

  register('map_apply_patch', '仅用于 map_plan_patch 的 CT 出生点计划。应用已有计划，仅在 .local/p2 生成独立候选地图，不覆盖源图。重复成功计划返回原结果。', applyInput,
    input => applyPatch(config, input), { readOnlyHint: false });
}
