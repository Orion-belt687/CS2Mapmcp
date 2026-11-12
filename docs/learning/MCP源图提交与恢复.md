# MCP 源图提交与恢复

更新：2026-10-25。本文对应已实现的 P2-B；前置内容见 [从查询到受控修改](MCP从查询到受控修改.md)，测试证据见 [P2-B 记录](../development/P2/P2-B实现与验证记录.md)。

## 候选与源图是两个不同对象

`map_apply_patch` 仍只生成 `candidate.vmap`。`map_commit_candidate` 才把该候选的字节替换到配置中的源图路径。分开这两个动作，使“只看修改效果”和“正式提交”成为不同的工具调用。

| 文件 | 含义 |
| --- | --- |
| `baseline.vmap` | P2-A 生成计划时的原始字节 |
| `candidate.vmap` | 经语义比较的修改结果 |
| `commit-backup.vmap` | P2-B 实际提交前读取并保存的源图 |
| `restore-backup.vmap` | 恢复前保存的已提交版本 |

基准与提交备份在成功路径上应有相同哈希，但建立时间和职责不同。恢复使用实际提交备份。

## 三个版本条件

提交要求：当前源图哈希 = 计划源哈希；当前候选哈希 = 报告候选哈希；请求中的候选哈希也必须匹配。这防止旧计划覆盖新版地图，或把用户后来另存的候选误当作原验证结果。

恢复要求：当前源图哈希 = 对应提交的结果哈希。它不是“只要传当前哈希就可以覆盖”。如果用户提交后又编辑了地图，恢复会拒绝，因为直接回到旧备份会丢掉这些后续编辑。

成功重试要求源图仍是该操作的结果版本，并核对备份。重试返回原记录，不重新替换文件。恢复后若还想再次应用同一修改，应查询并生成新计划。

## 从 MCP 到文件替换

阅读顺序：[source-writes.ts](../../src/mcp-server/source-writes.ts) → [SourceTransactions.cs](../../src/MapAdapter/SourceTransactions.cs)。

TypeScript 检查项目写入开关、计划归属和候选报告，并以源图实际路径生成锁文件名。不能只按 `planId` 加锁：两份不同计划也可能指向同一张地图。

C# 检查编辑器进程和文件哈希，先写备份，再在源图同目录写替换临时文件。备份用 `Flush(true)` 请求落盘；随后保存操作意图，使用 `File.Replace` 替换文件，最后保存结果记录。没有先清空源文件再逐块写入的步骤。

源图旁的临时文件是为了满足同卷替换要求，不是额外的长期备份。备份与日志仍在 `.local/p2/`。[File.Replace 文档](https://learn.microsoft.com/en-us/dotnet/api/system.io.file.replace?view=net-10.0)描述了该文件替换 API。

`FileShare.Read | FileShare.Delete` 允许其他读取和替换操作，但不允许新的写句柄。这里需要 Delete 共享才能替换当前打开的文件；它并不是对所有外部改动的绝对锁。[FileShare 文档](https://learn.microsoft.com/en-us/dotnet/api/system.io.fileshare?view=net-10.0)列出了各共享标志。

## 为什么还要意图文件

源文件替换成功后，程序可能在写最终报告前退出。因此“没有成功报告”不一定意味着“源图没动”。

`commit-intent.json` / `restore-intent.json` 记录替换前后哈希、备份和临时路径。发现未完成记录时，程序返回 `RECOVERY_REQUIRED`，而不是重新覆盖。当前版本要求先核对源图和备份，不自动猜测应回滚还是继续。

成功文件是 `commit.json` / `restore.json`。源文件和这些 JSON 文件并非一个数据库事务；锁能限制并行调用，不能保证断电时所有文件一起完成。

## 工具声明与实际保护

两个新工具声明 `readOnlyHint: false`、`destructiveHint: true`，因为会替换现有源图，即使它们带备份也不是只读动作。工具注解只是行为描述；配置、快照、路径与进程检查才是执行中的约束。

`sourceWritesEnabled` 是项目开关，默认关闭；`editorClosed` 是本次调用对编辑器状态的声明。模型不能因为 schema 要求 `true` 就凭空填写。程序还会拒绝有 `cs2` 或 `hammer` 进程的操作，当前没有接入 Hammer 未保存状态接口。

## 用现有测试理解恢复

`npm.cmd run test:p2b` 创建一个 `.local/` 地图副本，只把该副本放进测试服务配置。它先制造一次提交冲突，再提交成功；随后制造一次提交后的新编辑，验证恢复拒绝丢弃新编辑，最后在恢复前提满足时还原原始字节。

看懂以下三点，就能区分本阶段的关键机制：为什么恢复前也需要备份；为什么一个新 `planId` 不能绕过同源图锁；为什么只有哈希而没有备份字节不能恢复文件。
