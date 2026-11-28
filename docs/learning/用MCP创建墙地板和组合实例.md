# 给墙开窗，并让洞口延续墙面材质

本练习需要一面 world 直属、未旋转的独立盒形墙。已有合适墙体时可从第 2 步开始。以下用厚度沿 X 的墙举例，所有坐标单位都是 Hammer 单位。

1. **先放带材质的墙。** 按下节的 `create_world_box` 示例建墙。要做灰泥外墙，可用 `asset_search` 查 `kind="material"`、`query="hr_dust_plaster_01"`，将选中的完整逻辑名同时填入 `operation.material` 和请求顶层的 `selectedMaterials` 数组。用 `map_apply_edit` 生成候选。开窗需要读取这面墙的面 ID；在可写的独立练习图中按[源图提交步骤](MCP源图提交与恢复.md)提交基础墙，再查新快照。也可以把候选登记为另一张测试图，后续都用那张图的 ID。
2. **选外墙面。** 用 `map_geometry_catalog` 传 `spatial: {"kind":"mesh"}` 定位墙网格，再用 `map_inspect_mesh` 传项目、地图、快照和 `meshId`。记下 `topologyHash` 与外墙面的 `faceId`。按下节尺寸，墙中心为 `[240,608,60]`，外侧之一在 `X=246`，面内范围为 `Y=560–656`、`Z=0–120`。
3. **在选面上开孔。** 调用 `map_plan_edit`，传当前项目、地图、快照和下列 `operation`。替换墙 UUID、拓扑哈希，并将示例面号 0 换成刚查到的 X=246 侧面号。两角都在该平面且距墙边至少 1 单位。省略内壁材质即可沿用所选墙面的材质和洞口边缘 UV。

```json
{"type":"compose","steps":[{"operation":{
  "type":"cut_rectangular_opening","objectId":"<墙网格 UUID>","topologyHash":"<拓扑哈希>",
  "faceId":0,"coordinateSpace":"world","min":[246,584,40],"max":[246,632,88]
}}]}
```

4. **检查贯通和收边。** 用上一步的编辑 `planId` 调 `map_apply_edit`，打开返回的候选，从两侧看四个内壁与外墙的纹理衔接。开洞目前只开放候选。若工程有匹配的地图构建任务，可叠加该候选编译，分别检查窗中心和窗旁实墙的碰撞。车库样例有对应的[编译与采样记录](../development/P9/P9-A7b网格挤出分割桥接与开洞.md)。

一面固定的墙可以直接放在地图的 world 下。需要在多个位置摆放同一套台阶、平台或掩体时，可以先把几个长方体组成一组，再放置引用这个组的实例。三个操作都通过 `map_plan_edit` 规划，通过 `map_apply_edit` 生成候选 VMAP。

## 坐标怎么选

先用 `map_edit_catalog` 查目标操作的 `coordinateSpace`。查询与编辑要使用同一份地图或候选的快照。

| 编辑入参 | 从哪里取坐标 | 例子 |
| --- | --- | --- |
| `local` | 普通实体查询的 `origin` 和空间查询的 `local` 是 VMAP 存储的源值。新建 world 直属对象时填它在地图中的位置。 | `create_world_box` 的 `origin` 是墙中心，`create_mesh_group.parts` 的坐标以组的枢轴为基准。 |
| `world` | 用 `map_geometry_catalog` 或实体查询的 `spatial` 参数取实际摆放。读取对应 `instancePath` 的 `world.origin` 和世界边界。需要换算顶点时，用该摆放的 `world.matrix`。 | `transform_objects` 的旋转中心和位移、`cut_rectangular_opening` 的两角使用世界坐标。 |
| `mesh_local` | 用 `map_inspect_mesh` 的 `vertices` 和对应的面 ID。 | `paint_mesh_blend` 的刷点 `brush.start` / `end` 使用所选网格的局部坐标。 |

空间查询用世界坐标筛选范围。同一个源对象可有多个实例摆放，按 `instancePath` 区分。世界位置无法判定时先看 `issue`。[空间查询的字段与矩阵](../development/P6/P6-A空间查询实现记录.md)

## 材质怎么选

