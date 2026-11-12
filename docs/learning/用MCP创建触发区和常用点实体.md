# 在 mcp_lab 放置触发区和常用点实体

点实体用坐标表示位置，触发区还需要一块几何来界定玩家何时进入和离开。两者都通过 `map_plan_edit` 的 `create_entity` 生成计划。可以先用 `map_entity_catalog` 查询类名及必填字段。

## 创建一个能感知玩家的长方体

从 `map_summary` 读取当前快照，再把下面的参数交给 `map_plan_edit`。位置是长方体中心，`size` 按 X、Y、Z 给出**完整边长**，单位与 Hammer 一致。示例的底面在 Z=8，顶面在 Z=88。

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "snapshotId": "<当前快照>",
  "operation": {
    "type": "create_entity",
    "className": "trigger_multiple",
    "coordinateSpace": "local",
    "targetName": "lab_touch_zone",
    "origin": [192, 480, 48],
    "size": [96, 48, 80]
  }
}
```

将计划返回的 `planId` 连同项目和地图 ID 交给 `map_apply_edit`。候选图中，`lab_touch_zone` 是一个实体，它的子网格包含八个角点和六个面。触发区使用工具材质；在 Hammer 中选中它可以看到边界。若要让玩家进入时看到或听到反馈，还需给它配置输出，例如将 `OnStartTouch` 连到已有声音实体的 `StartSound`。本批创建操作生成空连接列表。

| 体积类 | 创建效果及参数 |
| --- | --- |
| `func_button` | 可用交互键按动的矩形按钮，使用可见开发材质 |
| `trigger_multiple` | 玩家触碰触发，重置间隔默认为 1 秒 |
| `trigger_hurt` | 玩家触碰受伤，`damage` 默认 10 |
| `func_brush` | 可用输入启停的可见矩形几何 |
| `func_buyzone` | 购买区，必填 `team`，T 为 2、CT 为 3 |
| `func_bomb_target` | 爆破区，必填 `site`，使用 `"A"` 或 `"B"` |

体积创建支持地图 world 直属的轴对齐长方体，每条边取值 0.125–32768。候选校验会检查新网格及其数据流的标识、父级追加和整图复读结果。模板取自 Hammer 保存的 `mcp_lab` 长方体触发网格。

## 放置灯光、声音和逻辑节点

例如，要在同一位置放一盏蓝灯，把上例的 `operation` 换成下面的对象。每个计划独立从指定源图快照生成候选。

```json
{
  "type": "create_entity",
  "className": "light_omni2",
  "coordinateSpace": "local",
  "targetName": "lab_blue_light",
  "origin": [192, 480, 48],
  "lumens": 650,
  "range": 256,
  "color": [18, 92, 255]
}
```

| 点实体 | 可表达的内容 |
| --- | --- |
| `light_omni2` | 动态全向光，设置流明、作用范围和 RGB |
| `point_soundevent`、`env_soundscape` | 前者要求 `soundName`，可设 `startOnSpawn`；后者要求 `soundscape`，可设 `radius`。名称由调用方选用游戏或 addon 中已有的事件或声景，实际可播放性需在目标 addon 确认 |
| `env_hudhint`、`logic_auto` | HUD 提示使用 `message`；地图初始化节点可作为 `OnMapSpawn` 的来源，后续在 Hammer 中连接输出 |
| `info_target`、`info_player_start`、`point_nav_walkable` | 分别用于目标定位、玩家起始标记和导航生成种子 |
| `cs_minimap_boundary` | 每次放一个小地图边界角点，一对角点共同定义边界 |

**本轮验证范围。** 实际从候选文件复读了示例触发区和蓝灯。触发区局部角点为 X ±48、Y ±24、Z ±40；蓝灯保存了指定的 650 流明及 RGB。触发区候选经 Valve 编译器构建实体、世界与物理资源，18 项成功、0 项失败。其余类未逐项入图，Hammer 另存和触碰、伤害、购买、声音等玩法效果待验。当前 `mcp_lab` 有 23 种类名，目录中已有 13 种可生成候选。
