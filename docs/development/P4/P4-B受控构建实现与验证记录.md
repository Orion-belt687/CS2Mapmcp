# P4-B 受控构建实现与验证

日期：2026-11-04。新增 `build_start` / `build_status`，与 P4-A 合计 **31 个工具**。完成固定任务、隔离输入、单文件文本候选叠加、持久 worker、退出码/日志/产物证据；不安装依赖、不部署、不启动游戏。

## 调用与配置

`project_inspect(projectId)` 返回 `buildTasks` 的 taskId、kind 和 enabled。仅调用已审查并启用的任务：

```json
{ "projectId": "my_project", "taskId": "bundle", "candidatePlanId": "<可选 P2-C plan UUID>" }
```

这是 `build_start` 的完整输入范围，不能传 executable、args、环境变量或输出路径。返回 buildId；使用 `build_status({projectId, buildId})` 查询同项目记录。`build_start` 非只读/非幂等，会执行登记的构建代码；`build_status` 只读，并复核已完成的日志和产物哈希。

每个项目 `buildTasks` 最多 32 项。配置入口为 [通用项目模板](../../../config/projects.example.json)，固定任务示例为 [build-tasks.example.json](../../../config/build-tasks.example.json)；将需要的任务放进对应项目的 buildTasks，核对实际文件和目录后再启用。示例默认全部 enabled=false。

| 字段 | 契约 |
| --- | --- |
| taskId / kind | 登记 ID；script_bundle、valve_resource、valve_map 分开登记，不混用构建结论 |
| executable | `node` 使用运行服务的 Node；其余为本机绝对路径。Windows 直接启动 .exe，不执行 .cmd/.bat 或 shell |
| args / versionArgs | 配置内固定参数数组；构建 args 仅替换 `{work}` / `{output}`；路径环境变量沿用 CS2_GAME_ROOT/MG_HACHIMI_ROOT 白名单 |
| inputs | 需要的文件或目录，复制时保留相对结构；应登记构建配置、源码、依赖、package.json 和目标锁文件 |
| workingDirectory | 隔离 work 下的相对目录；默认 `.` |
| outputDirectory / artifacts | work 下输出目录；相对此目录列出必须存在的新产物文件。缺失任意一项都失败 |
| timeoutMs | 100–600000 ms，默认 120000；版本探测另限 5 秒 |
| enabled | 缺省 false；表示维护者已审查任务及可执行构建配置 |

Rollup 示例沿用实际项目的 `rollup -c` 方式；`node_modules` 从目标工程复制，不借用 MCP 的依赖树。不运行 npm install/lifecycle，不更改 package.json 或锁文件。MG_HACHIMI 当前未登记完整构建依赖和锁文件，本轮未安装或升级其依赖；需先在专用工程副本准备并锁定依赖，再登记固定任务。

Valve 示例需要单独准备包含 content/ 与 game/ 的工程副本及正确 gameinfo/挂载数据，不能直接照搬到仅含 addon content 的项目根目录。实际 `resourcecompiler.exe -help` 确认 -i、-game、-nop4、-novpk；没有假设存在任意输出目录选项。输出取决于 Source 2 布局和挂载，必须在隔离副本实测并登记实际路径；没有产物不会因退出码 0 就报告通过。没有自动执行完整光照烘焙或复制 Steam 库。

## 输入、候选与产物身份

每次构建创建 `.local/p4/builds/<buildId>/work/`，排除已有 outputDirectory 内容，避免把旧产物当成新结果。输入必须位于项目根内，拒绝链接/junction、特殊文件、越界和控制目录 `.git` / `.local`；上限 10000 文件、20000 目录项、单文件 16 MiB、总量 256 MiB。复制过程稳定读取，完成后复核源哈希；文件遗漏或变化均不启动构建。

候选仅接受本项目 P2-C planId，复核登记源路径、原快照、候选字节哈希和输入覆盖，只替换 work 中对应文件；原文件不提交、不覆盖。记录 candidateSnapshotId 和有效输入清单。候选尚未自动接入 P3 检查，build passed 不替代静态检查或玩法验收。

record.json 保存任务配置摘要、有效输入清单及其哈希、可执行文件哈希、固定版本探测输出、复制的 package.json 版本、锁文件输入哈希、候选身份、时间、退出码、日志与产物哈希。依赖版本最多列出 1000 项，完整登记输入仍以清单/锁文件哈希为证。`tool.version` 仅在默认 Node --version 探测时填值；其他工具保留 versionProbeOutput，不把 help 文本冒充版本号。

成功要求：进程退出 0、输入副本没有被修改、所有登记产物存在且可稳定读取。产物单个限 256 MiB、总量 256 MiB。失败保留文件与日志供审阅，清空成功产物清单，不执行部署。当前 validation 只设置 build，deployment/gameplay 均 not_run，runtimeIdentity 始终 unknown；没有把磁盘产物身份误当作已加载证明。

## worker、并发和故障

`build_start` 完成准备后派发固定 Node worker，stdio 与 MCP 分开；worker 可跨 MCP 断开/重连继续，状态为 preparing → queued → running → succeeded/failed。相同真实源根/输出目录使用同一持久锁，未完成或留有中断锁时返回 BUILD_BUSY。任务/目录不同不会借用对方记录。

