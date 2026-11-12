# 用 MCP 把按钮接到脚本

用 `mcp_lab` 的 `lab_button` 做练习。它已有一条按下时调用 `lab_script` 的连接。下面用一个计划在旁边创建新的 `point_script`，挂载已登记的 `lab_io_alt.vjs`，再给同一个按钮加一条调用 `LabB` 的连接。原连接仍会触发。

## 一次生成组合候选

1. 调用 `map_summary` 取得当前 `snapshotId`。用 `map_find_entities` 按 `className="func_button"`、`targetName="lab_button"` 查出按钮的 UUID。
2. 用下列请求调用 `map_plan_edit`。把两个尖括号占位符换成上一步的值。这里的 `newScript` 只在这一份计划内有效，Hammer 里保存的实体名称是 `p5d_script`。

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "snapshotId": "<地图快照>",
  "profileId": "lab_io_alt",
  "operation": {
    "type": "compose",
    "steps": [
      {"type":"create_point_entity", "alias":"newScript", "targetName":"p5d_script", "origin":[512,576,32]},
      {"type":"set_script_asset", "entityAlias":"newScript", "newAsset":"maps/scripts/lab_io_alt.vjs"},
      {"type":"add_connection", "sourceEntityId":"<按钮 UUID>", "targetAlias":"newScript", "parameter":"LabB"}
    ]
  }
}
```

3. 在预览中核对 `details.targetName`、`details.outgoingBefore`、`details.outgoingAfter` 和 `script.registration`。后者给出 `LabB` 的源码位置。若新名称会使已有的普通名称连接也匹配这个节点，`details.existingIncoming` 列出这些连接 UUID。
4. 把 `projectId`、`mapId` 和返回的 `planId` 传给 `map_apply_edit`。三个步骤共用一个基准，在整图复读通过后返回一个 `candidatePath`。可以用 Hammer 打开这份候选；本例按键后的预期新增日志是 `[mcp_lab/P5-B] lab_button LabB`，文字取自所挂的测试脚本。

## 编辑已有按钮的连线

以 `map_get_connections` 查询按钮的 `outgoing`，从结果里取 `sourceEntityId`、`connectionId`、`target` 和 `parameter`。下表中的操作均可直接用作 `map_plan_edit.operation`。

| 操作 | 需要传入的字段 | 候选中的变化 |
| --- | --- | --- |
| `add_connection` | `sourceEntityId`、`targetEntityId`、`parameter` | 在按钮的末尾追加一条连接 |
| `remove_connection` | `sourceEntityId`、`connectionId`、`oldTargetName`、`parameter` | 按 UUID 和原值删除该条连接，其他连接保持原顺序 |
| `retarget_connection` | 删除操作的四个字段，加上新的 `targetEntityId` | 在原位置修改目标名，沿用原连接 UUID、参数、延迟和次数 |

若希望新节点**接替**原脚本处理按键，组合示例的第三步改用 `retarget_connection`，使用 `targetAlias` 指向新节点，再补上原连接的 `connectionId`、`oldTargetName` 和原 `parameter`。需要单独改回调参数时，已有的 `update_connection` 仍然可用。

本版开放 world 直属的 `func_button.OnPressed → point_script.RunScriptInput`。目标须有唯一的普通名称。新增连接按 Hammer 样本写入 `targetType=7`、`delay=0`、`timesToFire=-1`。新增及改目标会核对挂载资源和直接字面量注册；同一脚本资源可以挂到新命名的节点上。删除还会核对该连接元素仅被引用一次。

## 查入边、写回与恢复

`map_get_connections` 的 `incoming` 和 `outgoing` 都从指定地图的保存连接计算。查看独立候选时可将它登记为测试地图；也可以在启用 `sourceWritesEnabled` 的隔离副本上，关闭 Hammer 和 CS2 后使用 `map_commit_candidate`。传入同一计划 ID、当前源图快照、候选快照及 `editorClosed=true`。写回后使用返回的新快照反查入边。需要撤回时，用同一计划 ID、当前快照和 `editorClosed=true` 调用 `map_restore_backup`。P5-D 使用版本 9 的计划与报告，一次写回一个 VMAP。
