# P2 · 地图与文本候选、写回和恢复

候选绑定计划时读到的源文件版本，先在独立副本上检查。写回和恢复以实际字节哈希及备份为依据。MCP 的 `commit` 表示写回已登记文件，Git 提交是另一步操作。

## 地图流程

1. 读取地图及 `snapshotId`，通过 `map_edit_catalog` 查支持的操作。用 `map_plan_edit` 和 `map_apply_edit` 生成并复读候选。
2. 从旧候选接续时，用它的 `candidatePlanId` 查询，规划时传 `baseCandidatePlanId` 和对应候选快照。旧入口 `map_plan_patch` / `map_apply_patch` 专用于单个 CT 出生点。
3. 需要正式写回时，以 `map_preview_commit` 审阅整条候选链，传其返回的写回计划 ID 调用 `map_commit_candidate`。项目须允许 `sourceWritesEnabled`，关闭编辑器并获得用户授权。
4. `map_restore_backup` 使用该事务的实际备份恢复原字节。源图已有后续改动会拒绝恢复。

`addon_create` 登记的起步图源哈希仍为初始版本时，写回可复用已复读的 `baseline.vmap` 作为事务恢复依据。后续已修改版本仍生成独立写回备份。预览返回相应 `backupPath` 和 `backupMode`。

## 文本流程

| 场景 | 建议顺序 |
| --- | --- |
| 单个文件 | `text_read` → `text_create_candidate` → 审阅差异 → `text_commit_candidate` 或 `text_restore_backup`。 |
| 2–16 个文件 | `text_create_batch` → 审阅成员差异 → `text_check_candidates` → 按需隔离构建 → 经授权用 `text_commit_batch` 写回。恢复用 `text_restore_batch`。 |
| 多文件写回中断 | 核对原文件、备份和事务记录后调用 `text_recover_batch`。存在既非原始也非候选的内容时，整体拒绝。 |

用 `textFiles` 登记目标，`textWritesEnabled` 默认为关。替换片段必须在原快照中唯一匹配，保留支持的原编码及换行。生成的 Git 差异用于审阅，正式写回使用经核验的候选字节。批次可逐文件创建或替换，磁盘上可能短暂出现部分完成的状态。TS/JS 候选检查仅覆盖已登记入口可达的文件；可传 `buildId` 核对静态检查与构建证据。构建参数 `candidatePlanId` 和 `candidateBatchId` 互斥。

## 验收与排查

- `npm.cmd run test:p2`、`test:p2b`、`test:p2c` 和 `test:workflows` 覆盖候选、冲突、哈希篡改、重复调用及中断恢复。先按项目说明构建。
- 写回和恢复会核对计划记录及其地图身份。同名空目录不会挡住有效计划。若同一个 ID 对应两份有效记录，返回 `PLAN_CONFLICT`，需重新生成计划。隔离夹具验证了这两种情况。[候选提升测试](../../../tests/candidate-promotion-smoke.mjs)
- 源文件被进程占用时，写回返回具体占用提示；替换已经进入事务准备阶段时保留 `RECOVERY_REQUIRED`，先核对记录与备份。已用 Windows 文件共享锁复现进程检查通过但文件替换失败，确认源图及基准副本哈希没有变化。[addon 写回测试](../../../tests/addon-creation-smoke.mjs)
- 真实地图曾验证 CT 局部 Z 从 16 调到 32，再按原哈希恢复。Hammer 另存保留目标坐标与 761 个元素的引用关系，重建了部分内部 UUID，并改变了三项编辑器元数据。
- 真实文本工程已验证多文件写回、Rollup 构建以及原字节恢复。静态通过、隔离构建通过和游戏运行是三份证据。
- 遇到 `RECOVERY_REQUIRED` 或 `SOURCE_BUSY`，先核对编辑器、事务记录及备份。实现见 [候选提升](../../../src/mcp-server/candidate-promotion.ts)、[文本候选](../../../src/mcp-server/text-candidates.ts) 和 [文件事务](../../../src/MapAdapter/SourceTransactions.cs)。
