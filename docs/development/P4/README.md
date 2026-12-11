# P4 · 调试日志与隔离构建

P4 提供两条独立流程。调试会话保存游戏日志，用来分析实际运行。固定构建任务生成可核验的产物，用于之后的部署和试玩。

## 采集和查看日志

1. 在本机配置登记 addon、调试 profile 和启动入口。用 `debug_preview` 查看固定参数和进程状态。获授权后调用 `debug_launch`，用户在 Workshop Tools 中自行打开或运行地图。
2. 用户退出游戏和编辑器后，调用 `debug_archive` 并确认会话结束。无需采集时可用 `debug_close`。原日志留在游戏目录，归档可通过 `debug_list_sessions` 查询。
3. 用 `log_analyze` 读分阶段简报。需要证据时用 `log_search` 传 `diagnosticId` 或字面文本，后续页带 `nextAfterLine`。需要调用栈和按哈希核验的源码位置时，调用 `log_analyze` 并传 `view: "full"`。工具不会把观察到的日志当作完整游戏验收。

命令行入口是 `npm.cmd run debug:preview` 和 `scripts/debug-session.ps1`，从 [调试配置示例](../../../config/debug.example.json) 开始。可显式登记 Steam 启动方式；Steam 请求成功与游戏进程就绪分开判断。

### 日志实测和 NVAPI

MG_HACHIMI 同一份真实归档中，默认分析由 134,118 字节降到 5,737 字节。仍能区分受 `FCVAR` 限制、缺少 `Use` 输出和旧渲染枚举等问题，也可按诊断返回脱敏上下文。

一次 `NVAPI_ACCESS_DENIED` 同时影响普通 CS2 与 Workshop Tools。用户完全退出 Steam 后从桌面重新启动，两个入口均恢复。证据没有确定驱动或权限配置的具体根因；遇到相同现象先检查 Steam 实例与启动环境，再决定是否需要进一步排查。

## 运行固定构建任务

1. 用 `project_inspect` 查已启用的 `taskId`。任务登记可执行文件、固定参数、输入和必需产物，配置是可执行代码。只启用可信任务。[构建配置示例](../../../config/build-tasks.example.json)
2. 调 `build_start` 获取 `buildId`。用 `candidatePlanId` 叠加文本候选，或用 `candidateBatchId` 叠加批次，两者互斥。地图任务用 `mapCandidate: { mapId, planId }` 绑定已发布候选。构建复制所需输入到 `.local/p4/builds/<buildId>/work/`，使用独立 worker。
3. 用 `build_status` 检查状态、退出码、脱敏诊断和产物。成功要求进程成功结束、输入副本保持预期、所有登记产物存在并通过核验。`BUILD_BUSY` 或中断遗留锁需查证据，超时清理只针对本次构建子进程。隔离目录不是操作系统权限沙箱。
4. 需要入图时再部署。试玩包保留及一次回退见 [P8](../P8/README.md)。构建任务不会自行安装依赖、部署或启动游戏。

### 构建实测与开销

已实测 Rollup、文本批次叠加、Valve 材质、VJS 和整图构建。资源类型与挂载仍以本机 SDK 支持为准；例如 `.js` 在某次资源任务中被跳过，Pulse 依赖正确登记的编译类型。

Valve 适配器在 Steam SDK 创建独有的 `mcp_build_*` 暂存目录，成功结束后核对归属与内容再删除。检修站早期四次构建约 63–111 秒，主要时间花在 Valve 编译和光照烘焙。任务 ID 复用配置，每轮仍复制输入并运行编译器，未实现相同输入的构建缓存。可先在候选上攒一批改动，再选定一版编译。

定向检查可运行 `npm.cmd run test:debug`、`test:p4` 或 `test:p4b`。实现入口为 [调试工具](../../../src/mcp-server/tools/debug-tools.ts)、[固定构建](../../../src/mcp-server/build-tools.ts)、[构建 worker](../../../src/mcp-server/build-worker.ts) 和 [Valve 暂存脚本](../../../scripts/compile-valve-staged.mjs)。
