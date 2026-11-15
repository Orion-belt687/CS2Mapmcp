# 规划工具目录缺失与参数 schema 兼容修复

2026-11-15

## 现象与归属

会话可用的 cs2_map 目录只有 38 项，缺少 map_plan_patch 与 map_plan_edit，两个 apply 工具仍可见。

- map_plan_patch 属于 P2 的 CT 出生点位置修改流程。
- map_plan_edit 属于 P5 的实体、几何与连线编辑流程。

两者均已实现，并在 server.ts 中无条件注册。本地 MCP 服务原始 tools/list 返回全部 40 项，包括两个规划工具。缺失发生在原始返回与会话可调用目录之间。

## 原因分析与修复

修复前，只有这两个工具的输入 schema 含数组形式的 items。map_plan_patch 有一处，map_plan_edit 有 47 处，主要来自反复嵌入的坐标定义，也包括 RGB 和 compose 的有序步骤。

Zod tuple 经当前 SDK 序列化后，使用旧版 JSON Schema 的元组表示，items 是多个位置定义组成的数组。这种写法有适用的 JSON Schema 版本，但部分工具接入环节只接受 items 为单个 schema 对象。此结构与缺失工具完全对应，因此判断为高度疑似元组表示的接入兼容问题。客户端过滤日志尚未取得，具体过滤位置与规则仍待确认。

将公开输入中的同类型元组改成定长数组，坐标与 RGB 使用长度为 3 的数组。compose 使用长度为 3 的步骤数组，由服务端额外检查创建节点、挂载脚本、连接操作的固定顺序。输入 JSON 格式、坐标 float32 范围、RGB 整数范围和三步顺序继续保留。

先前使用标准 SDK 查询与调用，可以接受这些元组定义，因此服务端测试通过仍可能出现会话目录缺项。此次增加实际 tools/list 输入 schema 检查，以捕获相同回归。

## 最小验证

- npm.cmd run build:ts 通过。
- node tests/tool-schema-smoke.mjs 通过，原始目录包含源码注册的全部 40 项，所有输入 schema 均无数组形式的 items。
- 坐标长度、类型、float32 范围，以及 RGB 长度、范围、整数约束检查通过。
- compose 正确三步通过，缺步、多步、乱序与重复步骤均被拒绝。

本轮未修改地图，也未运行 Hammer 或游戏。现有会话的工具目录仍是会话已有状态，实际目录恢复为 40 项需在客户端重新加载 MCP 或新建会话后确认。

## 相关文件

- 参数定义位于 src/mcp-server/schemas.ts、extended-points.ts 和 wiring-edits.ts。
- 回归检查位于 tests/tool-schema-smoke.mjs。
- 注册入口位于 src/mcp-server/server.ts。
