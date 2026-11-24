# 用 MCP 把按钮接到脚本

本练习给已有按钮新增一条连接：按下按钮后，新的 `point_script` 收到 `LabB` 并写出日志。先用 `project_inspect` 确认分析配置 `lab_io_alt` 对应本图和 `maps/scripts/lab_io_alt.vjs`，脚本源码已注册 `LabB`。试玩还需要能构建这张图并加载相应脚本的环境。[回调源码样例](../../tests/fixtures/mcp-lab/lab_io_alt.js)

## 一次生成组合候选

1. 在 `mcp_lab/mcp_lab` 调用 `map_find_entities`，传 `className="func_button"`。选一个 world 直属按钮，取其 UUID 和结果页的 `snapshotId`。最近的组合回归用的是 `lab_demo_press`，旧样例中叫 `lab_button`。用当前查询值即可；示例中的脚本节点名 `p5d_script` 也应在图内唯一。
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
4. 把 `projectId`、`mapId` 和返回的 `planId` 传给 `map_apply_edit`。三个步骤共用一个基准，复读通过后返回 `candidatePath`。到这里已验证的是地图中保存的连接。
5. **在游戏中验一次触发。** 给匹配本图的 `build_start` 任务传 `mapCandidate: {"mapId":"mcp_lab","planId":"<接线计划 ID>"}`，用 `build_status` 确认成功。按工程部署映射安装这版地图和对应的编译脚本，再加载本轮地图，按一次选中的按钮。控制台应新增一条 `[mcp_lab/P5-B] lab_button LabB`；其中 `lab_button` 是源码里的固定文字。没有匹配构建任务时，将结果记为“候选连线通过，按键待验”。[部署与试玩示例](../development/P8/README.md)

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
