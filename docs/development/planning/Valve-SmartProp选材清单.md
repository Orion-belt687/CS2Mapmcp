# Valve SmartProp 选材清单

2026-11-21 直接读取本机 CS2 基础游戏包 `game/csgo/pak01_dir.vpk` 的 VPK v2 目录树，得到 370 个不同的 `.vsmart_c` 条目。以下使用 VMAP 引用的逻辑路径 `.vsmart`。范围限该包，不含 Workshop、其他 addon 或其他游戏包。目录树 SHA-256 为 `05f2e731e2b3fa08c996ec641eff4e6d560634b582b541156f1928b3cd5fc1f2`。

## 商铺和侧巷先选哪些

下表是按用户已提出的构件整理的候选。由用户勾定具体资产；同一用途列出多个候选时可任选或另选清单里的条目。sol 负责核实控件、实现放置、报告限制。候选名称只能帮助选材，坡度、尺寸适配、碰撞和图案以实物核实为准。

| 场景部位 | 完整逻辑路径 | 当前依据或验收重点 |
| --- | --- | --- |
| 按钮平台水平段 | `models/generic/trimkit_01/trimkit_01_railing_generic.vsmart` | 已有同高直段适配，优先用于现场对照。 |
| 楼梯栏杆与平台转角 | `models/de_inferno/railing_kit_01/railing_kit_01_straight.vsmart` | 候选直段，斜放时检查立柱及上下端。 |
| 楼梯栏杆与平台转角 | `models/de_inferno/railing_kit_01/railing_kit_01_corners.vsmart` | 候选转角，需与直段试拼。 |
| 梯身 | `models/props/de_train/hr_train_s2/train_steel/train_ladder_steel_01.vsmart` | 候选钢梯；攀爬面、上平台与返回单独验。 |
| 梯身 | `models/generic/ladder_01/ladder_01.vsmart` | 候选梯身，核对其实际形态与安装高度。 |
| 屋面铺装 | `models/generic/roof_shingles_01/roof_shingles_generic_01.vsmart` | 候选屋瓦，检查两块不同尺寸屋面的铺设方向和边缘收口。 |
| 窗套 | `models/cs_italy/italy_windowkit_01/italy_windowkit01_window_01.vsmart` | 候选窗套，用两个洞口尺寸检查是否适配。 |
| 局部表面细节 | `models/cs_italy/italy_windowkit_01/italy_windowkit01a_decals.vsmart` | 候选窗套贴花，先确认实际图案、受面和可调参数。 |
| 檐沟 | `models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart` | 已有直段适配，记录含小落差样例。 |
| 落水管 | `models/generic/gutter_kit_01/gutter_kit_pipes_generic_01.vsmart` | 候选原生管件；检查竖管、弯头和定位器。 |

开发时按**具体路径**记录进度：用户选定 → 控件已核实 → MCP 生成原生实例并复读资产路径 → 编译 → 用户与 agent 联合验收。若需换资产或用网格替代，先列出失败原因与候选路径，交给用户决定。[场景交接](收尾开发交接-喷泉水池与临街商铺.md)

## 按原包目录浏览

展开目录可逐项查中文用途，也可以在文件中搜索“店面”“窗楣”“墙脚”“墙面”“屋瓦”“渗漏”。“名称推断”依据资源名和父目录，供选材；实际外观、尺寸、控件和运行行为需另验。“样本记录”和“已有实现”见[本机样本与适配记录](../P9/P9-A扩展SmartProp镜像与曲线布线.md)。

清单采集时 `models/` 有 341 项，另有 29 项在 `smartprops/`。现有 `asset_search` 和资源草稿工具支持两个前缀。[路径定义](../../../src/mcp-server/model-schemas.ts) · [搜索实现](../../../src/mcp-server/model-assets.ts)

<details>
<summary>models/ar_baggage/（5）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/ar_baggage/conveyor/conveyor_decal_numbers.vsmart` | 传送带上的数字编号贴花 | 名称推断 |
| `models/ar_baggage/conveyor/conveyor_hangers_01.vsmart` | 吊装传送带的挂架 | 名称推断 |
| `models/ar_baggage/conveyor/conveyor_kit_01.vsmart` | 拼装行李传送带 | 名称推断 |
| `models/ar_baggage/conveyor/conveyor_supports_01.vsmart` | 传送带的支撑架 | 名称推断 |
| `models/ar_baggage/conveyor/hvac_kit_01.vsmart` | 机场暖通设备套件 | 名称推断 |

</details>

<details>
<summary>models/cs_italy/（13）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/cs_italy/italy_windowkit_01/italy_windowkit01_window_01.vsmart` | Italy 建筑窗户，套件 01 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit01_window_02.vsmart` | Italy 建筑窗户，套件 01 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit01_window_03.vsmart` | Italy 建筑窗户，套件 01 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit01_window_04.vsmart` | Italy 建筑窗户，套件 01 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit01a_decals.vsmart` | Italy 窗套配套贴花；图案待看 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit02_window_01.vsmart` | Italy 建筑窗户，套件 02 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit02_window_02.vsmart` | Italy 建筑窗户，套件 02 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit02_window_03.vsmart` | Italy 建筑窗户，套件 02 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit03_window_01.vsmart` | Italy 建筑窗户，套件 03 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit03_window_02.vsmart` | Italy 建筑窗户，套件 03 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit03_window_03.vsmart` | Italy 建筑窗户，套件 03 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit04_window_01.vsmart` | Italy 建筑窗户，套件 04 | 名称推断 |
| `models/cs_italy/italy_windowkit_01/italy_windowkit05_window_01.vsmart` | Italy 建筑窗户，套件 05 | 名称推断 |

</details>

<details>
<summary>models/de_cache_s2/（3）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/de_cache_s2/robot_debris_01/robot_debris_01.vsmart` | 机器人残骸，作散落布景 | 名称推断 |
| `models/de_cache_s2/shipping_container_custom_01/ch2_container_custom_01.vsmart` | 定制货运集装箱 | 名称推断 |
| `models/de_cache_s2/table_01/ch2_chair_01.vsmart` | 椅子，室内陈设 | 名称推断 |

</details>

