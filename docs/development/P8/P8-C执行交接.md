# P8-C 执行交接：修订一次，再试玩一次

**交付物是一份能回答“第二版解决了第一次试玩的哪个问题”的记录。** 用户负责 Git 提交和进图操作。执行智能体负责候选、构建、部署、退出后的归档与对照。在同一台机器的 `C:\AProgramminglang\CS2Mapmcp`、`dev` 分支接手。`.local/` 中保留了第一次试玩的构建与日志，单独克隆仓库只会拿到文档和源码。

## 第一次试玩已经证明了什么

展厅为 `projectId=mcp_lab`、`mapId=p7b_light_hall`。用户用 Hammer Run 进入展厅，亲眼看到按 E 后生成小鸡，地面黑字中能辨认出 P8 和斜线。完整标牌设计为 `P8-A1 / LIGHT HALL / mwkchtfl`，用户未逐字确认末尾短码。

旧会话 `02ca5e97-5f36-42d5-9e7e-d529badac441` 的归档在 `.local/p4/logs/<sessionId>/archive/console.log`。第 619 行记录 Hammer 加载展厅，第 690–693 行记录 Workshop 因 JS 依赖 CRC 不同而重新编译脚本，第 822–823 行记录旧脚本 `[p7c] SpawnChicken returned 1` 和按钮被按下。正式分析结果为 `boundary_missing`。这是可以直接复测的**版本识别问题**。用户没有要求移动标牌，也没有报告刷鸡失效。[第一次试玩记录](P8-B展厅试玩.md)

## 建议执行的一轮

1. **确定只比较一件事。** 默认以“同一展厅按一次 E，新脚本在本轮留下可归属的回调，玩家仍看到新增小鸡”为判据。如果用户另指定可见变化，例如把提示牌移到按钮旁，先记下原位置、目标位置和同一观察点，以该反馈作为本轮判据。只读核对 `git status --short --branch`、`project_inspect` 和 `build_status`。当前展厅地图构建 ID 为 `33a1ae3d-3179-4959-86df-a9c0c2fb7dcc`；只改脚本时可直接复用。旧部署和旧会话 ID 仅用作基线。
2. **准备第二版及轮次标记。** 用 `text_read` 读取 `fileId=p7c_chicken`，以当前快照调用 `text_create_candidate`，再用 `text_check_candidates` 检查 `scriptProjectId=p7c_chicken`。选择新的脚本短码和独有的 `P8B_RUN_...`。一个低操作量方案是在本轮第一次按钮回调里单独打印轮次编号，再打印 `[p8b:<脚本短码>] SpawnChicken returned <数量>`；后续按键继续打印回调，避免重复边界。若采用此方案，先让分析器接受真实的 `[cs_script] P8B_RUN_...` 单独输出行，用旧成功行、错误短码和重复按键覆盖定向测试。每次重新试玩都要区分轮次。当前实现对边界行接受裸编号和 `[Console]` 前缀。[分析器](../../../src/mcp-server/playtest-log.ts) · [定向用例](../../../tests/p8-playtest-log.ts)
3. **对齐 Workshop 使用的源码。** 上次只安装候选 `.vjs_c`，引擎从 `content/csgo_addons/mcp_lab/maps/scripts/p7c_chicken.js` 重新编译，覆盖了 `game/csgo_addons/mcp_lab/maps/scripts/p7c_chicken.vjs_c`。本轮要让可见源码与脚本构建输入来自同一候选，并记录两个哈希。可在用户同意临时写入后，使用已有 `text_commit_candidate` 和备份恢复流程；核实实际编辑器状态和项目写入配置。如果使用独立测试 addon，先核对其地图、脚本映射及调试 profile。单独重新部署同一份脚本包不能解决已实测的 CRC 问题。
4. **构建并部署。** 脚本尚为候选时用 `build_start(taskId=p8_hall_script,candidatePlanId=...)`；若候选已经写入登记源码，以当前源码启动任务，并核对构建输入哈希等于刚才的候选哈希。仅在地图也变更时用 `map_summary → map_find_entities → map_plan_edit → map_apply_edit`，复读候选后用 `p8_hall_map` 和 `mapCandidate` 构建。用 `build_status` 取得成功记录。以两份 buildId 调用 `deploy_preview`，检查目标 VPK 和外置脚本，再用**新** deploymentId 调用 `deploy_apply`；记录 `readyToLoad` 和两项哈希。[A1 构建调用](P8-A1展厅候选构建验收.md) · [A2 部署和恢复](P8-A2展厅部署与恢复验收.md)
5. **把一次操作交给用户。** 用 `debug_preview`、`debug_launch` 登记 `p8_hall_playtest` 和新 sessionId。请用户沿已成功的 Hammer Run 入口打开展厅，到相同按钮前按一次 E，反馈标牌实际所见和有没有新增小鸡；如本轮改标牌，再问目标位置能否读清。硬件加载可能较慢，等用户确认退出后归档。记录 Hammer 是否触发重编译；若改了地图，尤其要核对 Run 实际使用的 VMAP/VPK 版本。
6. **用证据判定，再收尾。** 用 `debug_archive(confirmEnded=true)`、`log_analyze(logId=console,playtest={boundary,scriptVersion})` 取得归档边界、回调行号、实际短码和返回数量。再读 game addon 的两个文件核对哈希。报告分别填写“玩家看到什么”“运行脚本是哪版”“回调返回多少”“反馈是否解决”。缺失、版本不符、返回零按实际结果保留。若触发重编译，记录原因和新哈希。按与用户约定的最终状态保留试玩版，或退出后用本轮 `deploy_restore` 及相应源码备份恢复，逐项检查冲突。旧部署恢复到它自己的基线，新部署恢复到本轮预览时的状态，两者可能不同。

在本目录新建本轮验收记录，以第一轮和第二轮为两列，填写用户反馈、实际改动、map/script buildId、deploymentId、sessionId、标牌观察、脚本短码、回调行号与数量、可见结果和最终文件状态。复用的地图显式记为同一 buildId。只改文档时检查内容与链接；修改分析器时运行 `npm.cmd run build:ts` 和 `node .local/dist/tests/p8-playtest-log.js`。提交由用户处理。
