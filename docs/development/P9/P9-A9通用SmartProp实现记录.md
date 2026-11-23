# P9-A9 通用 SmartProp 直段迁移

檐沟、通用栏杆和防撞柱套件共用直段拟合与 VMAP 实例写入。防撞柱套件只添加了档案数据，已通过 MCP 放置、改长和候选复读。三种资产在同一候选内通过 Valve 编译，并经用户在 Hammer 查看确认。防撞柱套件在图中呈现为铁链围栏。

## 接口与资产档案

- `map_edit_catalog({ operationType: "place_smartprop" })` 列出档案及支持等级。`smartprop_describe({ projectId, asset })` 校验本机编译资源哈希并返回登记的控件。
- 在 `compose.steps[].operation` 中使用 `place_smartprop`，传 `asset`、`coordinateSpace: "local"` 与 `fit: { kind: "line", start, end }`。用 `edit_smartprop` 传 `objectId` 和 `length` 固定起点调长，也可以传 `objectId` 和 `start/end` 重新拟合。
- 檐沟和栏杆继续支持 `place_linear_smartprop`、`resize_linear_smartprop`。原操作字段、预览、定位器身份和候选限制沿用。`map_inspect_smartprop` 增加 `instance`，含变换、原始配置、参数、形状引用和支持等级。可识别的直段仍返回 `prop`、`locatorId` 和 `locatorReferenceId`。原始浮点按项目的 IEEE 754 十六进制表示。
- TS 和 C# 构建读取并分发同一份 [SmartPropProfiles.json](../../../src/MapAdapter/SmartPropProfiles.json)。浮点拟合沿用适配器的单精度计算。档案登记资产标识、哈希、局部轴、坡度、长度范围、求值类及手柄映射。
- 这轮的写入范围是登记的 `line`。点放置、参数覆盖、自动提取、矩形、路径和套件路由仍按 [实施指导](../../../SMARTPROP_GUIDE.md) 分别取证。三种资产的编辑均返回独立候选。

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