<details>
<summary>models/de_cbble/（45）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/de_cbble/cannon/medieval_cannon_01.vsmart` | 中世纪火炮陈设 | 名称推断 |
| `models/de_cbble/cbble_candle_holder/cbble_candle_holder.vsmart` | 烛台 | 名称推断 |
| `models/de_cbble/cbble_candle_holder/cbble_candle_holder_stick.vsmart` | 烛台配件 | 名称推断 |
| `models/de_cbble/cbble_chalice/cbble_expo.vsmart` | 圣杯目录中的展示件，具体外形待看 | 名称推断 |
| `models/de_cbble/cbble_chimney/cbble_chimney.vsmart` | 屋顶烟囱 | 名称推断 |
| `models/de_cbble/cbble_curtains/cbble_curtain_long/cbble_curtain_long.vsmart` | 长帘 | 名称推断 |
| `models/de_cbble/cbble_curtains/cbble_roll_up_curtain/cbble_roll_up_curtain.vsmart` | 卷帘 | 名称推断 |
| `models/de_cbble/cbble_fusebox/cbble_fusebox.vsmart` | 墙面保险丝盒 | 名称推断 |
| `models/de_cbble/cbble_light_fixtures/cbble_light_fixtures.vsmart` | 建筑灯具 | 名称推断 |
| `models/de_cbble/cbble_metal_railing/cbble_metal_railing.vsmart` | 金属栏杆，平台或边缘防护外观 | 名称推断 |
| `models/de_cbble/cbble_metal_railing/cbble_metal_railing_02.vsmart` | 金属栏杆，平台或边缘防护外观 | 名称推断 |
| `models/de_cbble/cbble_ornate_deco/cbble_ornate_deco.vsmart` | 建筑华饰件 | 名称推断 |
| `models/de_cbble/cbble_sculptures/cbble_sculptures.vsmart` | 雕像与雕塑陈设 | 名称推断 |
| `models/de_cbble/cbble_signage/cbble_bombsite_signs/cbble_bombsite_signs.vsmart` | 炸弹区标识 | 名称推断 |
| `models/de_cbble/cbble_signage/cbble_signage.vsmart` | 场景标识牌 | 名称推断 |
| `models/de_cbble/cbble_spires/cbble_spire.vsmart` | 塔尖，装饰屋顶轮廓 | 名称推断 |
| `models/de_cbble/cbble_well/cbble_well.vsmart` | 庭院水井 | 名称推断 |
| `models/de_cbble/cbble_white_board/cbble_white_board.vsmart` | 白板陈设 | 名称推断 |
| `models/de_cbble/cbble_window_wood_04/cbble_window_wood_04.vsmart` | 木窗 | 名称推断 |
| `models/de_cbble/cbble_window_wood_05/cbble_window_wood_05.vsmart` | 木窗 | 名称推断 |
| `models/de_cbble/corner_braces/corner_brace_inner_4.vsmart` | 内角斜撑，装饰或拼接构架 | 名称推断 |
| `models/de_cbble/courtyard/courtyard_stairs/cbble_courtyard_stairs.vsmart` | 庭院楼梯 | 名称推断 |
| `models/de_cbble/courtyard/courtyard_stairs/cbble_courtyard_trim.vsmart` | 庭院建筑收边 | 名称推断 |
| `models/de_cbble/decorative/decorative_pillar_03.vsmart` | 装饰立柱 | 名称推断 |
| `models/de_cbble/doors/cbble_door_03/cbble_door_03.vsmart` | 建筑门 | 名称推断 |
| `models/de_cbble/doors/cbble_door_04/cbble_door_04.vsmart` | 建筑门 | 名称推断 |
| `models/de_cbble/doors/cbble_door_narrow/cbble_door_narrow.vsmart` | 窄门 | 名称推断 |
| `models/de_cbble/interior_architecture/wood_panelling/wooden_panel_trim_1.vsmart` | 木护墙板收边 | 名称推断 |
| `models/de_cbble/pedestal_wood/pedestal_wood_01.vsmart` | 木制基座 | 名称推断 |
| `models/de_cbble/rope_barrier/rope_barrier_01.vsmart` | 绳索隔离栏 | 名称推断 |
| `models/de_cbble/trim/crenellations/crenellation_trim_12.vsmart` | 城垛边饰 | 名称推断 |
| `models/de_cbble/trim/exterior_trim_1/exterior_trim_1.vsmart` | 外立面饰线，不同型面或规格 | 名称推断 |
| `models/de_cbble/trim/exterior_trim_1/exterior_trim_1_12.vsmart` | 外立面饰线，不同型面或规格 | 名称推断 |
| `models/de_cbble/trim/exterior_trim_1/exterior_trim_1_16.vsmart` | 外立面饰线，不同型面或规格 | 名称推断 |
| `models/de_cbble/trim/exterior_trim_2/exterior_trim_2.vsmart` | 外立面饰线，不同型面或规格 | 名称推断 |
| `models/de_cbble/trim/exterior_trim_2/exterior_trim_2_20.vsmart` | 外立面饰线，不同型面或规格 | 名称推断 |
| `models/de_cbble/trim/exterior_trim_3/exterior_trim_3_12.vsmart` | 外立面饰线，不同型面或规格 | 名称推断 |
| `models/de_cbble/trim/exterior_trim_3/exterior_trim_3_16.vsmart` | 外立面饰线，不同型面或规格 | 名称推断 |
| `models/de_cbble/trim/exterior_trim_3/exterior_trim_3_24.vsmart` | 外立面饰线，不同型面或规格 | 名称推断 |
| `models/de_cbble/trim/ground_trim_1/ground_trim_1_short.vsmart` | 墙脚饰线，不同高度 | 名称推断 |
| `models/de_cbble/trim/ground_trim_1/ground_trim_1_tall.vsmart` | 墙脚饰线，不同高度 | 名称推断 |
| `models/de_cbble/trim/ground_trim_1/ground_trim_1_xtall.vsmart` | 墙脚饰线，不同高度 | 名称推断 |
| `models/de_cbble/trim/roof_trim_01/roof_trim_01.vsmart` | 屋顶收边 | 名称推断 |
| `models/de_cbble/windows/cbble_windows_01.vsmart` | 城堡建筑窗户 | 名称推断 |
| `models/de_cbble/wooden_railings/wooden_railings_01.vsmart` | 木栏杆 | 名称推断 |

</details>

<details>
<summary>models/de_inferno/（39）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/de_inferno/bk01/bk01_leak01.vsmart` | 建筑渗漏痕迹候选，贴附方式待看 | 名称推断 |
| `models/de_inferno/bk01/bk01_leak02.vsmart` | 建筑渗漏痕迹候选，贴附方式待看 | 名称推断 |
| `models/de_inferno/bk01/bk01_topwindowtrims01_a.vsmart` | 窗顶饰线，用于窗楣收口 | 名称推断 |
| `models/de_inferno/bk01/bk01_w01_a.vsmart` | BK01 建筑组件，编号不足以判断具体用途 | 名称推断 |
| `models/de_inferno/frame_kit_01/fk01_f04_window01.vsmart` | 窗框套件的窗户组件 | 名称推断 |
| `models/de_inferno/frame_kit_01/fk01_rollupframe_128x128_01.vsmart` | 卷帘开口边框 | 名称推断 |
| `models/de_inferno/frame_kit_01/fk01_rollupframe_56x112_01.vsmart` | 卷帘开口边框 | 名称推断 |
| `models/de_inferno/frame_kit_01/fk01_rollupframe_68x112_01.vsmart` | 卷帘开口边框 | 名称推断 |
| `models/de_inferno/frame_kit_01/fk01_w04_attachment_01.vsmart` | 框架套件的附加件，具体安装位置待看 | 名称推断 |
| `models/de_inferno/grass/inferno_grass_border_kit.vsmart` | 草地边缘过渡 | 名称推断 |
| `models/de_inferno/inferno_apartment_windows_01/inferno_apartment_windows_01_kit.vsmart` | 公寓窗户组合 | 名称推断 |
| `models/de_inferno/inferno_background_buildings_01/inferno_background_balcony_kit_01.vsmart` | 远景建筑阳台 | 名称推断 |
| `models/de_inferno/inferno_background_buildings_01/inferno_background_building_kit_01.vsmart` | 远景建筑组合 | 名称推断 |
| `models/de_inferno/inferno_background_buildings_01/inferno_background_shutters_kit_01.vsmart` | 远景窗扇或百叶 | 名称推断 |
| `models/de_inferno/inferno_door_wood_01/inferno_door_01a.vsmart` | 建筑门 | 名称推断 |
| `models/de_inferno/inferno_fence_background_01/inferno_fence_background_01_128.vsmart` | 远景围栏 | 名称推断 |
| `models/de_inferno/inferno_fence_background_01/inferno_fence_background_01_128_path.vsmart` | 远景围栏 | 名称推断 |
| `models/de_inferno/inferno_fence_background_01/inferno_fence_background_01_96.vsmart` | 远景围栏 | 名称推断 |
| `models/de_inferno/inferno_rollup_door_01/inferno_rollup_door_128_112_01.vsmart` | 卷帘门外观 | 名称推断 |
| `models/de_inferno/inferno_rollup_door_01/inferno_rollup_door_128_128_01.vsmart` | 卷帘门外观 | 名称推断 |
| `models/de_inferno/inferno_rollup_door_01/inferno_rollup_door_56_112_01.vsmart` | 卷帘门外观 | 名称推断 |
| `models/de_inferno/inferno_rollup_door_01/inferno_rollup_door_68_112_01.vsmart` | 卷帘门外观 | 名称推断 |
| `models/de_inferno/inferno_shop_front_01/inferno_shop_front_160_01.vsmart` | 商铺正面组件，用于沿街店面 | 名称推断 |
| `models/de_inferno/inferno_shop_front_01/inferno_shop_front_corner_160_01.vsmart` | 商铺转角组件 | 名称推断 |
| `models/de_inferno/inferno_shop_front_01/inferno_shop_front_pillar_160_01.vsmart` | 商铺立柱，分隔橱窗或入口 | 名称推断 |
| `models/de_inferno/inferno_wine_plant/inferno_wine_plant_01a.vsmart` | 葡萄藤类植栽候选 | 名称推断 |
| `models/de_inferno/inferno_wine_plant/inferno_wine_plant_01b.vsmart` | 葡萄藤类植栽候选 | 名称推断 |
| `models/de_inferno/inferno_wine_plant/inferno_wine_plant_01c.vsmart` | 葡萄藤类植栽候选 | 名称推断 |
| `models/de_inferno/inferno_wine_plant/inferno_wine_plant_01d.vsmart` | 葡萄藤类植栽候选 | 名称推断 |
| `models/de_inferno/railing_kit_01/railing_kit_01.vsmart` | 栏杆套件 | 名称推断 |
| `models/de_inferno/railing_kit_01/railing_kit_01_corners.vsmart` | 已登记点件与 `kit_route` 转角，已复读、编译并观察 | `fit_verified` |
| `models/de_inferno/railing_kit_01/railing_kit_01_nobalcony.vsmart` | 栏杆套件的无阳台版本 | 名称推断 |
| `models/de_inferno/railing_kit_01/railing_kit_01_straight.vsmart` | 栏杆直段，能否沿坡待测 | 名称推断 |
| `models/de_inferno/railing_kit_01/trim_kit_01.vsmart` | 通用建筑饰边 | 名称推断 |
| `models/de_inferno/railing_kit_01/trim_kit_01_corners.vsmart` | 饰边转角 | 名称推断 |
| `models/de_inferno/railing_kit_01/trim_kit_01_singlepieces.vsmart` | 独立饰边零件 | 名称推断 |
| `models/de_inferno/roof/roof_shingles_01/smartprops/inferno_roof_shingles_01.vsmart` | Inferno 屋面瓦片，面域铺装候选 | 名称推断 |
| `models/de_inferno/stone_wall_09/inferno_stonewall09_bg_rock_a.vsmart` | 背景石墙用岩石 | 名称推断 |
| `models/de_inferno/stone_wall_09/inferno_stonewall09_bg_rockline_a.vsmart` | 背景石墙用成排岩石 | 名称推断 |

