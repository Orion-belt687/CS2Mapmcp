# P9-A9 通用 SmartProp 直段迁移

檐沟、通用栏杆和防撞柱套件共用直段拟合与 VMAP 实例写入。防撞柱套件只添加了档案数据，已通过 MCP 放置、改长和候选复读。三种资产在同一候选内通过 Valve 编译，并经用户在 Hammer 查看确认。防撞柱套件在图中呈现为铁链围栏。

## 接口与资产档案

- `map_edit_catalog({ operationType: "place_smartprop" })` 列出档案及支持等级。`smartprop_describe({ projectId, asset })` 校验本机编译资源哈希并返回登记的控件。
- 在 `compose.steps[].operation` 中使用 `place_smartprop`，传 `asset`、`coordinateSpace: "local"` 与 `fit: { kind: "line", start, end }`。用 `edit_smartprop` 传 `objectId` 和 `length` 固定起点调长，也可以传 `objectId` 和 `start/end` 重新拟合。
- 檐沟和栏杆继续支持 `place_linear_smartprop`、`resize_linear_smartprop`。原操作字段、预览、定位器身份和候选限制沿用。`map_inspect_smartprop` 增加 `instance`，含变换、原始配置、参数、形状引用和支持等级。可识别的直段仍返回 `prop`、`locatorId` 和 `locatorReferenceId`。原始浮点按项目的 IEEE 754 十六进制表示。
- TS 和 C# 构建读取并分发同一份 [SmartPropProfiles.json](../../../src/MapAdapter/SmartPropProfiles.json)。浮点拟合沿用适配器的单精度计算。档案登记资产标识、哈希、局部轴、坡度、长度范围、求值类及手柄映射。
- 直段迁移轮登记了三种 `line` 资产，编辑均返回独立候选。矩形、原生路径、已登记点件和套件转角见下文。通用参数覆盖和自动提取仍按 [实施指导](../../../SMARTPROP_GUIDE.md) 取证。

| 资产 | 定位器和默认长度 | 编辑范围 | 档案等级 |
| --- | --- | --- | --- |
| 直檐沟 | `[409]`，空名称，128 | 64–640 单位。落差不超过水平长度的 12.5%。 | `compiled`，沿用既有资产档案 |
| 通用栏杆 | `[586]`，`sizer_width`，32 | 64–320 单位，同高。含额外嵌套控件时拒绝改长。 | `compiled`，沿用既有资产档案 |
| 防撞柱套件（铁链围栏） | `[466]`，空名称，128 | 默认样式，同高。档案先开放 256–420 单位，实际样例为 256 和 384。 | `fit_verified`，Hammer 外观已确认，另存待验 |

## 实测记录

