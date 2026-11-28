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
- `npm.cmd run build`、`npm.cmd run test:p9` 已通过。通用 `npm.cmd test` 的既有工具清单断言与已注册工具不符。A3 复测脚本接收 A2 侧材质报告、A0 清单和 A1 报告，使用独立地图副本。[复测脚本](../../../scripts/experiments/garage/p9-garage-a3.mjs)
- Hammer 打开、另存、编译和游戏内材质检查待验。检查时看楼梯内侧、入口接缝和斜面格线的比例及方向。

## 2026-11-19 车库灰泥墙候选

从上一节的 A3 候选生成独立地图。四周墙体由北墙、南墙、后墙、前墙两段及门楣组成，共 6 个网格、36 个面。全部改用基础游戏资源包中的 `materials/de_dust/hr_dust/hr_dust_plaster_01.vmat`。同向共面的面使用共享世界投影，灰泥每 512 Hammer 单位重复一次。这个尺度用于预览车库墙面。

Valve 自带 `resourceinfo.exe` 从该 VMAT 的 `DATA` 块读到 `RepresentativeTextureWidth` 和 `RepresentativeTextureHeight` 均为 2048。A3 通过 `selectedMaterials` 核验安装包中的材质；经验证的 VMAT SHA-256 为 `43828DC363DBA82821FA9EDC7CEB7E7DF6ED1AF9AC1293A00DB89C27D601FC22`。该哈希绑定此样本的尺寸。游戏更新导致材质变化时需重新验证尺寸。通用材质尺寸读取仍待实现。

| 检查项 | 结果 |
| --- | --- |
| MCP 候选 | 计划 `28b642c1-bd5d-4f2c-b456-48ae8a8526ab`，17 组投影。序列化后复读了全部 36 个面的材质和 UV，核对墙面投影尺度为 0.25 Hammer 单位/texel。 |
| VMAP 语义差异 | 42 处字段差异均为墙体材质表或已知表面数据流。顶点、拓扑及其他对象保持原样。 |
| 本机候选 | 源为 `.local/p9/garage-a3-xMkxz3/mcp_garage_a3.vmap`，工作区产物为 `.local/p9/garage-plaster-Bpp1xQ/mcp_garage_plaster.vmap`。候选 SHA-256 为 `507285061972D1BDFFF72E4B4EC5BC485C672049D1969816951740FC8DD9B31A`。 |
| Hammer 检查图 | `C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\content\csgo_addons\mcp_lab\maps\mcp_created\mcp_garage_plaster\mcp_garage_plaster.vmap`。Hammer 另存、编译与游戏外观待验证。 |

`npm.cmd run build`、`npm.cmd run test:p9` 及原 A3 候选回归均通过。灰泥复测从本机 VPK 校验资源并通过标准 MCP 生成候选。[灰泥候选复测脚本](../../../scripts/experiments/garage/p9-garage-plaster.mjs)