</details>

<details>
<summary>models/de_overpass/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/de_overpass/garbage/garbage_bin_02.vsmart` | 垃圾箱 | 名称推断 |

</details>

<details>
<summary>models/foliage/（2）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/foliage/background/background_foliage_grass_kit_03.vsmart` | 远景草丛 | 名称推断 |
| `models/foliage/background/background_foliage_tree_kit_01.vsmart` | 远景树木 | 名称推断 |

</details>

<details>
<summary>models/generic/（179）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/generic/ac_unit_wall_mounted_01/ac_unit_wall_mounted_01.vsmart` | 壁挂空调外机 | 名称推断 |
| `models/generic/accespanel_kit_01/accespanel_kit_01.vsmart` | 检修面板 | 名称推断 |
| `models/generic/alarm_box_01/alarm_box_01.vsmart` | 报警盒 | 名称推断 |
| `models/generic/ammo_box_01/ammo_box_01.vsmart` | 弹药盒陈设 | 名称推断 |
| `models/generic/ammo_container_large_01/ammo_container_large_01.vsmart` | 大型弹药容器陈设 | 名称推断 |
| `models/generic/ammo_crate_01/ammo_crate_01.vsmart` | 弹药板条箱陈设 | 名称推断 |
| `models/generic/antenna_kit_01/antennakit01_antenna_01.vsmart` | 天线本体 | 名称推断 |
| `models/generic/antenna_kit_01/antennakit01_components_01.vsmart` | 天线安装配件 | 名称推断 |
| `models/generic/antenna_kit_01/antennakit01_components_cable_01.vsmart` | 天线配套线缆 | 名称推断 |
| `models/generic/antenna_kit_01/antennakit01_satellite_dish_01.vsmart` | 卫星接收天线 | 名称推断 |
| `models/generic/armor_knight_01/armor_knight_01.vsmart` | 骑士铠甲陈设 | 名称推断 |
| `models/generic/atm_01/atm_01.vsmart` | 自动取款机 | 名称推断 |
| `models/generic/baggage_cart_01/baggage_cart_01.vsmart` | 行李推车 | 名称推断 |
| `models/generic/barrel_kit_01/barrel_kit_01.vsmart` | 桶类陈设组合 | 名称推断 |
| `models/generic/barrier_concrete_kit_01/barrier_concrete_kit_01.vsmart` | 混凝土隔离墩 | 名称推断 |
| `models/generic/barstool_01/barstool_01.vsmart` | 吧台高脚凳 | 名称推断 |
| `models/generic/bench_wood_01/bench_wood_01.vsmart` | 木长椅 | 名称推断 |
| `models/generic/bird_spikes_01/bird_spikes_01.vsmart` | 原生折线与曲线路径防鸟刺，Hammer 确认渲染，保存件可复读 | `fit_verified` |
| `models/generic/bollard_kit_01/bollard_kit_01.vsmart` | 防撞柱，街沿与入口隔离。已复读 256–384 单位直段样例。 | `fit_verified`，[A9 联合验收](../P9/P9-A9通用SmartProp实现记录.md) |
| `models/generic/book_kit_01/book_kit_01.vsmart` | 书籍陈设 | 名称推断 |
| `models/generic/building_vent_kit_01/building_vent_kit_01.vsmart` | 建筑通风口 | 名称推断 |
| `models/generic/bust_01/bust_01.vsmart` | 半身雕像 | 名称推断 |
| `models/generic/bust_02/bust_02.vsmart` | 半身雕像 | 名称推断 |
| `models/generic/cable_drum_kit_01/cable_drum_kit_01.vsmart` | 电缆卷筒 | 名称推断 |
| `models/generic/cable_kit_01/ck01_cableboxes_01.vsmart` | 电缆接线盒 | 名称推断 |
| `models/generic/cable_kit_01/ck01_metal_01_a.vsmart` | 线缆套件中的金属组件，具体接法待看 | 名称推断 |
| `models/generic/cable_kit_01/ck01_plastic_02_hangingcables.vsmart` | 悬挂线缆组件 | 名称推断 |
| `models/generic/cable_kit_01/ck01_plastic_pipes_01.vsmart` | 塑料线管 | 名称推断 |
| `models/generic/cable_kit_01/ck01_plasticpipe_01_a.vsmart` | 塑料线管 | 名称推断 |
| `models/generic/cable_kit_02/cable_kit_02.vsmart` | 线缆套件 | 名称推断 |
| `models/generic/cable_kit_02/cable_kit_02_startercable.vsmart` | 线缆起始段 | 名称推断 |
| `models/generic/ceiling_fan_01/ceiling_fan_kit_01.vsmart` | 吊扇 | 名称推断 |
| `models/generic/ceramic_kit_01/ceramic_kit_01.vsmart` | 陶瓷器皿陈设 | 名称推断 |
| `models/generic/ceramic_kit_01/ceramic_kit_02.vsmart` | 陶瓷器皿陈设 | 名称推断 |
| `models/generic/chair_folding_01/chair_folding_01.vsmart` | 折叠椅 | 名称推断 |
| `models/generic/chair_plastic_bucket_01/chair_plastic_bucket_01.vsmart` | 桶形塑料椅 | 名称推断 |
| `models/generic/chandelier_01/chandelier_01.vsmart` | 吊灯 | 名称推断 |
| `models/generic/chimney_kit_01/chimney_kit_01.vsmart` | 烟囱组合 | 名称推断 |
| `models/generic/church_bell_01/church_bell_01.vsmart` | 教堂钟 | 名称推断 |
| `models/generic/conveyor_control_panel_01/conveyor_control_box_01.vsmart` | 传送带控制箱 | 名称推断 |
| `models/generic/conveyor_control_panel_01/conveyor_control_panel_buttons_01.vsmart` | 传送带控制面板按钮外观 | 名称推断 |
| `models/generic/crate_equipment_kit_01/crate_equipment_kit_01.vsmart` | 器材箱 | 名称推断 |
| `models/generic/crate_ibc_kit_01/crate_ibc_kit_01.vsmart` | IBC 集装容器 | 名称推断 |
| `models/generic/crate_plastic_01/crate_plastic_01.vsmart` | 塑料箱 | 名称推断 |
| `models/generic/crate_supply_cloth_01/crate_supply_cloth_01.vsmart` | 带布料的补给箱候选 | 名称推断 |
| `models/generic/crate_wooden_01/crate_wooden_01.vsmart` | 木箱 | 名称推断 |
| `models/generic/door_large_factory_01/door_large_factory_01.vsmart` | 大型厂房门 | 名称推断 |
| `models/generic/doorbell_kit_01/doorbell_kit_01.vsmart` | 门铃组件 | 名称推断 |
| `models/generic/doors/barn_door_01/barn_door_01.vsmart` | 谷仓门 | 名称推断 |
| `models/generic/doors/door_kit_01/door_double_01.vsmart` | 双扇门 | 名称推断 |
| `models/generic/doors/door_kit_01/door_double_02.vsmart` | 双扇门 | 名称推断 |
| `models/generic/doors/door_kit_01/door_double_03.vsmart` | 双扇门 | 名称推断 |
| `models/generic/doors/door_kit_01/door_simple_40_92_01.vsmart` | 普通单门 | 名称推断 |
| `models/generic/doors/door_kit_01/door_simple_40_92_02.vsmart` | 普通单门 | 名称推断 |
| `models/generic/doors/door_kit_01/door_simple_56_112_01.vsmart` | 普通单门 | 名称推断 |
| `models/generic/doors/door_simple_01/door_simple_01.vsmart` | 普通单门 | 名称推断 |
| `models/generic/dosimeter_01/dosimeter_01.vsmart` | 剂量计道具 | 名称推断 |
| `models/generic/earthquake_kit_01/bldg_earthquake_kit_01.vsmart` | 建筑震损场景套件，构成待看 | 名称推断 |
| `models/generic/electrical_boxes_kit_01/electrical_boxes_kit_01.vsmart` | 电气设备箱 | 名称推断 |
| `models/generic/electrical_boxes_kit_01/electrical_boxes_kit_01_pipes_medium.vsmart` | 电箱配套中号线管 | 名称推断 |
| `models/generic/electrical_boxes_kit_01/electrical_boxes_kit_01_pipes_small.vsmart` | 电箱配套小号线管 | 名称推断 |
| `models/generic/electrical_meters_01/electrical_meters_01.vsmart` | 电表 | 名称推断 |
| `models/generic/fire_extinguisher_01/fire_extinguisher_01.vsmart` | 灭火器 | 名称推断 |
| `models/generic/flagkit_01/flag_kit_01.vsmart` | 旗帜 | 名称推断 |
| `models/generic/fluorescent_lights_01/fluorescent_lights_01.vsmart` | 荧光灯具 | 名称推断 |
| `models/generic/foutanin_01/fountain_01.vsmart` | 喷泉构件，池体陈设候选；喷水效果待另验 | 名称推断 |
| `models/generic/furniture/couch_01/couch_01.vsmart` | 沙发 | 名称推断 |
| `models/generic/furniture/couch_02/couch_02.vsmart` | 沙发 | 名称推断 |
| `models/generic/garbage_bin_kit_01/garbage_bin_01_a.vsmart` | 垃圾桶 | 名称推断 |
| `models/generic/garbage_bin_kit_01/garbage_bin_02_a.vsmart` | 垃圾桶 | 名称推断 |
| `models/generic/garden_kit_01/metalbucket_01.vsmart` | 金属水桶 | 名称推断 |
| `models/generic/garden_kit_01/wateringcan_01.vsmart` | 浇花壶 | 名称推断 |
| `models/generic/gardening_tools_kit_01/gardening_tools_kit_01.vsmart` | 园艺工具陈设 | 名称推断 |
| `models/generic/gas_meters_01/gk01_gas_kit_01.vsmart` | 燃气设施套件 | 名称推断 |
| `models/generic/grapplinghook_01/grapplinghook_01.vsmart` | 抓钩道具 | 名称推断 |
| `models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart` | 屋檐集水槽，已适配端点放置与小落差 | `compiled`，[A9 联合验收](../P9/P9-A9通用SmartProp实现记录.md) |
| `models/generic/gutter_kit_01/gutter_kit_pipes_01.vsmart` | 建筑排水管套件 | 名称推断 |
| `models/generic/gutter_kit_01/gutter_kit_pipes_generic_01.vsmart` | 落水管组合；样本含定位器和尺寸控件 | 样本记录 |
| `models/generic/gutter_kit_01/gutter_kit_pipes_generic_holder_component_01.vsmart` | 落水管固定支架组件 | 名称推断 |
| `models/generic/hand_truck_dolly_01/hand_truck_dolly_01.vsmart` | 手推搬运车 | 名称推断 |
| `models/generic/handheld_lamp_kit_01/handheld_lamp_kit_01.vsmart` | 手持灯具 | 名称推断 |
| `models/generic/hvac_unit_large_01/hvac_unit_large_01.vsmart` | 大型暖通设备 | 名称推断 |
| `models/generic/interior_lamp_kit_01/interior_lamp_kit_01.vsmart` | 室内灯具 | 名称推断 |
| `models/generic/interior_lamp_kit_03/interior_lamp_kit_03.vsmart` | 室内灯具 | 名称推断 |
| `models/generic/junction_box_01/junction_box_01.vsmart` | 接线盒 | 名称推断 |
| `models/generic/ladder_01/ladder_01.vsmart` | 通用梯身；样本有开合外观、颜色和材质选项 | 样本记录 |
| `models/generic/lamp_industrial_01/lamp_industrial_01.vsmart` | 工业灯具 | 名称推断 |
| `models/generic/lamp_kit_01/lamp_kit_01.vsmart` | 通用灯具 | 名称推断 |
| `models/generic/lamp_kit_02/lamp_kit_02.vsmart` | 通用灯具 | 名称推断 |
| `models/generic/lamp_kit_03/lamp_kit_03_lamp_01.vsmart` | 通用灯具 | 名称推断 |
| `models/generic/lamp_kit_03/lamp_kit_03_lamp_02.vsmart` | 通用灯具 | 名称推断 |
| `models/generic/lockers_01/lockers_01.vsmart` | 储物柜 | 名称推断 |
| `models/generic/lockers_01/lockers_01_doors_numbers.vsmart` | 储物柜门编号 | 名称推断 |
| `models/generic/lockers_01/lockers_01_doors_vsmart.vsmart` | 储物柜门组件 | 名称推断 |
| `models/generic/logo_train_badge_01/logo_train_badge_01.vsmart` | 列车徽标装饰 | 名称推断 |
| `models/generic/luggage_cart_01/luggage_cart_01.vsmart` | 行李搬运车 | 名称推断 |
| `models/generic/mailbox_01/mailbox_01.vsmart` | 信箱 | 名称推断 |
| `models/generic/mailbox_kit_01/mailbox_kit_01.vsmart` | 信箱 | 名称推断 |
| `models/generic/mailbox_kit_01/mailbox_kit_01_letters_01.vsmart` | 信箱配套信件 | 名称推断 |
| `models/generic/mailbox_kit_02/mailbox_kit_02.vsmart` | 信箱套件 | 名称推断 |
| `models/generic/mailbox_kit_02/mailbox_kit_02_door.vsmart` | 信箱门组件 | 名称推断 |
| `models/generic/manholecoverkit_01/manholecoverkit_01.vsmart` | 地面井盖 | 名称推断 |
| `models/generic/metal_gates_kit_01/metal_gate_01.vsmart` | 金属大门 | 名称推断 |
| `models/generic/metal_gates_kit_01/metal_gate_02_a.vsmart` | 金属大门 | 名称推断 |
| `models/generic/metal_gates_kit_01/metal_gate_02_b.vsmart` | 金属大门 | 名称推断 |
| `models/generic/metal_gates_kit_01/metal_gate_03.vsmart` | 金属大门 | 名称推断 |
| `models/generic/metal_gates_kit_01/metal_gate_folding_01.vsmart` | 折叠式金属门 | 名称推断 |
| `models/generic/missile_01/missile_01.vsmart` | 导弹外形陈设 | 名称推断 |
| `models/generic/pallet_jack_01/pallet_jack_01.vsmart` | 托盘搬运车 | 名称推断 |
| `models/generic/payphone_old_01/payphone_old_01.vsmart` | 老式公共电话 | 名称推断 |
| `models/generic/pictures_01/pictures_01.vsmart` | 挂画或图片陈设 | 名称推断 |
| `models/generic/pipe_kit_01_04_inch/pipe_kit_01_04_inch.vsmart` | 同系列 4 英寸普通模型已登记 `kit_route`，含直管、45° 和 90° 弯头 | [A9 三维候选](../P9/P9-A9通用SmartProp实现记录.md#三维管件集中候选) |
| `models/generic/pipe_kit_01_10_inch/pipe_kit_01_10_inch.vsmart` | 10 英寸管件 | 名称推断 |
| `models/generic/pipe_kit_01_hvac/pipe_kit_01_hvac.vsmart` | 暖通管道套件 | 名称推断 |
| `models/generic/planter_kit_01/planterkit01_planter_01.vsmart` | 花槽 | 名称推断 |
| `models/generic/planter_kit_01/planterkit01_planter_01_flowers.vsmart` | 花槽配花卉 | 名称推断 |
| `models/generic/planter_kit_01/planterkit01_planter_02.vsmart` | 花槽或种植容器 | 名称推断 |
| `models/generic/planter_kit_01/planterkit01_planter_03.vsmart` | 花槽或种植容器 | 名称推断 |
| `models/generic/planter_kit_01/planterkit01_planter_04.vsmart` | 花槽或种植容器 | 名称推断 |
| `models/generic/planter_kit_01/planterkit01_planter_04_ground.vsmart` | 花槽地面配件，形态待看 | 名称推断 |
| `models/generic/planter_kit_01/planterkit01_planter_04_hanging.vsmart` | 悬挂花槽组件 | 名称推断 |
| `models/generic/planter_kit_01/planterkit01_planter_05.vsmart` | 花槽或种植容器 | 名称推断 |
| `models/generic/plants/cress_plant_kit/cress_plant_flowers_01.vsmart` | 开花植株 | 名称推断 |
| `models/generic/plastic_crate_kit_01/plastic_crate_kit_01.vsmart` | 塑料周转箱 | 名称推断 |
| `models/generic/postcard_kit_01/pk01_calendar_01.vsmart` | 日历 | 名称推断 |
| `models/generic/postcard_kit_01/pk01_calendarholder_wall_01.vsmart` | 壁挂日历架 | 名称推断 |
| `models/generic/postcard_kit_01/pk01_postcard_01.vsmart` | 明信片 | 名称推断 |
| `models/generic/postcard_kit_01/pk01_postcardholder_standing_01.vsmart` | 落地式明信片展示架 | 名称推断 |
| `models/generic/postcard_kit_01/pk01_postcardholder_wall_01.vsmart` | 壁挂式明信片展示架 | 名称推断 |
| `models/generic/radiatiors_02/radiators_02.vsmart` | 暖气片 | 名称推断 |
| `models/generic/radiatiors_02/radiators_02_3stack.vsmart` | 三件堆叠暖气片陈设候选 | 名称推断 |
| `models/generic/radiatiors_02/radiators_02_assembly_01.vsmart` | 暖气片组合 | 名称推断 |
| `models/generic/radiatiors_02/radiators_02_pipes.vsmart` | 暖气片管路 | 名称推断 |
| `models/generic/radiatiors_02/radiators_02_rectangular_01.vsmart` | 矩形暖气片 | 名称推断 |
| `models/generic/radiator_01/radiator_01.vsmart` | 暖气片 | 名称推断 |
| `models/generic/restaurant_sign_01/restaurant_sign_01.vsmart` | 餐馆招牌 | 名称推断 |
| `models/generic/roof_shingles_01/roof_shingles_generic_01.vsmart` | 已登记 `rect`，两块支承面和原位改尺寸已复读，Hammer 手柄方向已确认 | `fit_verified` |
| `models/generic/salt_locker_01/salt_locker_01.vsmart` | 储盐箱或柜，适合街道维护布景 | 名称推断 |
| `models/generic/security_camera_01/security_camera_01.vsmart` | 监控摄像头 | 名称推断 |
| `models/generic/shelve_industrial_kit_01/shelve_industrial_kit_01_drawers.vsmart` | 工业货架抽屉 | 名称推断 |
| `models/generic/shelve_industrial_kit_01/shelve_industrial_kit_01_shelves.vsmart` | 工业货架层板 | 名称推断 |
| `models/generic/shipping_container_01/shipping_container_01.vsmart` | 货运集装箱 | 名称推断 |
| `models/generic/shipping_container_01/shipping_container_02.vsmart` | 货运集装箱 | 名称推断 |
| `models/generic/sign_kit_01/sign_01_farmacia.vsmart` | 药店招牌 | 名称推断 |
| `models/generic/sign_kit_01/sign_01_tabacco_lotto.vsmart` | 烟草与彩票商店招牌 | 名称推断 |
| `models/generic/sign_kit_01/sign_02_farmacia.vsmart` | 药店招牌 | 名称推断 |
| `models/generic/street_trashcan_03/street_trashcan_03.vsmart` | 街道垃圾桶 | 名称推断 |
| `models/generic/streetlamps_01/streetlamp_01.vsmart` | 路灯 | 名称推断 |
| `models/generic/streetnamekit_01/streetnamekit_01_a.vsmart` | 街名牌 | 名称推断 |
| `models/generic/streetnamekit_01/streetnumberplate_01_a.vsmart` | 门牌号 | 名称推断 |
| `models/generic/streetsign_kit_01/streetsign_kit_01_pole_junction.vsmart` | 路牌杆连接件 | 名称推断 |
| `models/generic/streetsign_kit_01/streetsign_kit_01_pole_standing.vsmart` | 落地路牌杆 | 名称推断 |
| `models/generic/streetsign_kit_01/streetsign_kit_01_pole_wallattach_01.vsmart` | 路牌墙面支架 | 名称推断 |
| `models/generic/streetsign_kit_01/streetsign_kit_01_sign.vsmart` | 路牌牌面 | 名称推断 |
| `models/generic/tableware_kit_01/tablewarekit01_assembly_01.vsmart` | 配套餐具组合 | 名称推断 |
| `models/generic/tableware_kit_01/tablewarekit01_cup_01.vsmart` | 杯子 | 名称推断 |
| `models/generic/tableware_kit_01/tablewarekit01_cutlery_01.vsmart` | 刀叉匙餐具 | 名称推断 |
| `models/generic/tableware_kit_01/tablewarekit01_plates_01.vsmart` | 餐盘 | 名称推断 |
| `models/generic/terrace_set_01/napkin_kit_01.vsmart` | 餐巾 | 名称推断 |
| `models/generic/terrace_set_01/terrace_set_01_chairs.vsmart` | 露台座椅 | 名称推断 |
| `models/generic/terrace_set_01/terrace_set_01_tables.vsmart` | 露台桌 | 名称推断 |
| `models/generic/terrace_set_01/terrace_set_parasol_01.vsmart` | 露台遮阳伞 | 名称推断 |
| `models/generic/ticket_kiosk_01/ticket_kiosk_01.vsmart` | 售票亭 | 名称推断 |
| `models/generic/toolkit_01/tk01_drill_electric_01.vsmart` | 电钻道具 | 名称推断 |
| `models/generic/toolkit_01/tk01_hammerkit_01.vsmart` | 锤子工具陈设 | 名称推断 |
| `models/generic/toolkit_01/tk01_nails_scatter_01.vsmart` | 散落钉子，作局部地面细节 | 名称推断 |
| `models/generic/toolkit_01/tk01_tapemeasure_01.vsmart` | 卷尺 | 名称推断 |
| `models/generic/toolkit_01/tk01_toolbox_01.vsmart` | 工具箱 | 名称推断 |
| `models/generic/trashbag_kit_01/trashbag_kit_01.vsmart` | 垃圾袋组合 | 名称推断 |
| `models/generic/trashbin_01/trashbin_01.vsmart` | 垃圾箱 | 名称推断 |
| `models/generic/trimkit_01/trimkit_01_balcony_generic.vsmart` | 通用阳台组件 | 名称推断 |
| `models/generic/trimkit_01/trimkit_01_generic.vsmart` | 通用建筑饰线 | 名称推断 |
| `models/generic/trimkit_01/trimkit_01_railing_generic.vsmart` | 通用直栏杆，已适配同高端点和改长 | `compiled`，[A9 联合验收](../P9/P9-A9通用SmartProp实现记录.md) |
| `models/generic/trimkit_01/trimkit_01_straight_component.vsmart` | 直线饰边组件 | 名称推断 |
| `models/generic/vending_machine_01/vending_machine_01.vsmart` | 自动售货机 | 名称推断 |
| `models/generic/walkway_01/walkway_01.vsmart` | 步道或栈道组件 | 名称推断 |
| `models/generic/wall_clock_01/wall_clock_01.vsmart` | 挂钟 | 名称推断 |
| `models/generic/wall_plaque_kit_01/wall_plaque_kit_01.vsmart` | 墙面铭牌 | 名称推断 |
| `models/generic/winebottle_kit_01/winebottle_kit_01.vsmart` | 酒瓶组合 | 名称推断 |

</details>

<details>
<summary>models/props/（41）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/props/de_train/hr_train_s2/train_crane/train_crane_01.vsmart` | 铁路场站起重机 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_crane/train_crane_03.vsmart` | 铁路场站起重机 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_doors/train_door_old_fancy_01.vsmart` | 老式装饰门 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_dumpster_01/train_dumpster_01.vsmart` | 大型垃圾斗 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_lockers_01/train_lockers_01.vsmart` | 铁路场站储物柜 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_locomotive_01.vsmart` | 火车机车 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_locomotive_01_door_01.vsmart` | 机车车门 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_locomotive_01_window_01.vsmart` | 机车车窗 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_locomotive_shunter_01.vsmart` | 调车机车 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_railcar_base_01.vsmart` | 铁路车辆底盘 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_railcar_base_02.vsmart` | 铁路车辆底盘 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_railcar_cargo_01.vsmart` | 铁路货车货载组件 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_railcar_cargo_02.vsmart` | 铁路货车货载组件 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_railcar_cargo_03.vsmart` | 铁路货车货载组件 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_railcars/train_railcar_cargo_04.vsmart` | 铁路货车货载组件 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_silo_bg/train_silo_bg_01.vsmart` | 远景筒仓 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_silo_bg/train_silo_bg_02.vsmart` | 远景筒仓 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_station_01/train_station_platform_01.vsmart` | 火车站站台 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_station_01/train_station_platform_roof_01.vsmart` | 站台雨棚 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_steel/train_ladder_steel_01.vsmart` | 铁路钢梯外观，侧巷梯身候选；攀爬功能待另验 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_128x110x16.vsmart` | 老厂房窗户；名称规格 128x110x16 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_128x55x16.vsmart` | 老厂房窗户；名称规格 128x55x16 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_128x55x8.vsmart` | 老厂房窗户；名称规格 128x55x8 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_48x64x16.vsmart` | 老厂房窗户；名称规格 48x64x16 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_48x64x8.vsmart` | 老厂房窗户；名称规格 48x64x8 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_64x116.vsmart` | 老厂房窗户；名称规格 64x116 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_64x116_trio.vsmart` | 老厂房窗户；名称规格 64x116，三联款 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_72x108x16.vsmart` | 老厂房窗户；名称规格 72x108x16 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_88x110x16.vsmart` | 老厂房窗户；名称规格 88x110x16 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_88x38x16.vsmart` | 老厂房窗户；名称规格 88x38x16 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_88x72x16.vsmart` | 老厂房窗户；名称规格 88x72x16 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_factory_90x128x16.vsmart` | 老厂房窗户；名称规格 90x128x16 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_industrial_107x160_01.vsmart` | 老式工业窗户；名称规格 107x160 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_industrial_154x256_01.vsmart` | 老式工业窗户；名称规格 154x256 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_industrial_192x96_01.vsmart` | 老式工业窗户；名称规格 192x96 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_industrial_60x256_01.vsmart` | 老式工业窗户；名称规格 60x256 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_industrial_60x256_02.vsmart` | 老式工业窗户；名称规格 60x256 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_industrial_85x176_01.vsmart` | 老式工业窗户；名称规格 85x176 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_industrial_85x266_01.vsmart` | 老式工业窗户；名称规格 85x266 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_industrial_85x58_01.vsmart` | 老式工业窗户；名称规格 85x58 | 名称推断 |
| `models/props/de_train/hr_train_s2/train_windows/train_window_old_industrial_96x96_01.vsmart` | 老式工业窗户；名称规格 96x96 | 名称推断 |

</details>

<details>
<summary>models/vehicles/（13）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `models/vehicles/bicycle_01/bicycle_01.vsmart` | 自行车 | 名称推断 |
| `models/vehicles/btr_01/btr_01.vsmart` | 装甲输送车陈设 | 名称推断 |
| `models/vehicles/bus_01/bus_01.vsmart` | 公交车 | 名称推断 |
| `models/vehicles/cargovan_01/cargovan_01.vsmart` | 厢式货车 | 名称推断 |
| `models/vehicles/compactcar_01/compactcar_01.vsmart` | 紧凑型轿车 | 名称推断 |
| `models/vehicles/compactcar_02/compactcar_02.vsmart` | 紧凑型轿车 | 名称推断 |
| `models/vehicles/forklift_01/forklift_01.vsmart` | 叉车 | 名称推断 |
| `models/vehicles/large_truck_01/large_truck_01.vsmart` | 大型卡车 | 名称推断 |
| `models/vehicles/tank_monument_01/tank_monument_01.vsmart` | 坦克纪念陈设 | 名称推断 |
| `models/vehicles/trike/trike_01.vsmart` | 三轮车 | 名称推断 |
| `models/vehicles/truck_large_01/truck_large_01.vsmart` | 大型货车 | 名称推断 |
| `models/vehicles/van_assault_01/van_assault_01.vsmart` | 突击用厢式车辆陈设 | 名称推断 |
| `models/vehicles/van_transport_01/van_transport_01.vsmart` | 运输面包车 | 名称推断 |

</details>

<details>
<summary>smartprops/bicycle/（2）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/bicycle/bicycle_rack.vsmart` | 自行车停放架 | 名称推断 |
| `smartprops/bicycle/bicycle_single.vsmart` | 单辆自行车 | 名称推断 |

