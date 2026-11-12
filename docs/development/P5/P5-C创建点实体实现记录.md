# P5-C 创建命名 point_script

2026-11-06。使用现有的 `map_plan_edit` 和 `map_apply_edit` 在已登记地图的实际 `root.world.children` 末尾追加一个空脚本实体。调用示例中的 `snapshotId` 取自当前地图的 `map_summary`。

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "snapshotId": "<当前地图快照>",
  "operation": {
    "type": "create_point_entity",
    "className": "point_script",
    "targetName": "p5c_test_script",
    "coordinateSpace": "local",
    "origin": [512, 576, 32]
  }
}
```

名称允许 1–128 个 ASCII 字母、数字、下划线或连字符。已有地图实体占用同名（忽略大小写）时拒绝。创建时 `cs_script` 为空，可省略 `profileId`。版本 3 计划返回 `worldId`、四个 UUID、数值 `nodeId` 及以十进制字符串传输的 64 位 `referenceId`。将项目、地图和 `planId` 交给 `map_apply_edit` 即可生成独立 VMAP 和完整语义差异报告。

## 模板依据与差异范围

样本来自用户此前在 Hammer 手工创建的 `mcp_lab/lab_script`。该实体包含 `CMapEntity`、`EditGameClassProps`、空的 `DmePlugList` 及名为 `transformPin` 的 `DmElement`。保存图中，其直接元素入引用仅来自 `CMapWorld.children`。创建时按固定类型和默认值构造这四个元素，分配新 UUID；`nodeID` 取已有节点和已识别实例索引号的最大值加一，非零 `referenceID` 与基准中所有已有 uint64 值排重。子实体、输出连接和脚本资源初始为空。

生成候选前校验 UUID、数值 ID 和父级。语义比较要求基准元素的唯一差异是父级数组按原顺序追加新实体，新增字段仅属计划中的四个元素。保存后重新解析候选，核对格式和完整内存图。端口连线和组合操作见后续 P5-D 规划。

## 本轮结构验收

构建命令 `npm.cmd run build`，定向复验 `node tests/p5-c-smoke.mjs`。4 次 SDK 调用覆盖查当前快照、大小写重名拒绝、生成计划和候选。再按新 UUID 复读候选，名称、局部坐标、父级、附属元素引用和数值 ID 均符合计划。候选包含一个新业务实体和三个附属元素；77 项语义差异中，76 项是新增元素的记录，1 项是已有 world 的子级数组。完整报告在 `.local/p2/edits/935c7efd-3179-4cf3-85db-3ba872780abe/`。

按用户要求，本轮跳过新的 Hammer 单操作前后样本和候选另存。保存图里可直接观察样本字段和元素引用，Hammer 对新分配 ID、索引和候选的实际另存行为仍待验证。
