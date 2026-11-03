# P2-C 文本候选、提交与恢复

日期：2026-11-02。首版已实现，新增 4 个 MCP 工具，服务共 **22 个工具**。上一轮 P3 与文档同步已提交为 `00ada25`。本轮只在 `.local/` 自制文件上验证提交/恢复；MG_HACHIMI 只生成演示候选，没有应用到源码或游戏目录。

## Agent 新获得什么能力

| 工具 | 输入 | Agent 得到的结果与效果 |
| --- | --- | --- |
| `text_read` | projectId、fileId；可选 expectedSnapshotId、offset、limit | 获取登记文件原文、字节快照、编码及换行。后续分页必须携带快照，避免依据过期源码修改 |
| `text_create_candidate` | projectId、fileId、snapshotId、edits | 每项 edit 含 oldText/newText；在原快照唯一匹配、拒绝重叠，生成独立候选、Git 差异、planId 和候选哈希；源文件不变 |
| `text_commit_candidate` | projectId、fileId、planId、expectedSourceSnapshotId、candidateSnapshotId、editorClosed=true | 用户明确要求应用候选且开启文本写入后，备份目标并原子替换；源文件变化则拒绝，不能靠传入新哈希绕过旧计划前提 |
| `text_restore_backup` | projectId、fileId、planId、expectedSourceSnapshotId、editorClosed=true | 恢复该次提交前的原始字节，同时备份当前候选。提交后有其他编辑则拒绝，避免撤销时覆盖新工作 |

原来的 P3 工具只能给诊断，地图 P2 工具只能改 CT origin；现在 Agent 可以将源码诊断变成有确切差异、独立产物和恢复依据的文本小修改。对于只能调用 MCP、没有通用文件系统写入权限的客户端，这提供了一个受限修改入口；已有 shell/Git 的 Agent 也可沿用此流程取得一致的目标限制、冲突结果与备份记录。工具不会自己判断补丁是否修好了玩法。

`commit` 在这里表示把候选写到登记文件，**不是 Git commit**。批准 Git 提交不会自动批准修改地图工程；候选生成也不会开启写入。

## 配置和支持范围

项目新增可选字段，缺省 `textFiles=[]`、`textWritesEnabled=false`，与地图 `sourceWritesEnabled` 分开：

```json
{
  "textWritesEnabled": false,
  "textFiles": [
    { "fileId": "main", "path": "scripts/src/main.ts" },
    { "fileId": "hachimi", "path": "scripts/src/hachimi.ts" }
  ]
}
```

这是项目对象的增量片段，不是完整配置。完整结构见 [共享模板](../../../config/projects.hachimi.example.json)。本机 MG_HACHIMI 已登记上述两个文件，文本写入仍关闭；本机配置不纳入 Git。重启 MCP 服务后可通过 `project_inspect` 发现文件 ID 和写入状态。

首版只支持已存在的单个 `.ts`、`.js`、`.cfg`、`.json` 文件。不得登记越界路径、链接路径、`.git`、`.local` 或 `node_modules` 下的目标。不接收任意路径、正则、shell 参数或 Git 命令；不创建/删除源文件，不处理多文件事务、自动合并或完整工程 worktree。

单文件上限 256 KiB；每次 1–16 项替换，单项 oldText/newText 最多 65536 个 UTF-16 单元。位置均在同一原快照上计算，倒序应用；若文本不存在、出现多次、范围重叠或最终无变化，则拒绝生成。空文件插入尚未支持；可通过扩大唯一上下文表达一般插入、删除或替换。

支持严格 UTF-8（可有 BOM）和带 BOM 的 UTF-16LE，保留 BOM、原编码及一致的 CRLF/LF；输入编辑片段统一按 LF 匹配后再编码。单独 CR、混合换行、NUL、无效 Unicode 或未知编码明确拒绝，不静默重新格式化。原文件没有换行时，新增换行采用 LF。

## 与 Git 的实际分工

首版选择“Git 补丁审阅 + 字节候选/备份”路径。调用固定的 `git diff --no-index --no-ext-diff --no-textconv`，不执行用户工程的脚本、过滤器、构建或 Git 索引操作；没有新 npm/NuGet 依赖。Git 不可用、10 秒超时或差异超过 128 KiB 时，候选不发布为可提交状态。

