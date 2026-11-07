# P5-B 更换 point_script 挂载脚本

2026-11-06。在原有 `map_plan_edit` / `map_apply_edit` 增加 `set_script_asset`。规划见 [P5 地图实体与连接编辑](../planning/P5地图实体与连接编辑规划.md)。本轮在用户已修好雾效的 `mcp_lab` 保存图上生成独立候选。

## 调用

先从 `map_find_entities` 读取 `point_script` 的实体 UUID 和地图快照，用 `map_get_entity` 查看当前 `cs_script`。`project_inspect` 的 `analysisProfiles` 列出可选的资源名、脚本工程、实体名和地图。下面的 `profileId` 选择**新**脚本。

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "snapshotId": "<当前快照>",
  "profileId": "lab_io_alt",
  "operation": {
    "type": "set_script_asset",
    "entityId": "<lab_script 的 UUID>",
    "oldAsset": "maps/scripts/lab_io.vjs",
    "newAsset": "maps/scripts/lab_io_alt.vjs"
  }
}
```

计划中的 `assets.incoming` 列出按保存目标名解析到该实体的入边，保留来源与连接 UUID、端口和参数。`registration` 显示新脚本中对应回调的匹配状态，`assets.registrations` 列出直接字面量注册及源码行列。对动态目标、未解析注册及未匹配输入应结合这些字段审阅。核对后将 `projectId`、`mapId` 和 `planId` 传给 `map_apply_edit`，返回 `candidatePath`。

## 资源登记与候选边界

- `analysisProfiles` 的 `mapId`、`scriptEntityName`、`scriptAsset` 和 `scriptProjectId` 关联地图、实体、资源名和静态分析入口。已有挂载须有唯一对应配置；属性已存在且为空字符串时，`oldAsset` 可填空串。
- `resourceRoot` 相对于项目根，缺省为项目根。登记的 `.vjs` 或同名 Valve 内容源 `.js` 须唯一存在；直接 JS 的入口及哈希还须匹配检查器捕获的源码。打包 VJS 使用显式工程映射。可选 `scriptArtifactRoot` 填本机编译后 addon 根的绝对路径，存在的同名 `.vjs_c` 单列路径和 SHA-256；`compiled: null` 表示该次没有捕获产物。各文件拒绝链接，单文件上限 16 MiB。
- 新计划使用版本 2。应用时重新核对资源、静态输入和地图快照，仅修改该实体独占的 `EditGameClassProps.cs_script`。回读候选须仅有这一项语义差异。版本 1 的 P5-A 计划沿用原有协议。两种操作均交付候选，源图替换另行处理。

## mcp_lab 结果

`npm.cmd run build` 构建 adapter 与 MCP。复验入口为 `node tests/p5-b-smoke.mjs`，使用本机登记的 `lab_io` 和 `lab_io_alt`。一组 6 次 SDK 调用验证错误实体、登记资源缺失、成功计划及应用。候选 1 项差异，1 条已保存入边的 `LabA` 匹配成功；新脚本另注册 `LabB`。新脚本经 Valve 资源编译器编译（1 成功、0 失败），保留清除 bot、无限热身逻辑。测试源码：[原脚本](../../../tests/fixtures/mcp-lab/lab_io.js)、[新脚本](../../../tests/fixtures/mcp-lab/lab_io_alt.js)。

本轮候选位于 `.local/p2/edits/ee0e7922-ad68-4fae-8a23-b989a29aabff/candidate.vmap`，同目录有 `plan.json` 和 `report.json`。在 Hammer 将它另存为同一 addon 下的 `maps/mcp_lab_p5b.vmap`，确认 `lab_script` 挂载 `maps/scripts/lab_io_alt.vjs`，编译并加载该测试图。按原按钮应显示 `[mcp_lab/P5-B] lab_button LabA`。Hammer 另存和游戏内触发待验。
