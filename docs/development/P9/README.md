# P9 几何、SmartProp 与可玩地图

P9 支持在候选里搭布局、改表面、摆放有尺寸规则的资源，再用 P8 的同版本流程进图。先为玩家路线定尺寸及目标，后决定用几何还是复用原生资源。[编辑目录](../../../src/mcp-server/edit-catalog.ts)

## 形体与表面

| 想做什么 | 操作及检查 |
| --- | --- |
| 搭坡道、楼梯、柱或拱 | 用 `create_world_wedge`、`create_stairs`、`create_world_cylinder` 或 `create_world_arch`。检查局部起点、朝向、主要尺寸及踏步首尾，复读旋转后的世界边界。楼梯候选默认可焊接，侧面选择以实际复读的面 ID 为准。 |
| 给选定表面换材质或改 UV | 用 `map_inspect_mesh` 取得 `meshId`、`topologyHash` 和 `faceId`，再调用 `edit_mesh_faces`。支持换材质保留 UV，也可在受支持的同向共面区使用共享投影。 |
| 做局部起伏或混合层 | `sculpt_ground` 在受支持的水平盒体上按局部中心、半径和高度差改连续地面。`paint_mesh_blend` 针对受支持的平面四边面及已验证的混合材质。外观和实机通行分别核验。 |
| 开窗、挤出或连接网格 | `cut_rectangular_opening` 针对受支持墙面开矩形通孔；`extrude_mesh_face`、`split_mesh_face`、`bridge_mesh_boundaries` 处理受限拓扑。先读接触面再用 `join_static_meshes`，核对外露底面、材质、拓扑及引用。 |
| 贴面、镜像或沿路径布置 | 使用 `place_prop_on_face`、`place_prop_row`、`mirror_meshes` 或 `place_props_along_path`。候选可复读摆放，实际碰撞、贴合和画面需进图检查。 |
| 墙面加涂鸦或标识 | 在 `compose` 里用 `place_static_overlay`，指定局部原点和角度、宽高、`projectionFar` 及材质。参考样本的矩形在局部 +Z 的半个投影深度处，方向和背面剔除需要实际检查。 |

编辑前用 `map_edit_catalog` 查操作能否直接传入或必须放在 `compose.steps[].operation`。几何编辑后应重新读取拓扑和面编号。[几何参数](../../../src/mcp-server/world-geometry.ts) · [网格编辑参数](../../../src/mcp-server/mesh-topology-edits.ts)

## SmartProp

用 `asset_search` 发现资源，`smartprop_describe` 查已登记档案或提取草稿，`map_inspect_smartprop` 复核候选实例的尺寸、方向和路径节点。通过 `place_smartprop` 创建，按档案选线段、矩形、路径、点或套件路线，通过 `edit_smartprop` 修改支持的字段。模型的接口推断是草稿，控制字段、有效长度和端口应依据已确认的资源档案。旧的 `place_linear_smartprop`、`resize_linear_smartprop` 仍可用于已登记的直檐沟样本。[SmartProp 操作定义](../../../src/mcp-server/smart-props.ts)

## 实测与待验

| 用例 | 证据边界 |
| --- | --- |
| 坡道、楼梯、开窗、地形 | 车库候选完成了形体和纹理复读。开窗样例另经 Valve 编译与洞口检查，其他候选的每项外观和通行仍按该图核验。 |
| 面材质、混合和 Overlay | 表面 UV 可复读。混合地面候选经编译，用户确认地板与地基图层可见。静态 Overlay 已确认生成了原生对象并可查询，实际投影待验。 |
| 檐沟、栏杆、屋瓦与三维管件 | 已有原生实例、长度/轮廓和路线候选。以各资产档案为准，结构、Hammer 复核和游戏效果分别记录。 |
| 车库门 | 玩家确认原生移动门板升降及进出触发正常。日志记录关闭、打开到位和 `finish reached; cycle=1`。回合重置有脚本模拟，多人、重生和 bot 导航仍未验收。 |
| 装置复用 | 同一隔离候选复制车库装置后，脚本、父级和 I/O 各自解析，双脚本模拟状态隔离。可从已登记源图做受限选区导入，复杂 prefab、动画及任意资产内部改写需另做样本验证。 |

验收时至少区分候选复读、Hammer 另存、Valve 编译和玩家实际观察。最终路线在同一版本检查出生、通行、交互、终点和复位。[试玩流程](../P8/README.md) · [几何回归](../../../tests/p9-mesh-smoke.mjs) · [车库脚本回归](../../../tests/p9c-gate-smoke.mjs)
