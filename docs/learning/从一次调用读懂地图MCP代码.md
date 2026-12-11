# 从一次调用读懂地图 MCP

MCP 客户端通过 stdio 发请求。Node 服务负责校验、查登记、管理候选和事务。C# 适配器读写 VMAP，Valve 编译工具处理最终构建。游戏脚本在 CS2 中执行，有自己的运行环境。

## 读一次地图

从 [map-tools.ts](../../src/mcp-server/tools/map-tools.ts) 找到 `map_summary`、`map_geometry_catalog` 或 `map_overview`。继续看 [adapter.ts](../../src/mcp-server/adapter.ts) 如何启动适配器，再查 [MapAdapter](../../src/MapAdapter/) 的 DMX 读取和坐标转换。读图查询区分源值、世界坐标和实例路径。

## 写一次候选

从 `map_plan_edit` 出发，先验证 operation 与地图快照，规划时拿到 `planId`。应用阶段以计划、资源身份与当前文件状态为条件，输出候选、快照和语义差异。用候选 ID 接续时不需要换地图 ID。可从 [地图工具注册](../../src/mcp-server/tools/map-tools.ts) 和 [候选流程](../development/MCP候选续编与构建.md) 对照追踪。

## 看懂回执

| 回执 | 已确认的范围 |
| --- | --- |
| 调用成功 | 工具返回了结果。后台构建还需查询状态。 |
| 候选可复读 | VMAP 结构可读取，仍要检查编辑器和游戏效果。 |
| 构建成功 | 产物已生成。实际安装和加载是独立证据。 |
| 部署成功 | 文件已就位。玩法、声音、碰撞需按地图验证。 |

参数契约可看 [工具协议测试](../../tests/tool-schema-smoke.mjs)，整体入口与示例见 [项目 README](../../README.md)。