超时或输出超过 8 MiB，仅终止本次创建的构建子进程树；Windows 使用固定系统 taskkill /PID /T /F，非 Windows 使用自建进程组。它不会结束 CS2/Hammer 或任意 PID。停止无法确认时保留 interrupted、terminationConfirmed=false 与锁；worker/服务被强制中止时，查询只报告已持久状态及 worker PID 是否仍可见，不按 PID 存在推断身份，不自动重试/清锁。应人工核对记录、相关进程和产物后再清理中断锁。宿主沙箱禁止 taskkill 时保持此保守行为。

构建配置（例如 Rollup config）是可执行代码。目录副本不是 OS 安全沙箱；已启用任务仍可能显式访问宿主绝对路径、网络或派生进程，需按可信构建代码审查。固定任务必须以前台进程完成工作，不支持逃逸进程或后台 daemon；不会执行日志中要求的命令。环境不注入 Node/npm 选项及 CS2_MCP 配置变量；不承诺清除全部宿主凭据，若工程需更强隔离应使用独立账户/容器。

stdout/stderr 合并捕获，最多 8 MiB；不承诺跨流严格时序，日志在子进程结束后固定并记哈希。build_status 使用 P4-A 的有限规则分析，默认脱敏；损坏编码不影响退出码和失败证据。状态响应最多 64 KiB，最多 50 诊断事件、32 产物摘要、20 依赖摘要，完整清单保存在本地记录；没有提供原始日志上传或任意文件下载工具。

## 验证

构建：`npm.cmd run build:ts`；定向验收：`npm.cmd run test:p4b`。自制固定 Node 任务实际执行 TypeScript 类型擦除，验证异步状态、MCP 重连、输出互斥、文本候选叠加与源文件不变、非零退出、缺文件/依赖、输入副本被修改、超时及孙进程终止、日志超限、三种任务 kind、产物/日志篡改、越界/junction 拒绝。

首轮沙箱内 taskkill 被 Windows 拒绝，正确保留 interrupted 与锁；沙箱外验收通过，报告 `.local/p4/builds/test-YDeSTo/report.json`（88 次 SDK 调用，含轮询，次数随调度变化）。P4-A 回归 21 次通过，报告 `.local/p4/mcp-smoke-5lm58t/report.json`。本机 resourcecompiler -help 只作参数核对，未编译真实 Valve 地图/资源，未运行 Rollup 工程，也未部署或启动游戏；三类 kind 的自动验收使用同一自制 Node fixture，不冒称为 Valve 编译成功。

实现：[build-tools.ts](../../../src/mcp-server/build-tools.ts)、[build-worker.ts](../../../src/mcp-server/build-worker.ts)、[build-storage.ts](../../../src/mcp-server/build-storage.ts)、[build-schemas.ts](../../../src/mcp-server/build-schemas.ts)。

## 2026-11-04：真实编译与多文件候选补验

本节更新上文首轮自制验收的边界。真实 Rollup 生成 main.vjs/source map 成功；多文件候选批次隔离构建成功，text_check_candidates 可核对同候选/项目输入与产物，游戏证据独立。新增 candidateBatchId 与 candidatePlanId 互斥。最终 test:p4b 105 次 SDK 调用通过（含轮询，次数随调度变化），报告 .local/p4/builds/test-SXXx2r/report.json。

直接在 SDK content 根外调用本机 RC 曾出现路径拆分失败。可选适配器 [compile-valve-staged.mjs](../../../scripts/compile-valve-staged.mjs)将固定输入复制到配置游戏安装的 content/csgo_addons/mcp_build_<随机ID>，调用本机 resourcecompiler，-outroot 保持在隔离构建目录，规范化随机 addon 输出层级。最终仅在规范路径、owner token、完整文件集合及哈希一致时删除本次独有暂存目录；外部改动则保留。强制中止可能遗留目录，须核对所有权和内容后人工清理。

使用 [模板](../../../config/build-tasks.example.json)的 resource 项前，将适配器复制到登记工程 tools/compile.mjs，准备实际 materials/example.vmat，设置 CS2_GAME_ROOT（指向 game），审查 --allow-sdk-stage 后才启用任务。它需要在 SDK content 写入唯一暂存目录，不修改已有 addon；SDK 依赖挂载来自实际安装，不能视为完全自包含构建。地图模板仍是待适配示意，未取得 MCP 整图构建正例。

本机 vmat 真实编译 4 compiled/0 failed，VJS 1 compiled/0 failed；.js 在该任务中被跳过，不能当作脚本资源编译成功。Pulse 缺 CompileKV3 类型登记，经用户单独批准临时登记后编译成功，立即恢复全局 SDK 文件；通用适配器不自动登记，仅可用 --expected-assettypes-sha 核对审查过的类型表。过程与游戏反馈见 [运行记录](../MG_HACHIMI/真实闭环验收与临时部署恢复-2026-11-04.md)。

最终适配器补全暂存文件集合核对后，再次真实材质构建成功：`cab879a9-76e1-4019-be55-ef0813e8b852`，`materials/probe.vmat_c` 3,444 bytes；构建结束无 `mcp_build_*` 遗留目录。记录 `.local/closeout/material-final-status.json`，不提交该产物。
