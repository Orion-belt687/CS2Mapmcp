# P6-B 批量搭建

2026-11-16。通过 `map_plan_edit` 提交一个 `compose`，用同一源图快照预览 1–32 步，再用 `map_apply_edit` 生成一份 VMAP 候选。旧版固定三步组合继续使用 v9，新格式为 v10。

## 写一个组合计划

每步包含一个 `operation`；创建步骤可加唯一 `alias`。别名以字母开头，最多 64 个字母、数字或下划线。已有对象直接填 UUID，在同一计划中引用前一步创建的对象时填 `@别名`。例如按钮和模型的别名分别为 `button` 和 `head` 时，下面这一步设置随动关系。

```json
{
  "operation": {
    "type": "update_entity",
    "className": "prop_dynamic",
    "coordinateSpace": "local",
    "entityId": "@head",
    "parentButtonId": "@button",
    "solid": 6
  }
}
```

| 步骤 | 支持范围 |
| --- | --- |
| 创建 | `create_world_box` 搭地板和墙体，`create_entity` 复用点实体、模型、体积类参数，`create_point_entity` 建脚本点。每步最多新增一个顶层地图对象，全计划最多 32 个；刷体自带的子网格及 DMX 元数据随对象生成。 |
| 配置 | `update_entity` 支持按钮运动字段、动态模型位姿、碰撞和按钮父级；复用已有类型、父级及名称检查。 |
| 脚本与连接 | `set_script_asset` 将登记资源挂到空脚本槽，要求 `oldAsset=""`。`add_connection` 支持按钮的 `OnPressed` 到脚本的 `RunScriptInput`，参数须有唯一登记回调。 |

计划保存别名到 UUID 的映射、每步解析后的操作和身份或字段差异。应用时在基准图内存副本上依次重建，核对步骤身份和引用，整图保存复读后发布候选。模型与脚本复用登记资源检查，同次资源检查对重复资源去重。单个步骤的别名、类型或资源错误会返回步骤序号和原因。v10 接入既有写回与恢复入口。

## 实测场景

标准构建通过。用正式 MCP 在 `mcp_lab` 上一次规划并应用 14 步，创建 8 个世界长方体（地板、墙体、门楣和按钮台）、1 个按钮、1 个模型及 1 个脚本点，再设置父级、挂脚本和连线。预览和候选中的端点一致，模型父级为 `p6b_press`，连接为 `p6b_press.OnPressed → p6b_script.RunScriptInput("LabA")`。把末步目标改为未定义别名时，规划在第 14 步返回 `ALIAS_INVALID`，未发布候选。

按用户选择将候选另存为 Steam addon 的 Hammer 源图。来源为 `.local/p2/edits/4ceaa4a0-44c5-4501-a8ec-2c54acc1b647/candidate.vmap`，目标为 CS2 根目录下的 `content/csgo_addons/mcp_lab/maps/mcp_map.vmap`。复读目标文件，唯一的 `p6b_press` 位于 `[496,-912,52]`。房间入口朝 +Y，中央门洞宽 80、高 96 个 Hammer 单位。此次验收覆盖候选复读和新源图定位；Hammer 另存、编译、游戏按压及 v10 写回恢复往返均待验。
