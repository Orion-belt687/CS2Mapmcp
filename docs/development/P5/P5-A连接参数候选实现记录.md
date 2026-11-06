# P5-A 首版实施记录（2026-11-06）

已实现候选生成。用 `map_get_connections` 取得地图快照、来源实体 UUID、连接 UUID 和旧参数；调用 `map_plan_edit` 时同时指定地图的 P3-D `profileId`。下例使用本轮隔离工程的标识，`snapshotId` 换成查询返回值。

```json
{
  "projectId": "isolated", "mapId": "test", "profileId": "test",
  "snapshotId": "<map_get_connections 返回的 snapshotId>",
  "operation": {
    "type": "update_connection",
    "sourceEntityId": "8f7ff961-47da-4afe-ab35-ec901a7b2cda",
    "connectionId": "bfb78baf-6162-4c9a-b5f9-65fd776959e6",
    "oldParam": "HachimiStart", "newParam": "P5B"
  }
}
```

预览返回来源名、端口、唯一目标、挂载资源和两个回调的源码行列。将 `projectId`、`mapId`、返回的 `planId` 交给 `map_apply_edit`，成功后按返回的 `candidatePath` 取图。计划、基准、候选、逐字段语义差异和报告保存在 `.local/p2/edits/<planId>/`。P5-A 只开放 `func_button.OnPressed → point_script.RunScriptInput`；本机 Hammer 定义位于 Steam 安装目录的 `game/core/base.fgd:3010,3034`、`game/csgo/csgo.fgd:1689–1693`。目标须为普通唯一名称，脚本资源须匹配登记配置，原、新参数均须在源码中找到唯一的直接字面量注册。

**结构验收通过。** `npm.cmd run build` 构建 adapter 和 MCP；定向复验入口为 `node .local/dist/tests/p5-a-smoke.js`。5 次 stdio MCP 调用在 MG_HACHIMI 的隔离副本中查询连接、拒绝错误原值、生成计划和候选、拒绝旧快照。重读候选后全图仅有 1 项差异，即示例连接的 `overrideParam`。隔离源图 SHA-256 与基准相同。报告位于 `.local/p2/edits/129b74a8-d1ff-42d0-aadd-2063cd688614/report.json`。

**Hammer 和游戏验收待做。** 本轮用带会话标记的 A/B 测试源码做静态注册核对，未部署测试脚本。后续需在隔离 addon 保存 Hammer 单操作前后样本及候选另存件，构建对应脚本和测试图，在基准和候选各按一次按钮并记录各自的标记。