| 目的 | 规划前查什么 |
| --- | --- |
| 给长方体、组或楼梯主体选材 | 用同一地图或候选的 `map_geometry_catalog` 查 `materials`。要用目录之外的已登记资源，从 `asset_search` 找完整逻辑名，再加到计划顶层 `selectedMaterials`。 |
| 给楔体、独立面、圆柱、拱形或楼梯侧面选材 | 用 `map_edit_catalog` 查该操作的材质字段，其中列出已知纹理尺寸的开发材质。 |
| 选面换材质、修改 UV 或涂刷混合层 | `map_edit_catalog` 列出受支持的材质。实景材质须加入计划顶层 `selectedMaterials`，编译资源要匹配登记哈希。涂刷只使用 `paint_mesh_blend` 的两种已登记混合材质。 |

## 放一面墙

用 `{"projectId":"mcp_lab","mapId":"mcp_lab"}` 调用 `map_geometry_catalog`，取得当前 `snapshotId` 和可选的 `materials`。目录包含地图网格中识别到的材质以及两种内置开发材质。练习时选用可见的 `materials/dev/dev_measuregeneric01.vmat`，便于在 Hammer 中观察比例。

把查询返回的快照填到下面的请求中，调用 `map_plan_edit`。

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "snapshotId": "<当前快照>",
  "operation": {
    "type": "create_world_box",
    "coordinateSpace": "local",
    "origin": [240, 608, 60],
    "size": [12, 96, 120],
    "material": "materials/dev/dev_measuregeneric01.vmat"
  }
}
```

`origin` 是长方体中心，`size` 是沿自身 X、Y、Z 轴的完整边长，每条边支持 0.125–32768 个 Hammer 单位。示例墙厚 12、高 120，底面正好落在 Z=0。若要做地板，把中心改成 `[240,608,4]`，尺寸改成 `[128,96,8]`。可选的 `angles` 依次是俯仰、偏航和翻滚，单位为度。

把计划返回的 `planId` 与相同的 `projectId`、`mapId` 交给 `map_apply_edit`。返回的 `candidatePath` 是可以用 Hammer 打开的地图。墙在 VMAP 中是 world 直属的 `CMapMesh`，实体查询只列 `CMapEntity`。

## 用两个长方体拼一个平台

下一段是 `map_plan_edit` 请求中的 `operation`。组的 `origin` 是旋转和放置实例时使用的枢轴。每个子件的中心和角度都**相对于这个枢轴**。每组支持 2–16 个子件，每件各自选择尺寸和材质。

```json
{
  "type": "create_mesh_group",
  "coordinateSpace": "local",
  "origin": [512, 736, 80],
  "angles": [0, 90, 0],
  "parts": [
    {"origin":[16,0,0], "size":[32,64,8], "material":"materials/dev/dev_measuregeneric01.vmat"},
    {"origin":[0,24,20], "size":[8,16,40], "material":"materials/dev/dev_measuregeneric01.vmat"}
  ]
}
```

第一个子件偏离枢轴 16 个单位，旋转后中心在 `[512,752,80]`。第二个子件中心在 `[488,736,100]`。计划中的 `rootId` 是组的 UUID，`memberIds` 是两个子网格的 UUID。

## 在另一个位置摆放整组

已有组可以直接从目录的 `groups` 里选择。若刚生成组候选，先把该候选登记成可查询的测试地图，再对它调用 `map_geometry_catalog`，使用新的快照和目录返回的 `groupId`。每份计划只读取它绑定的源图，新候选不会自动成为下一次查询的输入。

```json
{
  "type": "place_instance",
  "coordinateSpace": "local",
  "targetGroupId": "<目录返回的 groupId>",
  "origin": [768, 736, 96],
  "angles": [0, -90, 0]
}
```

这个实例绕自身枢轴向相反方向旋转，两个子件的中心分别落在 `[768,720,96]` 和 `[792,736,116]`。源组和实例共享子网格。实例的 `target` 指向同图的 `CMapGroup`，报告的 `targetMemberCount` 给出直属子件总数，`targetMemberIds` 列出前 16 个 UUID。

第一次引用一个普通组时，Valve 编译器会把组用作实例模板。工具会在原枢轴补一个同姿态的实例，报告中的 `originalInstanceId` 标出它，`rootId` 标出请求的新实例。之后继续引用同一组只增加新位置。要在不同地图共享一个外部 prefab，仍需单独的资源导入与引用处理。
