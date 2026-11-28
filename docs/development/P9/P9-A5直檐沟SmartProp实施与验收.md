# P9-A5 直檐沟 SmartProp 实施与验收

## 接口

用 `asset_search` 的 `kind: "smartprop"` 搜索项目登记的本机资源。首版支持 `models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart`。预览和应用都核对该资产在登记资源中的唯一来源及编译资源哈希。

在 `map_plan_edit` 的 `compose.steps` 放入以下操作，并传入当前地图的 `snapshotId`。

```json
{
  "operation": {
    "type": "place_linear_smartprop",
    "coordinateSpace": "local",
    "asset": "models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart",
    "start": [32, -280, 452],
    "end": [352, -280, 452]
  }
}
```

檐沟直属 world，两个端点为地图坐标，需同高。端点间方向决定局部 +Y 的朝向，局部 +Z 保持竖直。长度范围是 64–640 Hammer 单位。示例起点在车库屋檐南侧，沿世界 +X 放置 320 单位。

对已生成的地图，调用 `map_inspect_smartprop`，输入项目、地图、该版 `snapshotId` 和 `objectId`，确认起止点和定位器身份。用 `resize_linear_smartprop` 传同一 `objectId` 及新 `length`，生成保持起点、朝向及定位器身份的候选。首版支持无外接形状、未缩放且解锁的同版直檐沟。共享定位器和资源版本变化会导致计划被拒绝。

## 本机样本依据

- `content/csgo/maps/editor/zoo/smartprop_zoo.vmap` 的 SHA-256 为 `938A2D67507D0FB08E8D5EB072C689A3F23F842CBF8A57C9CBF9B1A03CD118A4`。各长度的檐沟以 `CMapSmartProp` 保存，`children` 为空，`nodeData.configuration` 中存在路径 `[409]` 的定位器，样例文件的可读转换在 `.local/p9/a5-zoo-d4dfa46b/smartprop_zoo.kv2`。
- 从基础游戏资源包复读的檐沟 `.vsmart_c` SHA-256 为 `38C758DE34AC0DA614F914AE109FC72CA85B92CAB49C480FE536DEF70C0C3AC7`。路径 `409` 使用 `CSmartPropOperation_CreateSizer`，默认 `m_flInitialMaxY=128`，将尺寸输出到 `width`。子项 `371` 的 `FitOnLine` 用该变量作为局部 +Y 终点。首版保存 `m_vDeltaMin=[0,0,0]`、`m_vDeltaMax=[0,length-128,0]`，由原资产生成头尾件和可缩放中段。资源解码仅用于本机取证。[ValveResourceFormat](https://github.com/ValveResourceFormat/ValveResourceFormat)
- 同批复查 `models/generic/ladder_01/ladder_01.vsmart`，该资产选择开合模型并暴露材质、颜色等参数。直梯长度和攀爬玩法另选有对应能力的样本。

## 验收

1. 同一起点先放 320 单位，再改为 576 单位。复读两版的 UUID、变换和定位器，检查二次候选仅修改终点偏移。
2. 编译同哈希的候选，核对生成的多段模型和覆盖区间。短版和长版的起端一致，末端变化与输入一致。
3. 在 Hammer 中打开地图，选檐沟并移动末端，另存后核对新长度。查看檐沟贴边、头尾件、接缝和截面。从游戏视角查看外观。

## 2026-11-19 车库实测

基准为 A4 隆起版 `.local/p9/garage-a4-1EBtGT/mcp_garage_a4_hill.vmap`。两份检查图和 `report.json` 位于 `.local/p9/garage-a5-0SV7ZC/`。短版放置后，通过同一实例 UUID `d3a3746f-bfb0-9597-7991-4e1e2599a0db` 调长到 576 单位。MCP 复读核对两版的起点、朝向与定位器身份，语义差异只有定位器的 `m_vDeltaMax`。过短、端点不同高、过期快照、长度相同和候选直接替换均被拒绝。标准构建与 `npm.cmd run test:p9` 通过。[定向复测脚本](../../../scripts/experiments/garage/p9-garage-a5.mjs)

| 候选 | 定位器长度 | 包内檐沟模型 X 范围 | 檐沟三角面 |
| --- | ---: | --- | ---: |
| `mcp_garage_a5_short` | 320 | 30.701–353.299 | 1,420 |
| `mcp_garage_a5` | 576 | 30.701–609.299 | 2,180 |
| `mcp_garage_a5_odd` | 507 | 30.701–540.299 | 2,272 |

三次 Valve 隔离编译均为 20 项编译、0 项失败。VPK 的世界节点引用生成的檐沟聚合模型；从模型 `MDAT` 复读得到上表。两端头件各比定位器多伸出约 1.30 单位，三版截面的 Y/Z 范围在 0.001 单位内一致。507 单位样例的末端覆盖与请求一致。编译日志同时记录了 `scripts/detail_prop_types.vdata_c` 缺失和光照分辨率体积提示。日志、VPK 和非整段探针报告留在同一工作区候选目录。

| 地图 | Steam addon 目标路径 | VMAP SHA-256 |
| --- | --- | --- |
| 短版 | `content/csgo_addons/mcp_lab/maps/mcp_created/mcp_garage_a5_short/mcp_garage_a5_short.vmap` | `60608292602C86875BF159D789AE569C9C6380C448978102DE1DB73A04F4DC7A` |
| 长版 | `content/csgo_addons/mcp_lab/maps/mcp_created/mcp_garage_a5/mcp_garage_a5.vmap` | `F352A3A4C70F4CB985C9BFE7BBE5B9F55C302D3125D6214A2191173C9ABA11B9` |

复制后已核对 Steam 内容路径中的两张图与源候选哈希一致。Hammer 拖动手柄、另存和游戏视角下的接缝仍待验。
