# 从模板建图，放置第一个模型

目标是在一张新练习图里放一个固定陈设，拿到含该模型的候选。先用 `project_inspect` 查工程的 `mapTemplates`、`sourceWritesEnabled` 和已占用的地图 ID。新图发布需要启用工程写入。如果模板清单为空，先按[模板配置样例](../development/P7/P7-B模板建图与灯光展厅.md)登记源图及其快照。

1. 用 `map_plan_create` 传入工程、清单中的模板 ID 和空闲的新图 ID，例如 `{"projectId":"mcp_lab","templateId":"mcp_lab_base","mapId":"first_room"}`。核对返回的源图目标路径。
2. 调用 `map_create_from_template`，传相同的 `projectId`、新 `mapId` 和上一步的 `planId`。收到 `created` 后，用 **新图 ID** 调用 `map_summary` 取得快照。
3. 用 `asset_search` 传 `{"projectId":"mcp_lab","kind":"model","query":"steel_drum"}`，从结果中选 `classes` 含 `prop_static` 的条目，复制其 `name`。用 `map_find_entities` 查新图出生点，按模板布局选择地面上的空位。
4. 调用 `map_plan_edit`。以下坐标是示例，模型路径和快照取自前两步。核对计划，再用 `{"projectId":"mcp_lab","mapId":"first_room","planId":"<模型编辑计划 ID>"}` 调用 `map_apply_edit`。以返回的 `candidatePath` 打开候选，确认模型落在所选位置。

```json
{
  "projectId": "mcp_lab", "mapId": "first_room", "snapshotId": "<新图快照>",
  "operation": {"type":"create_entity","className":"prop_static","coordinateSpace":"local",
                "origin":[192,352,0],"model":"<搜索结果中的 .vmdl 逻辑名>"}
}
```

## 进阶：在原练习图放物理桶

地图里的桶有两个独立的选择。模型资源决定它的外观，并提供制作者做好的碰撞形状。实体类决定地图怎样使用这个模型。同一个桶可以摆成固定陈设，也可以作为能受力移动的道具。

| 在地图里要做什么 | 选哪个类 | 本轮可设字段 |
| --- | --- | --- |
| 放固定场景装饰 | `prop_static` | 模型、位置和朝向；静态件无目标名 |
| 放可命名的模型，例如按钮底座或显示面板 | `prop_dynamic` | 模型、位置、朝向和可选目标名。单独放底座只完成外观，按钮触发另配实体和连接 |
| 放可以碰撞、受力的道具，例如桶或球 | `prop_physics_multiplayer` | 模型、位置、朝向和可选目标名。实际运动取决于模型的碰撞、质量与游戏设置 |

## 先查可用模型

调用 `map_entity_catalog`，传入 `{"projectId":"mcp_lab","className":"prop_physics_multiplayer"}`。返回的 `models` 列出项目登记的资源名和适用实体类。本例选择 CS2 自带的 `models/generic/metal_barrel_001/metal_barrel_001.vmdl`。VMAP 写逻辑资源名 `.vmdl`，游戏库存放对应的编译资源 `.vmdl_c`。

要加模型，在项目配置的 `modelAssets` 中登记 `model`、`classes` 和来源。游戏自带资源用 `source.kind = "vpk"` 和 Valve 的 `pak01_dir.vpk` 绝对路径；addon 已编译模型用 `source.kind = "addon"` 和 `gameAddonRoot`。后者下方应能找到同相对路径的 `.vmdl_c`。登记物理类前要确认该模型有合适的碰撞。工具在生成计划和应用计划时核对编译资源的 SHA-256。[配置示例](../../config/projects.example.json)

## 摆在出生区

用 `map_summary` 取得当前快照，把下面的请求交给 `map_plan_edit`。这里的 X、Y 是 CT 出生区北侧的位置，Z 设为 32，给桶留出下落空间。朝向依次为 pitch、yaw、roll。

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "snapshotId": "<map_summary 返回的当前快照>",
  "operation": {
    "type": "create_entity",
    "className": "prop_physics_multiplayer",
    "model": "models/generic/metal_barrel_001/metal_barrel_001.vmdl",
    "targetName": "lab_oil_drum",
    "coordinateSpace": "local",
    "origin": [192, 352, 32],
    "angles": [0, 0, 0]
  }
}
```

计划中可以核对模型、`modelSha256`、局部坐标和新实体 UUID。将项目、地图和 `planId` 传给 `map_apply_edit`，即可取得候选文件 `candidatePath`。每份计划放一个道具。需要多颗同名物理球时，可显式传 `allowSharedName: true`；只允许与已有同类物理实体重名。查询成员时用 UUID 区分，按名字连线时留意匹配到几个成员。

## 进图体验与定位

加载 `mcp_lab` addon 中本轮编译的 `mcp_lab` 地图，选择 CT。向出生区 Y 增大的方向走，在 `(192, 352)` 附近寻找金属桶。走到桶旁碰撞它，观察是否产生位移或滚动。工具设置 `spawnflags=0`、`physicsmode=0`；实际手感以游戏内为准。

如果 Hammer 能看到而游戏看不到，先核对打开的 addon 和已编译地图包。要在 Hammer 定位，用目标名 `lab_oil_drum`；要在 MCP 定位，调用 `map_find_entities` 并传同名 `targetName`。地图保存初始坐标，物理模拟后的停留位置可能不同。
