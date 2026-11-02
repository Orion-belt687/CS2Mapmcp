# P2-A 实现与验证记录

日期：2026-10-23。P2-A 程序已实现：查询 CT 出生点 → 生成位置修改计划 → 应用计划生成独立候选。没有源图覆盖或恢复工具。

## 实际实现

| 位置 | 职责 |
| --- | --- |
| [MapPatches.cs](../../../src/MapAdapter/MapPatches.cs) | 检查格式/对象/层级、规范化 float32、保存基准、修改完整图、验证候选差异 |
| [MapPatchResult.cs](../../../src/MapAdapter/Contracts/MapPatchResult.cs) | 计划预览及候选 DTO |
| [patches.ts](../../../src/mcp-server/patches.ts) | 项目与计划绑定、受控目录、单计划锁、报告和重试 |
| [schemas.ts](../../../src/mcp-server/schemas.ts)、[server.ts](../../../src/mcp-server/server.ts) | 两个新增工具的参数校验与独立副作用注解 |
| [p2-smoke.ts](../../../tests/p2-smoke.ts) | 一条真实候选流程、成功重试及副本快照冲突 |

计划工具保存精确基准字节和 float32 新旧值。应用工具重新核对源快照，从基准读取完整 DMX 图，只修改目标 `origin`；保存后重新读取，与内存预期图比较，并要求源图到候选只有一项指定属性差异。复用现有解析、保存、语义快照，没有新增依赖。

层级采用保守白名单：`CMapRootElement.world` 引用的 `CMapWorld` 必须是目标唯一直接父级，类别必须为 `info_player_counterterrorist`，`origin` 必须为已有 `Vector3`。该结构由现有测试图的语义记录确认，实际调用时重新检查；不尝试推断嵌套组或 prefab 语义。

操作目录拒绝符号链接/重定向目录，文件使用新建模式。成功结果先写 `report.tmp` 再更名为 `report.json`。完成计划重试只校验候选并返回历史结果，不重新应用。进程中断留下锁或未完成候选时拒绝继续，要求新计划；本机恶意并发替换文件不属于当前隔离保证。

## 本次最小验证

执行：`npm.cmd run build`（修正可空类型提示后 .NET 构建通过）、`npm.cmd run build:ts`、`npm.cmd run test:p2`。没有运行完整 P1 测试、P0 往返或性能测试。

| 项目 | 实测结果 |
| --- | --- |
| 实体 ID | `010b0255-6113-4737-b746-db2cac39c8ce`，从当前 MCP 查询取得 |
| 局部位置 | `[288, 288, 16]` → `[288, 288, 32]` |
| 修改范围 | 1 项语义差异：该实体的 `origin` |
| 候选重读 | 位置与计划一致 |
| 基准副本 | 哈希等于源图读取前哈希 |
| 重复应用 | 返回同一结果，不创建新候选 |
| 旧快照冲突 | 对 `.local/` 地图副本追加字节后应用被 `MAP_CHANGED` 拒绝 |
| 源图哈希 | 测试前后均为 `7868564EDDD05676E2FAF13251835E8BD44BC2441D850C2AA265F61934F89905` |

产物相对项目根目录：

- 候选：`.local/p2/d8f33079-3f49-4378-a4dc-99c049d93199/candidate.vmap`
- 基准、计划、差异与候选报告：同一操作目录。
- 测试报告：`.local/p2/smoke-lyc0B6/test-report.json`

本次候选尚待用户在 Hammer 打开、核对该出生点局部 Z 为 32 并保存；编译、游戏加载和目标 AI 客户端自然语言验收未执行。后续无需再重复程序测试，先完成这次人工核对，再决定 P2-B 源图替换与恢复。

使用命令及工具参数见 [README](../../../README.md)，学习说明见 [MCP 从查询到受控修改](../../learning/MCP从查询到受控修改.md)。
