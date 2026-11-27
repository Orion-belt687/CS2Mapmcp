# 按制图任务查能力

首次连接服务见[安装与第一次查询](../README.md)。已经连上的 agent 可以调用 `map_edit_catalog` 列出编辑操作，再传 `operationType` 查参数和调用层级；创建实体时可加 `className`。例如，要摆静态模型，传 `{"operationType":"create_entity","className":"prop_static"}`。

下表以 2026-11-20 的能力审查为基础，SmartProp 已更新至 A9 第二阶段。**候选**是独立的 VMAP 副本。用 `candidatePlanId` 查询已发布候选，用 `baseCandidatePlanId` 和候选快照继续编辑，或交给同一地图的固定构建任务。表中分别说明哪些结果已复读、编译或由玩家确认。[候选续编与构建](development/MCP候选续编与构建.md) · [已知限制](known-limitations.md) · [历史能力审查](development/MCP能力审查-2026-11-20.md)

| 我想做什么 | 当前入口和边界 | 已验证到哪里 |
| --- | --- | --- |
| 从模板建一张新图 | `map_plan_create` → `map_create_from_template`。需预先登记模板和快照；新图的脚本、构建及部署映射另配。 | 灯光展厅已从模板创建并通过 Valve 编译。[建图记录](development/P7/P7-B模板建图与灯光展厅.md) |
| 找到并放置普通模型 | `asset_search` 搜模型，`create_entity` 放置。可从唯一的已配置来源放静态模型；动态、物理模型按登记类别使用。 | 钢桶样例已写入源图；贴墙电箱的安装锚点另行测定。[摆放模型教程](learning/用MCP在mcp_lab摆放模型.md) · [贴墙样例](development/P9/P9-A6贴面与等距摆放实现记录.md) |
| 开窗、做窗台 | `cut_rectangular_opening` 在墙盒开矩形通孔。`fit_window_trim` 按窗洞尺寸和朝向生成窗套与窗台候选。 | 窗洞的编译碰撞已复读。街景窗套有结构复读与编译记录。[窗洞验证](development/P9/P9-A7b网格挤出分割桥接与开洞.md) · [街景记录](development/planning/收尾开发交接-喷泉水池与临街商铺.md) |
| 用材质做出墙面和地面的区别 | `edit_mesh_faces` 可换面材质或调整 UV；`paint_mesh_blend` 可涂刷两种已登记灰泥材质的第二层。两项都只生成候选。 | 车库已编译，用户确认地板与地基层次可见。其他混合材质仍须逐项适配。[材质样例](development/P9/P9-A3材质混合调研.md) |
| 沿直线放檐沟、栏杆或防撞柱 | `map_edit_catalog` 查询 `place_smartprop` 的档案。在 `compose` 中用 `fit.kind: "line"` 放置，用 `edit_smartprop` 调整长度或两端。旧檐沟和栏杆调用仍可用。 | 三种已复读。檐沟允许水平距离 12.5% 的落差，栏杆和防撞柱要求同高。候选和验证状态见 [A9 通用 SmartProp](development/P9/P9-A9通用SmartProp实现记录.md)。 |
| 铺屋瓦、布防鸟刺和转角接管 | `place_smartprop` 支持已登记资产的 `rect`、`path`、`kit_route`。`smartprop_extract` 生成资产草稿，`smartprop_infer_ports` 推算模型接口。 | Inferno 栏杆保持既有摆放。落水管和 4 英寸管件的三维候选已复读。屋瓦手柄、贴面和接缝的集中核对见 [A9 第二阶段验收](development/P9/P9-A9通用SmartProp实现记录.md#第二阶段验收)。 |
| 让玩家上楼或爬上屋顶 | `create_stairs` 可生成 2–16 级直跑楼梯，新计划默认焊接。`place_climbable_ladder` 可生成带原生可见梯身的攀爬候选。 | 楼梯和街景原生梯子已有结构复读与编译记录。[楼梯记录](development/P9/P9-A2直线楼梯实施与验收规划.md) · [街景原生梯子与扶手](development/planning/收尾开发交接-喷泉水池与临街商铺.md#原生梯子与扶手修订) |
| 让按钮通过脚本开门 | 在登记路径创建脚本候选，挂载 `point_script`，添加 I/O，再用 `script_check_bindings` 核对静态回调。 | 车库已有玩家确认门升降和入口触发的记录；回合复位有脚本模拟记录。[接线教程](learning/用MCP把按钮接到脚本.md) · [车库验收](development/P9/README.md) |
| 让门有起停声，室内外有不同环境音 | `sound_list_events` 查事件名；编辑 `func_movelinear` 的起停音或布置声景、触发区。自定义声音库需要单独编译和安装。 | 车库门声、按钮音和内外声景已有用户试听确认。[声音配置与试听](development/planning/地图声音开发规划.md) |
| 换天空盒、设太阳和雾 | 用 `map_entity_catalog` 查 `env_sky`、`light_environment` 等实体字段，再用 `map_plan_edit` 引用已有天空材质或设置环境参数。从图像制作新天空资源仍缺专用流程。 | 太阳亮度经 Hammer 另存并复读；该轮整套天空与雾的游戏画面待验。[环境验收汇总](development/MCP能力审查-2026-11-20.md) |
| 编译、部署并试玩 | `build_start` / `build_status` 执行登记任务；`deploy_preview` / `deploy_apply` 部署地图 VPK 和一份外置脚本。额外声音依赖要另行处理。 | 展厅有部署、人工试玩和恢复记录。部署进程中断后的恢复另有夹具回归。[试玩记录](development/P8/README.md) · [恢复验证](development/MCP能力审查-2026-11-20.md) |

动手制图可选一条路线：[从模板建图并放置第一个模型](learning/用MCP在mcp_lab摆放模型.md) · [做一面有窗洞和特色材质的墙](learning/用MCP创建墙地板和组合实例.md) · [让按钮触发脚本并检查按键日志](learning/用MCP把按钮接到脚本.md)。

[全部教程](learning/README.md) · [开发记录与规划索引](development/README.md) · [MG_HACHIMI 地图故障记录](development/MG_HACHIMI/README.md)