</details>

<details>
<summary>smartprops/debris/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/debris/debris_ceiling_tiles_01.vsmart` | 散落的吊顶板碎片 | 名称推断 |

</details>

<details>
<summary>smartprops/decoration/（8）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/decoration/bullets/bullet_scatter_1.vsmart` | 弹药相关散落物，具体外形待看 | 名称推断 |
| `smartprops/decoration/clothes_line/italy_hanging_clothes_1.vsmart` | 悬挂晾晒的衣物 | 名称推断 |
| `smartprops/decoration/clothes_line/italy_hanging_clothes_line_1.vsmart` | 晾衣绳组件 | 名称推断 |
| `smartprops/decoration/luggage.vsmart` | 旅行箱包陈设 | 名称推断 |
| `smartprops/decoration/luggage/luggage_01.vsmart` | 旅行箱包陈设 | 名称推断 |
| `smartprops/decoration/luggage/luggage_02.vsmart` | 旅行箱包陈设 | 名称推断 |
| `smartprops/decoration/luggage/luggage_stickers.vsmart` | 行李箱贴纸 | 名称推断 |
| `smartprops/decoration/money/money_scatter_1.vsmart` | 散落钞票陈设 | 名称推断 |

</details>

<details>
<summary>smartprops/floodlight/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/floodlight/floodlight.vsmart` | 泛光灯具 | 名称推断 |

</details>

<details>
<summary>smartprops/foliage/（6）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/foliage/grass/forest_clumps_1.vsmart` | 林地植被簇 | 名称推断 |
| `smartprops/foliage/grass/grass_clumps_1.vsmart` | 成簇草丛 | 名称推断 |
| `smartprops/foliage/grass/grass_clumps_2.vsmart` | 成簇草丛 | 名称推断 |
| `smartprops/foliage/grass/grass_clumps_3.vsmart` | 成簇草丛 | 名称推断 |
| `smartprops/foliage/grass/grass_clumps_4.vsmart` | 成簇草丛 | 名称推断 |
| `smartprops/foliage/grass/ivy_clumps_wall.vsmart` | 爬墙常春藤 | 名称推断 |