1. **旧调用兼容。** 使用含已有檐沟坡度改动的工作区作为迁移前基线。A5 檐沟脚本和 `p9-extension-smoke.mjs` 栏杆回归均通过。分别比较放置和改长后的 `CMapSmartProp` 子树，四组均逐字段一致。每组覆盖 9 个元素，比较时按引用关系配对元素，忽略生成的元素 UUID、`nodeID`、`referenceID` 和 `m_nReferenceID`。原 A5 脚本的 4 单位落差已在既有规则内，反例改用 41 单位落差，超过 320 单位水平距离的 40 单位上限。
2. **防撞柱档案证据。** 本机 zoo 实例 `cd7718e8-0d84-4e42-b98c-d490aeddf3bb` 含路径 `[466]`，Y 轴最大端差值为 292。VPK 中的资源用现有 VRF 探针复读，`m_nElementID=466` 的 `CreateSizer` 将默认最大 Y=128 输出到 `width`，`FitOnLine` 读取此变量作为 Y 终点。三种资产的路径值都与资源元素 ID 对上。
3. **只加数据对照。** 两资产版本的目录只列檐沟和栏杆，防撞柱计划返回 `SMARTPROP_PROFILE_NOT_FOUND`。登记防撞柱前后比较 `src/` 下的 C#、TS、工程和 JSON 文件哈希，只有 `SmartPropProfiles.json` 变化。重新构建后，同一套 MCP 入口找到档案、放置 256 单位的实例，再改到 384 单位。起点、对象 UUID、定位器 UUID 与引用 ID 一致，防撞柱子树只有 `m_vDeltaMax` 改变。哈希不符、越界长度及候选直接写回的反例已通过。
4. **任意实例复读。** 本机 zoo 的未登记防鸟刺实例 `25bcb17e-5beb-4de3-80c4-0126d7741d51` 能读出资产、变换及一条形状引用，支持等级为空。
5. **Valve 编译。** 放置回归生成的联合图以相同 SHA-256 送入隔离编译，`24 compiled, 0 failed, 0 skipped`。日志列出檐沟、防撞柱和栏杆使用的聚合模型或材质，以及光照分辨率体积、缺少 `scripts/detail_prop_types.vdata_c` 的提示。Steam SDK 下的唯一暂存目录已清理。Hammer 另存和游戏内外观、碰撞仍待验。
6. **Hammer 外观验收（2026-11-23）。** 用户打开联合候选，确认了檐沟、水平护栏和新增铁链围栏。截图可见梁顶檐沟、矮平台护栏，以及前景四根立柱之间的三段铁链。手柄拖动与另存复读仍待验，铁链围栏档案保留 `fit_verified`。

旧回归对照目录位于 `.local/p9/`。檐沟为 `garage-a5-9cd6Ah` 和 `garage-a5-k360SX`，栏杆为 `extension-2Qvlj2` 和 `extension-cw5CUO`。报告和工具日志中的计划 UUID 对应 `.local/p2/edits/<planId>/semantic-diff.json`。

## Hammer 验收位置与复核

联合图使用 `.local/p9/garage-3HvKI4/seed.vmap` 作为底图，在 `.local/p9/smartprop-profiles-P0eV0g/` 内生成 `p9_a9_smartprop.vmap`。构建时从该候选复制到同目录的 `compile-input/maps/p9_a9_smartprop.vmap`，成品在 `compile-output/maps/p9_a9_smartprop.vpk`。该目录中的 `report.json` 有对象 UUID、手柄和快照，`tool-trace.jsonl` 有具体请求，`valve-compile.log` 有构建结果。

在 Hammer 里打开 `p9_a9_smartprop.vmap`。俯视图里的三排都从 X=-224 沿 +X 延伸，按 Y 坐标找对应资产。

| 位置 | 核对内容 |
| --- | --- |
| Y=128，试验梁边的檐沟 | 从 `[-224,128,96]` 到 `[96,128,88]`。看下降方向、两端封头和中段接缝。 |
| Y=0，矮平台边的栏杆 | 从 `[-224,0,32]` 到 `[-96,0,32]`。看底座、两端接续和水平长度。 |
| Y=-128，地面防撞柱 | 从 `[-224,-128,0]` 到 `[160,-128,0]`，手柄长 384。看默认柱段是否生成，拖动末端时看起端是否固定、柱段是否重新排布。 |

逐个选中三件 SmartProp，试拖末端并撤销，再把同一张图另存为 `p9_a9_smartprop_hammer.vmap`。验收时可一并提供另存路径，以及哪一排的显示或控件与预期不同。若同时进游戏，可核对三排外观和栏杆、防撞柱的碰撞。

联合候选 SHA-256 为 `B099A959043EFD5F55F96EDADF661C764390CEDC19DE3DE09D135933A7CD9035`，VPK 为 `8645FEDD4BA54F49E2BD8535A626448D3A7F0A61E310BDF020E26C41854021C4`。

## 复跑

`npm.cmd run build` 后运行 [p9-smartprop-profiles-smoke.mjs](../../../tests/p9-smartprop-profiles-smoke.mjs)，依次传入本机 `seed.vmap`、`pak01_dir.vpk` 和 `smartprop_zoo.vmap`。脚本输出新一轮候选目录及快照。

