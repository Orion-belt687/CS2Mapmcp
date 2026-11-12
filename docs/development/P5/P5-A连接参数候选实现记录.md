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

## mcp_lab 的 Hammer 准备（2026-11-06）

首次保存后实读 71 个实体、1 条连接。局部坐标 (448,512,10) 的 `lab_button` 是按钮底座模型 `prop_dynamic`，其输出实际保存为 `Onpressed`；(512,512,0) 的 `lab_script` 是 `point_script`。原连接能够唯一定位目标与参数 `LabA`，当时 `cs_script` 为空。P5-A 需要在底座前创建一块网格，绑定为 `func_button`，启用 `Use Activates`，从其 `OnPressed` 连接到 `lab_script.RunScriptInput("LabA")`。

测试脚本见 [lab_io.js](../../../tests/fixtures/mcp-lab/lab_io.js)，同目录的 [tsconfig.lab.json](../../../tests/fixtures/mcp-lab/tsconfig.lab.json) 用于静态检查。两文件已放入本机 `content/csgo_addons/mcp_lab/maps/scripts/`；Valve 资源编译 1 成功、0 失败，在 `game/csgo_addons/mcp_lab/maps/scripts/` 生成 `lab_io.vjs_c`。在 Hammer 的 `lab_script.cs_script` 中选择 `maps/scripts/lab_io.vjs`。本机登记工程和分析配置均为 `lab_io`，JS 工程静态检查 0 诊断，识别 `LabA` 和 `LabB` 两个注册。地图重新保存后再复查连接与挂载。

同日再次保存后，`lab_script.cs_script` 已指向 `maps/scripts/lab_io.vjs`。MCP 读到两个 `func_button`，唯一的 `OnPressed → lab_script.RunScriptInput("LabA")` 来自 (448,500,50) 的未命名按钮；`lab_press` 在 (448,512,10)。静态关联已解析至 `LabA` 注册。测试脚本现于实体激活时设置 `bot_quota=0`、执行 `bot_kick`、启用离线/在线热身并暂停计时，必要时调用 `GameRules.StartWarmup()`。更新已部署到本机 addon；Valve 编译 1 成功、0 失败，工程静态检查 0 错误。用户在游戏内确认三项通过：bot 已清空、热身计时已暂停，按一次按钮出现 LabA 标记。LabB 候选的按键验收仍待进行。

### 客户端反复提示 env_cubemap_fog 无法取得纹理

用户截图显示客户端以 `CUBEMAP_FOG_SOURCE_SKY_ENTITY` 为来源取雾纹理失败。当前 [mcp_lab.vmap](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo_addons/mcp_lab/maps/mcp_lab.vmap>) 中，雾实体位于 (512,112,80)，已启用，来源为 1，目标是 `sky`。唯一同名的 `env_sky` 位于 (512,112,48)，也已启用。天空材质 `materials/editor/toolscene_lighting_sky_dust.vmat` 的编译版本及其引用的纹理都能在本机 CS2 的 `csgo/pak01_dir.vpk` 找到。截图和源图能定位取纹理失败的路径，具体运行时原因待验证。

同材质对照图位于 `.local/fog-check-de01645767534b88abdc0ec799a692ed/mcp_lab_fog_material.vmap`。对照图将雾实体的 **Cubemap Source** 设为 **Cubemap From Material**，将 **Sky Material** 设为上述同一天空材质。两项字段依据 [csgo.fgd](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo/csgo.fgd:328>)，重读全图只差这两项。实际验证需在同一 addon 下另存、编译并加载对照图，查看本次载入后新产生的警告及雾效。
