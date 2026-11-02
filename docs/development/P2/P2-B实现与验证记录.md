# P2-B 实现与验证记录

日期：2026-10-25。P2-B 已实现，使用 `.local/` 地图副本完成真实 MCP 提交与恢复测试；真实源图未替换，原 P2-A 候选仍待 Hammer 验收。

## 接口与实现

新增 `map_commit_candidate` 和 `map_restore_backup`。`map_apply_patch` 继续只生成候选，不改变原语义。项目配置新增 `sourceWritesEnabled`，缺省关闭；本次未修改真实项目本机配置。

| 文件 | 内容 |
| --- | --- |
| [source-writes.ts](../../../src/mcp-server/source-writes.ts) | 配置开关、计划/报告/地图绑定、按实际源路径加锁、调用 .NET |
| [SourceTransactions.cs](../../../src/MapAdapter/SourceTransactions.cs) | 编辑器进程检查、备份、同卷临时文件、替换、恢复和操作结果 |
| [schemas.ts](../../../src/mcp-server/schemas.ts)、[server.ts](../../../src/mcp-server/server.ts) | 参数、结果校验及两个工具的非只读/破坏性注解 |
| [p2b-smoke.ts](../../../tests/p2b-smoke.ts) | 副本提交、冲突拒绝、精确恢复和重复调用 |

提交同时绑定计划、原图快照和候选快照。源图或候选变化则拒绝；候选保持原文件，复制其已校验字节用于替换。恢复只接受对应提交的结果版本，并从 `commit-backup.vmap` 恢复；不以 P2-A 基准文件冒充实际提交备份。

源图按规范化实际路径加锁，不同计划不能通过本服务同时写同一文件。还会取得 P2-A 使用的计划锁，避免同计划并行应用。程序拒绝重定向路径，打开源文件时不允许其他写句柄，共享 Delete 以允许替换自身。

完整备份写入并 flush 后，准备源图同目录的临时文件，落盘 `commit-intent.json` / `restore-intent.json`，再次检查进程及源图哈希，再调用 `File.Replace`。成功后核对哈希，并将临时报告更名为最终 `commit.json` / `restore.json`。备份和持久记录都在 `.local/p2/<planId>/`；仅同卷替换临时文件短暂位于源图旁。

API 依据：[Microsoft File.Replace](https://learn.microsoft.com/en-us/dotnet/api/system.io.file.replace?view=net-10.0)、[FileShare](https://learn.microsoft.com/en-us/dotnet/api/system.io.fileshare?view=net-10.0)。文件替换不是多个记录文件的事务；中断可能留下备份、意图或已替换源图但没有最终报告，此时拒绝自动再写。

## 本次验证

命令：`npm.cmd run build`、`npm.cmd run test:p2b`。构建通过；真实 stdio 客户端完成 10 次工具调用，不执行完整 P1/P2-A 回归或游戏编译。

测试源图：`.local/p2/p2b-smoke-LEY6yk/source.vmap`。操作编号：`36a2985c-2b9e-4447-94e2-5463e6a7350e`。

| 检查 | 结果 |
| --- | --- |
| 未开启源图写入 | `SOURCE_WRITES_DISABLED` |
| 提交前源图冲突 | `MAP_CHANGED`，冲突文件保持原样 |
| 候选提交 | 副本变为候选字节，提交备份哈希等于原始哈希 |
| 提交成功重试 | 返回原提交结果 |
| 提交后产生新编辑再恢复 | `MAP_CHANGED`，即使传当前哈希也不丢弃新编辑 |
| 恢复 | 与测试原始文件逐字节一致 |
| 恢复前备份 | 哈希等于已提交候选 |
| 恢复成功重试 | 返回原恢复结果 |
| 真实源图 | 前后哈希相同，未写入 |

原始及恢复后哈希：`7868564EDDD05676E2FAF13251835E8BD44BC2441D850C2AA265F61934F89905`。

提交后的候选哈希：`E0B3B4EB0BF9C43D57DE65773706318F8ACD3EBE4FF7C38C6A6CB343FDE59364`。

测试报告：`.local/p2/p2b-smoke-LEY6yk/test-report.json`；备份、意图和结果位于 `.local/p2/36a2985c-2b9e-4447-94e2-5463e6a7350e/`。

## 使用边界

`editorClosed: true` 需有实际依据；运行时检查采用 `cs2` / `hammer` 进程名，保守阻止游戏运行时提交。这不是 Hammer 未保存状态 API，也不能阻止检查后用户再次启动编辑器。真实操作应保持编辑器关闭直至返回。

`FileShare` 与服务锁覆盖普通写入竞争，不承诺隔离恶意本机进程的目录替换或其他程序的并发重命名。成功记录在源图已经变化后不能当作再次覆盖的授权。

遗留意图、备份但无最终记录时返回 `RECOVERY_REQUIRED`；遗留锁返回 `SOURCE_BUSY`，须核对状态后处理。未做断电/进程强杀故障注入测试，不提供自动恢复中断事务。权限或文件系统不支持替换时失败并保留已有备份，不回退为直接截断源图。

真实源图提交、Hammer 打开保存、地图编译、游戏加载及 AI 客户端自然语言验收本次均未执行。下一步先完成现有候选的 Hammer 核对，再决定是否开启真实项目写入。