差异文件针对 UTF-8/LF 的 before.txt/after.txt 审阅副本，**不能把它当成可直接应用到原 UTF-16/CRLF 文件的部署命令**。提交使用的是保持原编码的 candidate 文件，并核对其字节哈希。这个选择让未提交工作区内容和非 Git addon 文件也能使用同一流程，不默认从 HEAD 新建 worktree 后忽略未提交内容。分支、历史、合并、Git commit 继续交给 Git。

产物位于 `.local/p2/text/<planId>/`：baseline/candidate 使用源文件扩展名，另存 before.txt、after.txt、changes.patch、plan.json。plan.json 最后发布，失败留下的目录不能提交。所有产物均由 Git 忽略。

## 写入、重试和恢复

Node 校验登记身份、计划、基准/候选/差异哈希，持有按真实源路径生成的锁与计划锁；.NET 复用现有 SourceTransactions 的同卷临时文件 + File.Replace，保存 commit-backup、commit-intent、commit.json，恢复时保存对应 restore 记录。

要求用户确认目标编辑器已关闭，并检查没有 CS2/Hammer 进程；程序不检测 VS Code 的未保存缓冲区。替换前再次核对目标哈希，文件分享模式阻止普通并发写入。只在目标仍符合该次操作结果且备份有效时返回已完成记录；有后续编辑则拒绝重试。恢复依赖持久 commit-backup，不依赖 candidate 是否仍存在。

出现 intent/backup 而没有成功记录或遗留操作锁时，返回 RECOVERY_REQUIRED/SOURCE_BUSY，必须人工核对，不自动猜测恢复。文件观察与路径检查不构成对恶意并发文件系统篡改的绝对保证。

候选结果明确返回 `validation.syntax/build/gameplay = not_run`。当前没有候选自动接入 P3 工程检查、脚本打包、资源编译或游戏部署；这些仍需后续显式验证。单文件事务成功只证明字节替换完成。

## 本轮实际验证

| 检查 | 结果 |
| --- | --- |
| `npm.cmd run build` | .NET 与 TypeScript 通过，0 个 .NET 警告/错误 |
| `npm.cmd run test:p2c` | 30 次真实 MCP 调用通过；全部源写入在 `.local/` 自制文件中 |
| P2-C 正例 | UTF-8 BOM/CRLF 候选和字节精确恢复、UTF-16LE/CRLF 提交/恢复、提交/恢复成功重试；源快照分页和 Git 差异 |
| P2-C 反例 | 默认禁写、旧源快照、候选/差异篡改、重复/缺失/重叠替换、登记 ID 缺失、junction 越界、恢复前后新增编辑、已恢复计划再提交、中断 intent |
| 纯文件/格式检查 | 越界及受限目录配置、非法 UTF-8、混合换行、LF 往返、256 KiB 上限 |
| Git 状态 | HEAD 与暂存索引前后相同；未 stage/commit 目标源码 |
| `npm.cmd run test:p2b` | 共享事务模块兼容验证：10 次原有地图副本调用通过，真实源图哈希未变 |
| `npm.cmd run test:p3cd` | 6 次 API 差异及 3 次关联调用通过，新增配置缺省值未破坏 P3 |

最终组合报告：`.local/p2/text-smoke-bntXpG/report.json`；P2-B 兼容报告：`.local/p2/p2b-smoke-4qGzCJ/test-report.json`。测试入口为 [p2-text-smoke.ts](../../../tests/p2-text-smoke.ts)。

### MG_HACHIMI 演示候选

一次 `text_read` 和一次 `text_create_candidate`，把已审阅的 `main.ts` 边界条件生成候选：

```diff
-        if (index > 0) {
+        if (index >= 0) {
```

预期源码效果：findIndex 命中首项（0）时更新已有曲目，而不是追加重复曲目；尚未运行该分支或验证游戏。原文件 UTF-8/CRLF 保持不变，候选 planId 为 `2124b1ec-ccad-47f0-8229-eea8721a821c`，报告在 `.local/p2/text-demo-20261102/report.json`。没有调用真实工程的 text_commit_candidate，也没有把该小问题当作 debug addon 初始化故障的根因。

实现：[text-files.ts](../../../src/mcp-server/text-files.ts)、[text-candidates.ts](../../../src/mcp-server/text-candidates.ts)、[text-schemas.ts](../../../src/mcp-server/text-schemas.ts)、[SourceTransactions.cs](../../../src/MapAdapter/SourceTransactions.cs)。