## Streetscape 屋瓦矩形放置

`place_smartprop` 的 `fit.kind: "rect"` 接受 `surface: { meshId, topologyHash, faceId }`、面上 `center`、`width`、`height`，可选 `widthDirection`。坐标空间使用 `local`，支承网格为 world 直属，中心按 world 坐标填写。适配器复用贴面工具的面和拓扑校验，四角都须在凸支承面内。水平面宽边默认沿 +X，进深方向由面法线和宽边确定。支承面用于放置时计算姿态，屋瓦保存为独立实例。

首个档案是 Valve 的 `roof_shingles_generic_01.vsmart`。本机资源和 zoo 实例 `235c25c5-ffca-4d66-a8e4-b84b6a50c8be` 均记录路径 `[60,59]` 上的 `Length` 和 `Height`。两者默认 128，以 `m_vDeltaMin` 的 X、Y 分量分别记录宽度和进深。屋瓦内部转向后，资产局部宽边为 +Y，进深为 −X。档案仅开放水平朝上屋面，沿法线提起 0.5 单位。原生檐口和收边由 Valve 资产求值。用户已确认 Hammer 拖动方向，档案等级为 `fit_verified`。

主候选和尺寸对照使用同一基线、屋顶面和中心。256 × 128 与 192 × 160 分别复读到 `Length/Height` 偏移 `[-128,0]` 和 `[-64,-32]`。过期拓扑、中心离面、矩形角点越界和尺寸越界均被拒绝。语义差异中，既有元素只更新 `world.children` 以加入新实例。可用 [矩形定向回归](../../../tests/p9-smartprop-rect-smoke.mjs) 重放，参数依次为 Streetscape 基线 VMAP 与本机 `pak01_dir.vpk`。联检主候选为 `.local/p9/streetscape-rect-TPMQQK/review/maps/mcp_streetscape_stock.vmap`，书店屋顶样片中心为 `[2084,172,256]`。

## 原位改尺寸、原生路径与套件转角

| 操作 | 入口和已验证范围 |
| --- | --- |
| 矩形原位改尺寸 | `edit_smartprop { objectId, size: { width, height }, surface }`。重新核对同一中心、朝向和面上四角，保留对象与定位器 ID。Hammer 省略的零位移按零读取，保留附加默认参数及不影响贴面的配置。有非零内部倾角、偏移手柄或外部共享的实例会拒绝修改。 |
| 原生路径 | `place_smartprop` 接受 `fit: { kind: "path", path: { kind, points } }`。`kind` 支持 `polyline` 与 `cubic_bezier`，沿用既有控制点和采样预算。写入 world 直属 `CMapPath` 及子节点 `CMapPathNode`。`edit_smartprop { objectId, path }` 用于独占路径的同节点数原位编辑。 |
| 套件转角 | 使用 `fit: { kind: "kit_route", kit: "inferno_railing_01", points }`。TS 用 [套件档案](../../../src/mcp-server/SmartPropKits.json) 展开成直段 `line` 和转角 `point` 步骤并按普通组合计划重放。当前套件接平面直角，接受两种走向。扣除接头后的直段须满足资产范围，饰边无法对齐的相邻转角会拒绝。 |

防鸟刺样本 `25bcb17e-5beb-4de3-80c4-0126d7741d51` 的 `shapeReferences[0].value` 包含 `referenceName=Spikes_Path` 与数值型 `targetReferenceID`，对应原生路径的 `referenceID`。路径类型 `path_generic`，样本插值值为 1，闭合为 false；节点类为 `path_node_generic`，世界坐标保存在节点原点。防鸟刺档案标记 `usesTrace: true`，最终落点由 Valve 求值。删除正在引用的路径时，需一并选择其引用对象。

