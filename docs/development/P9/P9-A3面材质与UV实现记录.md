# P9-A3 面材质与 UV 实现记录

2026-11-18。A3 可以在已有网格上换指定面的材质，保留该面原来的 UV，也能在同向共面的多个面上使用同一世界投影。新操作复用 `map_plan_edit` 和 `map_apply_edit`。本轮生成独立车库候选，待 Hammer 另存、编译和外观验收。

## 接口与单位

先用 `map_inspect_mesh` 读取要编辑的网格。在 `map_plan_edit` 顶层提供同一地图的 `snapshotId`，把以下步骤加入 `compose.steps`。每个选集使用网格查询返回的 `meshId`、`topologyHash` 和面 ID。

```js
{
  operation: {
    type: 'edit_mesh_faces',
    selection: [{ meshId, topologyHash, faceIds: [3] }],
    material: 'materials/dev/dev_measuregeneric01.vmat',
    projection: {
      anchor: [8, -128, 320],
      uDirection: [0, 1, 0],
      tileSize: [64, 64],
      offset: [0.25, 0.5],
      rotationDegrees: 0,
    },
  },
}
```

- `material` 和 `projection` 至少提供一个。只换材质时保留面角 UV 和切线，按新材质的纹理尺寸重建投影参数。只指定投影时保留原材质。
- `anchor` 为世界坐标；`uDirection` 是面内正 U 方向的向量，工具会归一化。未旋转的 V 方向取 U 与面法线的叉积。正角使 U 朝 V 旋转，`tileSize` 是 U、V 每重复一次需要的 Hammer 单位，`offset` 以纹理重复次数计。
- 首版支持纹理尺寸已从本机样本核实的 `materials/dev/reflectivity_30.vmat`（512）及 `materials/dev/dev_measuregeneric01.vmat`（128）。每步最多 8 个网格、32 个面、256 个面角。支持 world 或静态世界组中的未缩放网格。实例影响、共享数据槽、非平面、过期拓扑、缺少已知纹理尺寸或无法准确表示的 UV 会导致请求失败。
- 对照本机 `mcp_lab.vmap` 的 Hammer 网格 `b52bba42-09df-4bda-a4db-693810f3a37a`，面 0 的 U 轴第四分量为 96 texels，单位长度为 0.5 Hammer 单位/texel，世界 X=592 对应面角 U=10。写入同时维护材质索引、纹理轴和尺度，以及重投影时的面角 UV 与切线。[实现](../../../src/MapAdapter/MeshSurfaceEdits.cs)

## 车库候选与实测

| 样本 | 修改与复读结果 |
| --- | --- |
| 楼梯面 25 | 朝车库内部的一侧改为橙色开发网格，对侧和踏面未改。该侧全部面角 UV 与原值相同。 |
| 左入口墙与门楣，各自面 3 | 入口内侧用同一橙色网格及世界投影，接缝世界坐标 `[8,-128,384]` 在两边均为 `[0.25,-0.5]`。 |
| 车道楔体面 2 | 保留橙色材质，旋转 90°，U/V 重复距离为 128/64；复读的每个面角符合坡面公式。 |

四个目标网格的拓扑哈希及顶点未变化，未选面与对应数据槽逐项一致。MCP 复测拒绝了过期拓扑、越界面 ID 和非共面选择，源图替换返回 `CANDIDATE_ONLY`。基线 VMAP 的 SHA-256 仍为 `D18C26FDEBF1811AC0E86744B44CC91D14CA2673773351FC5C9FD41424133971`。

- 工作区候选为 `.local/p9/garage-a3-kWyT95/mcp_garage_a3.vmap`。通过 MCP 标准入口复测生成的同哈希候选及计划记录位于 `.local/p9/garage-a3-xMkxz3/`。
- Hammer 检查图为 `C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\content\csgo_addons\mcp_lab\maps\mcp_created\mcp_garage_a3\mcp_garage_a3.vmap`。复制后两份候选的 SHA-256 均为 `1D1F355F85BCA6FDCBD9FF851F97D3118B98A23CED50B2E23E2E1B19668D7004`。
- `npm.cmd run build`、`npm.cmd run test:p9` 已通过。通用 `npm.cmd test` 的既有工具清单断言与已注册工具不符。A3 复测脚本接收 A2 侧材质报告、A0 清单和 A1 报告，使用独立地图副本。[复测脚本](../../../scripts/p9-garage-a3.mjs)
- Hammer 打开、另存、编译和游戏内材质检查待验。检查时看楼梯内侧、入口接缝和斜面格线的比例及方向。
