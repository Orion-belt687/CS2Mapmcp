# P9-A7a 接触面检查与静态网格拼接

首版支持两块静态网格的完全贴合和矩形部分贴合。工具先报告接触区域，再按独立候选移除两侧遮蔽区域、焊接边界并保留外露面。车库候选已处理北墙与屋顶、坡道与地坪。结构复读已通过，Hammer 另存、编译和碰撞待验证。

## MCP 操作

1. 用 `map_geometry_catalog` 的空间查询取得两个 world 直属 `CMapMesh` 的 UUID 与 `snapshotId`。
2. 调用 `map_inspect_mesh_contact({projectId,mapId,snapshotId,objectIds:[first,second]})`。`full_face` 和 `partial_face` 给出地图坐标中的平面、覆盖区域、面积、各源面 ID、材质和保留面积。`gap`、`near_gap`、`edge`、`point`、`volume_overlap` 或 `unsupported_contact` 报告不能拼接的关系。
3. 用相同快照规划 `map_plan_edit`。操作体如下。`map_apply_edit` 生成候选并复读核对语义差异。

```json
{
  "type": "compose",
  "steps": [{"operation": {"type": "join_static_meshes", "objectIds": ["<first mesh UUID>", "<second mesh UUID>"]}}]
}
```

保留 `objectIds[0]` 的网格和节点身份，移除第二块网格，返回两个源 UUID 到结果 UUID 的映射及结果的体积、边界和面数。只读查询判断几何关系，编辑计划另外检查共享 DMX 元素和外部引用。候选写回入口目前返回 `CANDIDATE_ONLY`。

## 几何和编辑范围

- 支持模板结构一致、未经缩放和旋转的简单闭合凸盒体和楔体。双方必须沿地图坐标 X、Y 或 Z 的同一平面相接，接触面均为反向矩形。坐标完全相等才焊接，`1/1024` Hammer 单位内的间隙标为 `near_gap` 并拒绝拼接。
- 对大面扣除重叠矩形后保留其余矩形，切点沿相邻边传播，避免一侧切开、另一侧未切开的边。焊接几何位置，分别保留面角的 UV、法线和切线。旧角 UV 原样保留，新角采用源面的线性映射。拼接后仍保留共面材质分界。
- 验证每条边都有反向边，顶点的相邻面构成单个环，外壳连通且无孔。核对拼接前后体积以及保存后完整 DMX 语义。未知流、特殊边面标记、共享引用及重合体积超出本批边界。
- 当前每步拼接两个原始构件。生成后的外壳可用 `map_inspect_mesh` 查看，world 直属网格仍可用既有移动、复制、删除工具返工。改动单个墙或屋顶的尺寸时，从保留的源构件调整，再重新生成候选。已拼接的外壳超出 `edit_world_box` 和本轮连续拼接的适用范围。

## 车库实测

| 检查对象 | 接触区 | 离线结果 |
| --- | --- | --- |
| 测试中的两个盒体 | `64 × 64`，完全贴合 | 两个接触面移除，外壳 10 面、体积 524288，保留两种材质 |
| 屋顶与北墙 | `z=448`，`640 × 16` | 去掉双方 10240 平方单位的接触区域，屋顶底面仍有 366080 平方单位外露 |
| 坡道与地坪 | `x=0`，`256 × 128` | 去掉双方 32768 平方单位的接触区域，地坪前端仍有 32768 平方单位外露，坡面与地坪标高保持原值 |

- A1 基准 SHA-256 为 `4938BC0659915EE36FD3551B6BADC05A185B34E1C6C3368823CAB80D4395E8E3`。A7a 计划 ID 为 `9cd615af-de1f-4f07-8e05-7b9cf5a23045`，候选 SHA-256 为 `F5F239705544316BDE54C794FE432E5EA9C4D05281EF97B827E37DA90C912C65`。
- 复制来源是 `C:\AProgramminglang\CS2Mapmcp\.local\p9\garage-a7a-FEJYeK\mcp_garage_a7a.vmap`，目标是 `C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\content\csgo_addons\mcp_lab\maps\mcp_created\mcp_garage_a7a\mcp_garage_a7a.vmap`。复制后哈希一致，A1 图仍保持原哈希。
- `npm.cmd run build` 与 `node scripts/experiments/garage/p9-garage-a7a.mjs .local/p9/garage-a1-ZBvWcs/report.json` 通过。MCP 端到端检查覆盖基准哈希、接触类型、拒绝替换源图、候选重试、源图不变、外壳闭合、移除区域、屋檐保留、外表面材质及源面角 UV。报告和网格复读结果在 `.local/p9/garage-a7a-FEJYeK/`。
- Hammer 检查可对照北墙与屋顶下沿，以及坡道高端两侧的地坪侧面。另存、Valve 编译、游戏碰撞与光照待验证。A1 的通行反馈尚不能用于判定拼接后候选的行为。

[接触与拼接实现](../../../src/MapAdapter/MeshContact.cs) · [候选生成与验证脚本](../../../scripts/experiments/garage/p9-garage-a7a.mjs)

A2 的 `create_stairs` 在启用 `joinSteps` 时复用上述切分和焊接逻辑，将同一组楼梯的相邻盒体一次拼成闭合外壳。这是楼梯专用路径，通用 `join_static_meshes` 仍限两块受支持网格。[拼接楼梯与独立形体检查图](P9-A2直线楼梯实施与验收规划.md#拼接楼梯与独立形体检查图)