栏杆套件复用已有直段档案中的 Inferno 默认模型。转角图元 `railing_01_crn_a.vmdl_c` 顶点在局部 Y=0 处围绕 X=0，在 X=−8 处围绕 Y=8。由此登记两侧接口 `[0,0]`、`[-8,8]`，理论拐点为 `[0,8]`。本轮样例从 `[1840,336,264]` 经 `[2000,336,264]` 转向 `[2000,480,264]`，直段分别止于 `[1992,336,264]` 与起于 `[2000,344,264]`。转角点放置沿用已登记资产的默认样式。

本轮从已另存的屋瓦 VMAP 复读，保持原中心 `[2084,172,256]` 把 256 × 128 改为 288 × 160。附加参数和变体配置复读一致。单独在 224 × 192 支承面放置 192 × 160 瓦面，补足不同支承面对照。三节点防鸟刺路径改末端时保留路径和节点 ID，贝塞尔预览的采样偏差上限为 1。原生路径共享、超限节点、过期拓扑和非法转角分别有拒绝验证。重放见 [联合定向回归](../../../tests/p9-smartprop-route-smoke.mjs)，依次输入另存的屋瓦 VMAP、`pak01_dir.vpk` 和屋瓦 UUID。

## Streetscape 集中验收

当前候选为 `mcp_lab/mcp_streetscape_stock`，文件位于 `.local/p9/streetscape-smartprop-gallery-iUQE57/review/maps/mcp_streetscape_stock.vmap`。从 `LIBRERIA` 书店上方俯看，目录中的 6 种资产、5 种拟合方式集中在屋顶和临街屋檐。

| 样例 | 位置和检查项 |
| --- | --- |
| `line` 斜檐沟 | 临街屋檐 `[1776,34,253]` 向东，核对微坡和檐口衔接。 |
| `line` 平面护栏 | 屋顶西边 `[1788,104,256]` 至 `[1788,296,256]`，核对底座和两端。 |
| `line` 铁链围栏 | 屋顶后缘 `[2040,472,256]` 至 `[2376,472,256]`，核对柱脚和链条。 |
| `rect` 屋瓦 | 中心 `[2084,172,256]`，核对 288 × 160 的手柄、方向和收边。 |
| `path` 折线与曲线防鸟刺 | 屋顶东边 `[2260,280,256.125]` 起是三节点折线，西侧 `[1840,108,256.125]` 起是向东弯的曲线，核对折点、弧线和贴面。 |
| `point` 独立转角件 | 中后部 `[2080,352,256]`，核对默认样式。 |
| `kit_route` Inferno L 形栏杆 | 西北侧拐点 `[2000,336,264]`，核对两侧接缝和饰边朝向。 |

集中候选的 MCP 计划为 `2b03d898-0c69-475e-80dd-76afa0ec3122`，基线快照为 `48C5E335625F5EC6871FC5D43B7C87AA4B02F653E36A58F8C8DA1C59D9B00A08`，候选快照为 `4FA4F5B8ABE82CC3095F46978D11AEBE5A87F540BAA7E221899AC008625B577B`。结构复读确认 10 个实例，已有元素只有 `world.children` 更新。上一轮联合候选中的屋瓦、折线防鸟刺和 L 形栏杆通过 Valve 编译，该次编译 46 项成功、0 项失败。集中候选用于 Hammer 复核，日志和对象 UUID 见同一运行目录的 `report.json` 与 `tool-trace.jsonl`。

## 第二阶段验收

### 类列表和参数写法

选用无尺寸或旋转手柄的 `models/generic/interior_lamp_kit_03/interior_lamp_kit_03.vsmart`。Valve zoo 实例 `1726ac74-4560-48a6-ab4f-666c22faec61` 的 `Enable_Glass` 为 `parameterID=21`，资源显式声明暴露且默认 `true`。三份候选都写为 DMX 布尔 `false`，灯具实例为 `78a7795d-89a6-43c6-58e8-ae69022f43eb`，位于书店屋顶 `[2080,352,256]`。实验目录为 `.local/p9/smartprop-p20/`，各目录下都是 `maps/mcp_streetscape_stock.vmap`。

