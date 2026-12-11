# P1 · MCP 只读地图查询

P1 让客户端通过 stdio MCP 查询地图摘要与实体。项目和地图 ID 对应本机登记的文件，`snapshotId` 标记读到的地图版本。

## 使用顺序

| 步骤 | 工具 | 要核对的结果 |
| --- | --- | --- |
| 1 | `project_inspect` | 项目、登记地图及适配器是否可用。 |
| 2 | `map_summary` | 格式、快照、实体统计。 |
| 3 | `map_find_entities` | 按 `className` 或 `targetName` 筛选。翻页保留条件和 `limit`，使用返回的游标。 |
| 4 | `map_get_entity` | 传实体 UUID 和 `snapshotId`，查看属性、局部位置、朝向及直接父级。 |

支持候选的查询可传 `candidatePlanId`，查询同候选的详情时使用对应快照。收到 `MAP_CHANGED` 先重新读取。常规结果中的 `parentIds` 指直接父引用；要查世界摆放，传 `spatial: {}`，见 [P6](../P6/README.md)。

## 验收与实现

- stdio SDK 测试覆盖筛选、详情、稳定分页、源图未变、旧快照与越界拒绝。后续 Codex 重启后也直接调用成功，在当时的 `mcp_lab` 样本中查到 16 个 CT 出生点，详情与同一快照一致。
- `npm.cmd run build` 构建服务和适配器；配置本机样例后可运行 `npm.cmd run test:cs2`。安装与接入步骤见 [项目 README](../../../README.md)。
- [地图工具](../../../src/mcp-server/tools/map-tools.ts) 负责参数和响应，[配置](../../../src/mcp-server/config.ts) 负责登记与路径检查，[适配器桥接](../../../src/mcp-server/adapter.ts) 检查退出码、超时和输出大小。[C# 实现](../../../src/MapAdapter/Program.cs) 负责读取地图。
