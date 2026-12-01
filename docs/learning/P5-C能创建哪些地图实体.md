# P5-C 能创建哪些地图实体？

本篇介绍脚本挂载点、CT/T 出生点和地图文字。另有三种模型实体，见[摆放模型](用MCP在mcp_lab摆放模型.md)。调用 `map_entity_catalog({})` 可以查看类名、创建操作、必填项和可修改字段。每份计划在登记地图的实际 world 直属子级中创建或修改一个实体，生成一个独立候选。

| 想在地图里放什么 | 当前能否用 P5-C 创建 |
| --- | --- |
| 一个新的脚本挂载点（`point_script`） | 可以，提供唯一名称和局部坐标 |
| 按钮底座模型（`prop_dynamic`）或可按动的按钮（`func_button`） | 可放置已登记的底座模型，也可以用中心和尺寸创建矩形按钮 |
| CT / T 出生点（`info_player_counterterrorist`、`info_player_terrorist`） | 可创建、移动、旋转，设置启用状态和出生优先级 |
| 地图文字（`point_worldtext`） | 可创建或修改正文、位置、朝向、字号和水平/垂直对齐，支持多行中文 |
| 触发区、灯光、声音及逻辑节点 | 详见[创建触发区和常用点实体](用MCP创建触发区和常用点实体.md) |
| 固定墙、地板与组合实例 | 使用世界几何操作，见[创建墙、地板和组合实例](用MCP创建墙地板和组合实例.md) |

脚本挂载点沿用 `create_point_entity`，出生点和文字使用 `create_entity` 或 `update_entity`。已有 CT 位移计划仍可走原来的 `map_apply_patch`。[MCP 参数定义](../../src/mcp-server/point-entities.ts) · [VMAP 写入实现](../../src/MapAdapter/PointCreation.cs)

## 创建默认急停按钮

直接调用 `map_plan_edit`，给 `create_entity` 的 `func_button` 填 `origin` 和唯一 `targetName`，省略 `size`。工具生成隐形交互刷体、随动按钮头和固定底座，计划里的 `button`、`button_head`、`button_base` 别名分别返回三者 UUID。项目需把 `conveyor_emergency_button_01.vmdl` 和对应 `_base.vmdl` 登记为 `prop_dynamic`，可用 `map_entity_catalog` 核对。

`origin` 是交互刷体中心。可选的 `yaw` 表示模型朝向玩家的一侧，支持 0、90、180、270，默认 270。默认 `wait=1`。需要自定义刷体时继续传 `size`，也可在普通 compose 中使用该显式刷体操作。连接脚本时用返回的 `button` UUID。

## 创建文字或修改出生点

用 `map_summary` 获取快照；编辑已有实体时，用 `map_find_entities` 查找该类并选中具体 UUID。这两个查询都返回 `snapshotId`。下面是一份创建文字的 `map_plan_edit` 请求。

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "snapshotId": "<当前快照>",
  "operation": {
    "type": "create_entity",
    "className": "point_worldtext",
    "coordinateSpace": "local",
    "origin": [512, 576, 32],
    "angles": [0, 90, 0],
    "message": "出生点\n第二行",
    "fontSize": 28,
    "justifyHorizontal": 1
  }
}
```

水平对齐 0、1、2 分别对应左、中、右，垂直对齐对应下、中、上。字号默认 20，朝向依次为 pitch、yaw、roll。创建出生点时换用对应队伍的类名，保留位置，可传 `enabled`（默认 true）和 `priority`（默认 0，数值越小越优先）。出生点与文字均可省略 `targetName`。

例如，要修改已有 T 出生点，保留外层项目、地图和快照，把 `operation` 换成下面的对象。只传需要改变的字段。修改现有世界文字同理，换用文字实体的 UUID、类名和 `message`。

```json
{
  "type": "update_entity",
  "className": "info_player_terrorist",
  "entityId": "<查询得到的出生点 UUID>",
  "coordinateSpace": "local",
  "origin": [1136, 288, 32],
  "angles": [0, 45, 0],
  "enabled": true,
  "priority": 2
}
```

审阅计划后，将 `projectId`、`mapId`、`planId` 传给 `map_apply_edit`。打开返回的 `candidatePath` 查看候选图。第一批已在 `mcp_lab` 候选中复读 T 点的四个改动字段和新建的双行文字；Hammer 另存与入图表现待验。

## 在 mcp_lab 放一个脚本挂载点

例如，在局部坐标 `(512, 576, 32)` 放置名为 `lab_script_2` 的实体。先用 `projectId=mcp_lab`、`mapId=mcp_lab` 调用 `map_summary`，把返回的 `snapshotId` 填入下面的 `map_plan_edit` 参数。

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "snapshotId": "<替换为当前地图的 snapshotId>",
  "operation": {
    "type": "create_point_entity",
    "className": "point_script",
    "targetName": "lab_script_2",
    "coordinateSpace": "local",
    "origin": [512, 576, 32]
  }
}
```

`targetName` 允许 1–128 个 ASCII 字母、数字、下划线或连字符。名称在整张地图内按大小写不敏感比较，例如已有 `lab_script` 时，传 `LAB_SCRIPT` 会得到 `NAME_CONFLICT`。`origin` 的三个数依次是 X、Y、Z，相对于父节点。P5-C 固定把新实体放在地图的 `world` 直属子级下，方向默认为零，缩放为一。

取得 `planId` 后，用同一组 `projectId`、`mapId` 和这个 `planId` 调用 `map_apply_edit`。返回的 `candidatePath` 指向含新实体的 `candidate.vmap`，`ids.entity` 是新实体的 UUID。此时打开这个候选才能看到本次改动，直接查原来的 `mcp_lab` 仍会读到源图。若计划生成后源图有改动，重新获取快照并生成计划。

## 为什么报告里有四个新元素？

VMAP 用四条相互引用的记录保存这一个点实体。主体 `CMapEntity` 记录位置并挂在 `world.children` 下，`EditGameClassProps` 保存类名、目标名和空的 `cs_script`，另两个元素是端口列表 `DmePlugList` 和名为 `transformPin` 的变换记录。对地图作者而言，新增的可命名对象只有一个。

已有验收从候选文件按 UUID 读回了新实体，核对了名称、坐标、父级和空脚本栏。Hammer 另存以及编译入图后的表现仍待验证。若要让按钮触发回调，还需要挂载脚本并配置 I/O。P5-B 处理已有实体的脚本挂载，P5-A 处理已有连接的参数，这两项都要单独操作。[P5-C 验收记录](../development/P5/P5-C创建点实体实现记录.md) · [P5-B 脚本挂载](../development/P5/P5-B更换实体脚本实现记录.md) · [P5-A 连接参数](../development/P5/P5-A连接参数候选实现记录.md)