| 对照 | 写入 `m_ClassNames` 和 `m_ClassVersions` | 结构和 Valve 编译 |
| --- | --- | --- |
| `a-zoo` | zoo 的 8 类，版本逐项取自 zoo | 复读一致，50 项成功、0 失败 |
| `b-derived` | 原始资源 `_class` 去重后的 10 类，版本为 0 | 复读一致，50 项成功、0 失败 |
| `c-empty` | 两个空数组 | 复读一致，50 项成功、0 失败 |

三份编译日志都记录灯具材质和 998 个网格三角形。2026-11-23，用户确认灯具、水管、防鸟刺、围栏扶手和手柄正常渲染，亦确认拖动方向和碰撞。`a-zoo` 与 `b-derived` 的灯具各由用户移高 64 单位便于观察，均未显示外围玻璃罩。两份生成件仍保有原始哈希，玻璃外观来自用户实测。

`c-empty/maps/mcp_streetscape_stock.vmap` 的最新 Hammer 保存快照为 `3879ED048E971DEFC602A082A520D10823D4759E91EB9BAED405D2F5C256590E`。按资产匹配到新 UUID `4e3c0da0-c385-4b0e-adb3-c34f2bd4907d`，两个空数组改为与 zoo 一致的 8 个类名和 8 个版本 `0`。其中 `Enable_Glass` 读为 `true`。保存件同时复读到 288 × 160 的屋瓦、折线与曲线防鸟刺原生路径，以及 Inferno 转角件。复读要求包含档案全部类名，保留 Hammer 保存后的类数组和值。仍拒绝重复类名、缺少必要类或出现未支持的版本。[Hammer 保存件回归](../../../tests/p9-smartprop-hammer-smoke.mjs)

屋瓦、防鸟刺和转角件结合用户验收、结构复读与接口证据登记为 `fit_verified`。`compiled` 檐沟和护栏、`fit_verified` 铁链围栏沿用原证据。

保存件回归将防鸟刺末端从 `[2320,388,256.125]` 移到 `[2320,380,256.125]`。原实例、路径、节点 UUID、数值引用及求值类列表保持一致。计划为 `9dc53fd2-29f4-4ea5-8ee4-fe64fa495703`，回归报告位于 `.local/p9/smartprop-hammer-xEtLm0/report.json`。

资源草稿核对完成后，按 zoo 类列表登记灯具 `point`，等级为 `default_only`。`place_smartprop` 和 `edit_smartprop` 接受 `parameters: { Enable_Glass: false }` 与 `seed`。编辑保留既有参数 UUID，按需为首次覆盖增加 DMX 字段。`variant` 仅接受资产档案明确登记的选项。未登记资产从只读草稿起步，放置需有已核对的资产档案。

三个直段的 `elementPath` 对应元素 ID，分别为檐沟 `[409]`、栏杆 `[586]`、铁链围栏 `[466]`。屋瓦 `[60,59]` 则是从祖先元素到控件所属元素的 ID 链。证据来自编译资源的 `m_nElementID` 和已登记实例的控件路径。

### 资源草稿与三维接口

用 `dotnet build src/ResourceProbe/ResourceProbe.csproj -p:RestoreLockedMode=true` 构建可选探针，再用 `smartprop_extract { projectId, asset }` 从已登记资源来源读取 `.vsmart_c`。`smartprop_describe` 对未登记资源返回同一份只读草稿。`evidence.observedClasses` 保留资源内的全部 `_class`，`classNames` 将变量类和选择条件类移出，加入 `CSmartPropRoot` 后与六个登记档案逐项相同。草稿的几何轴、可用尺寸范围、支持等级和拟合方式留空。`models/` 与 `smartprops/` 都可搜索和读取。[草稿回归](../../../tests/p9-smartprop-extract-smoke.mjs)