</details>

<details>
<summary>smartprops/furniture/（4）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/furniture/fireplace/fireplace_tool_holder.vsmart` | 壁炉工具架 | 名称推断 |
| `smartprops/furniture/patio/patio_table_set_01.vsmart` | 露台桌椅组合 | 名称推断 |
| `smartprops/furniture/patio/patio_table_set_02.vsmart` | 露台桌椅组合 | 名称推断 |
| `smartprops/furniture/patio/patio_table_set_03.vsmart` | 露台桌椅组合 | 名称推断 |

</details>

<details>
<summary>smartprops/hvac/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/hvac/train_hvac_kit_01.vsmart` | 铁路场景暖通设备 | 名称推断 |

</details>

<details>
<summary>smartprops/lightswitches/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/lightswitches/lightswitches_smart_01.vsmart` | 电灯开关面板 | 名称推断 |

</details>

<details>
<summary>smartprops/pipes/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/pipes/nuke_pipe_kit_01.vsmart` | 工业管道套件 | 名称推断 |

</details>

<details>
<summary>smartprops/porta_potty/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/porta_potty/porta_potty.vsmart` | 移动厕所 | 名称推断 |

</details>

<details>
<summary>smartprops/test/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/test/bike_set.vsmart` | 测试用自行车组合，正式场景适用性待看 | 名称推断 |

</details>

<details>
<summary>smartprops/trash/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/trash/smart_trash_01.vsmart` | 垃圾陈设组合 | 名称推断 |

</details>

<details>
<summary>smartprops/windows/（1）</summary>

| 逻辑路径 | 中文用途 | 依据 |
| --- | --- | --- |
| `smartprops/windows/window_rollup.vsmart` | 卷帘式窗组件，适合考察店面开口 | 名称推断 |

</details>
