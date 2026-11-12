# 用 MCP 创建墙、地板和组合实例

一面固定的墙可以直接放在地图的 world 下。需要在多个位置摆放同一套台阶、平台或掩体时，可以先把几个长方体组成一组，再放置引用这个组的实例。三个操作都通过 `map_plan_edit` 规划，通过 `map_apply_edit` 生成候选 VMAP。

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