| 未登记资产 | 提取结果 | 仍需人工确认 |
| --- | --- | --- |
| `ladder_01.vsmart` | 3 个暴露参数、2 个模型、无手柄 | 开合表现、安装原点、攀爬与退出空间 |
| `gutter_kit_pipes_generic_01.vsmart` | 16 个暴露参数、23 个手柄、11 个选件、21 个模型 | 各选件用途、局部转角方向、尺寸及吸附范围 |
| `italy_windowkit01_window_01.vsmart` | 3 个暴露参数、2 个选件、6 个模型、无手柄 | 正反面、嵌入深度和与窗洞的适配 |

`smartprop_infer_ports { projectId, model }` 读取嵌入 LOD0 网格的顶点和索引。它合并共面的闭合边界环，计算截面中心、外法线和上方向。两端截面证据不足时返回包围盒端面并标记 `needs_review`。当前读取单顶点缓冲、单索引缓冲的三角形网格。Inferno 转角两组各 3 个闭合环，中心投影约为 `[0.0000,0.0000]` 和 `[-8.0000,8.0000]`，重现手工接口。落水管弯头的两个 16 点截面中心约为 `[0,0,0]`、`[0,3.2929,7.2929]`，实际开口方向为 `−Z` 以及 YZ 平面内的 45° 对角方向。圆管的 `rollSymmetric` 来自相同截面，允许滚转自由。推算依据保存在 `.local/p9/smartprop-p20/ports.json`。

### 三维管件集中候选

`kit_route` 以两接口轴线的交点定位弯头，用刚体旋转对齐端口，默认角度容差 0.5°。直段按档案限制坡度和竖直方向。普通模型模块按记录长度拼装，`filler: "scale"` 可在轴向缩短余量件。Inferno 栏杆正反路线的三步操作与上一版的端点、原点、角度逐项相同。新增两个模型套件共用同一个 `expandKitRoute`。

| 验收样例 | 观看位置 |
| --- | --- |
| 落水管 `gutter_downpipe_01` | 东墙外从 `[2412,184,232]` 起。水平管经两个 45° 弯头变成竖管，检查四个接缝。 |
| 4 英寸管件 `pipe_kit_01_04_inch`，90° | 东墙外从 `[2424,320,232]` 起，竖直段在 `Y=368`。 |
| 同套 4 英寸管件，45° | 屋顶后部 `[2128,448,272]` 起，拐点 `[2200,448,272]`。 |
| 旧 `place_drainpipe_run` 对照 | 东墙后段约 `Y=460`，使用原生偏置管件。 |

候选 `.local/p9/streetscape-smartprop-3d-EiKVhJ/review/maps/mcp_streetscape_stock.vmap` 延续集中验收图，逻辑身份仍为 `mcp_lab/mcp_streetscape_stock`。MCP 计划 `3daf8c2d-7d4a-46e3-adf7-06e1ea2674c3`，快照 `74137D6704B5545F9CF08CF5AC987809BC9E1C5D1C7C43367E73AAEF96B7F829`。复读确认两套管件的 13 个 `prop_static` 模块、坐标及缩放，旧版本对照另有一组。已有元素的语义差异只有 `world.children`。重新规划自动校验每个模型的登记哈希。人工验收确认水管、扶手渲染与碰撞正确。[三维回归](../../../tests/p9-smartprop-kit-3d-smoke.mjs)

从 `review/maps/mcp_streetscape_stock.vmap` 经 Valve 隔离暂存编译到 `compile-output/maps/mcp_streetscape_stock.vpk`。日志记录 50 项成功、0 项失败，VPK SHA-256 为 `52B498D032BC0C4DF202122B14E895530A8C6680127917F273D4E95E75AC706A`。

登记用户选定的 4 英寸套件前后比较了 `src/` 中 126 个文件，只有 `src/mcp-server/SmartPropKits.json` 变化。其 SHA-256 由 `70522E67F28F69F670D64055315D8D1630D4182141E99B360CA9737715F86842` 变为 `8E248251EE093A28113186D2040C3D8E03A957E6B77A60176E5639E7BC498FA9`，原始清单见 `.local/p9/smartprop-p20/before-4inch.sha256` 和 `after-4inch.sha256`。
