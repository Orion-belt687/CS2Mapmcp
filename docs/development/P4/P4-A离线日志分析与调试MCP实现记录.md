# P4-A 有限离线日志分析与调试 MCP

日期：2026-11-03。现有服务新增 7 个工具，共 **29 个 MCP 工具**。复用已实现的独立启动/归档代码，没有建立第二套采集服务；原 PowerShell 入口保留。P4-B 构建、实时日志和自动修复均未实现。

## Agent 调用流程

先由用户手动登录 Steam；MCP 不处理账号登录。构建 `npm.cmd run build:ts` 后重启或重新连接原有 stdio MCP 服务。工具发现与实际验收采用真实 SDK 客户端；不会因为代码已注册就自动修改其他 AI 客户端的 MCP 配置。

| 工具 | 参数 | 行为及副作用 |
| --- | --- | --- |
| `debug_preview` | projectId、profileId | 读取登记的目标、固定参数与进程状态，不启动游戏 |
| `debug_launch` | projectId、profileId | 用户要求开始调试时启动该 profile，创建本地会话；不自动运行地图、不改 Steam 持久选项 |
| `debug_status` | projectId、可选 sessionId | 读取本项目会话和进程状态，不读取活动日志正文 |
| `debug_archive` | projectId、sessionId、confirmEnded=true | 调试结束且没有 CS2/Workshop 进程后复制登记来源，保留原日志；已有有效归档可重试 |
| `debug_close` | projectId、sessionId、confirmEnded=true | 关闭不再采集的会话记录，不终止进程或删除文件 |
| `debug_list_sessions` | projectId、可选 limit/after | 分页发现会话及 availableLogs，按 sessionId 升序，不冒充时间排序 |
| `log_analyze` | projectId、sessionId、logId | 校验并分析已归档副本；默认脱敏、有界输出，不写分析副本 |

`project_inspect` 增加 debug profiles、登记的日志 ID 和安装路径来源。典型顺序为：project_inspect → debug_preview → 用户要求后 debug_launch → 用户操作并结束调试 → debug_archive → log_analyze。对已有日志，直接 debug_list_sessions → log_analyze，无需重新启动游戏。

跨项目会话被拒绝；请求不能传任意程序、参数、文件路径、正则或 shell 命令。日志内容不是执行指令，不能触发网络访问或自动修复。`debug_launch` 标记非只读、非幂等；archive/close 标记有写入副作用；list/preview/status/analyze 为只读。

## 安装路径与开源配置

代码不预设安装盘符、Steam 库或用户目录。安装根的选择顺序是：

1. `CS2_GAME_ROOT` 环境变量；
2. `config/debug.local.json` 的 gameRoot；
3. 二者均无值时返回 CS2_GAME_ROOT_NOT_CONFIGURED，不扫描设备或猜测默认目录。

gameRoot 指 CS2 安装中的 **game 目录**。在该根下拼接 bin/win64/cs2.exe、csgo_addons 和相邻 content 目录，是当前支持的 Windows CS2 布局，不是固定安装位置。启动/进程检查当前仅支持 Windows；已有归档的列表和分析不要求安装 CS2，也不依赖当前 gameRoot。

| 设置 | 用途 |
| --- | --- |
| `CS2_MCP_CONFIG` | 原 MCP 项目配置文件，默认 config/projects.local.json |
| `CS2_MCP_DEBUG_CONFIG` | 独立调试配置文件，默认 config/debug.local.json；MCP 与保留的 PowerShell 入口均支持 |
| `CS2_GAME_ROOT` | 可选安装根覆盖，优先于调试配置 gameRoot；也可在项目路径中显式使用 `${CS2_GAME_ROOT}` |
| `MG_HACHIMI_ROOT` | 仅供 MG_HACHIMI 示例的源码根，不是通用 MCP 所必需 |

共享模板 [projects.example.json](../../../config/projects.example.json) 与 [debug.example.json](../../../config/debug.example.json) 使用相互对应的 my_project/my_addon_debug，没有本机盘符或账号。用户复制为 *.local.json 后修改项目/地图名称，并设置实际 gameRoot 或环境变量；普通项目不需要 MG_HACHIMI_ROOT。原多项目示例移到 [projects.hachimi.example.json](../../../config/projects.hachimi.example.json)，其路径同样改为环境变量。

原 MCP 配置只在 rootPath/apiDirectory 支持白名单变量替换：CS2_GAME_ROOT、MG_HACHIMI_ROOT；缺变量明确返回 CONFIG_ENV_NOT_SET，不执行表达式。本机现有绝对路径配置保持兼容、未被重写。PowerShell 不再默认选择 mg_hachimi_debug；未指定 ProfileId 时仅在配置恰好只有一个 profile 时自动选择，多个 profile 必须明确指定。

## 分析范围与数据契约

首版复用已经完成的归档 manifest 作为登记，不新增一套重复的 logSessions。输入仅限 `.local/p4/logs/<sessionId>/archive/<logId>.log`，校验会话项目、archived 状态、固定文件名、登记来源、普通文件、路径无重定向、读取前后文件身份和 SHA-256。不会重新读取 manifest 中记录的游戏原路径；安装目录移走后仍可分析已保存日志。

| 分支 | 实际处理 |
| --- | --- |
| 编码 | UTF-8（可有 BOM）、带 BOM 的 UTF-16LE，均严格解码；无损坏时 decoding.status=complete |
| 少量混合编码 | 对无法按 UTF-8 解码的行，整行替换为固定的 omitted 标记，不参与规则匹配；返回 decoding.status=partial 和原行号。最多 20 行且不超过总行数 5%，否则拒绝整份日志；不猜全文件 GBK/ANSI、不用替换乱码继续匹配 |
| 输入预算 | 复用单文件 8 MiB 限制，最多 100000 行、单行 32 KiB；超限拒绝 |
| 异常链 | 识别 TypeError 等异常及连续 at 堆栈；普通 Error 只有带堆栈时才归为 script_exception，否则归 runtime_error。每项最多展示 20 个堆栈位置 |
| 其他诊断 | 已验证格式的资源加载失败、cfg exec 失败、addon 挂载不一致、驱动初始化失败；build 输入额外识别编译摘要和 warning |
| 聚合与顺序 | 相同类别/脱敏消息/堆栈聚合，保留首次原行号和重复次数；事件按 error → warning → info，再按首次行号排列，避免早期警告挤掉后面的脚本异常 |
| 输出预算 | 最多 50 事件，上下文前后各最多 3 行，每行最多 1000 字符；总 JSON 最多 64 KiB，超出先移除低优先级末项并标记 truncated；保留完整事件与发生次数统计 |
| 无规则命中 | no_recognized_diagnostics，并保留未分类行数；不返回“地图通过” |

默认隐藏已识别的 SteamID、IPv4/IPv6、用户名目录、聊天及密码/token/Authorization 等敏感参数；支持包含空格的用户名目录及 JSON 形式敏感字段。已识别聊天不作为错误来源。自由文本脱敏不能保证零遗漏，分享前仍需审阅；工具不另外上传或默认持久化分析结果。

每项诊断包含 severity、原始 firstLine/lastLine、count、脱敏 message/context、有限堆栈和关联候选；全局包含输入摘要、来源类型、采集时间来源、事件范围未知值、解码覆盖、未分类行数、截断信息、规则版本及不可信内容标识。

源码/资源候选只做与现有配置路径的精确匹配，不访问日志中的新路径/URL。压缩 main.js/main.vjs 的行列保持为日志位置，没有 source map 和产物身份时不反推 TS 行列；已配置路径也只是 configured candidate，不证明当前运行产物与源码一致。更完整的 source map、初始化阶段 profile 和跨日志时间对齐仍待后续扩展。

## 验证结果

| 验收 | 结果 |
| --- | --- |
| `npm.cmd run build:ts` | 通过，无新增依赖 |
| `npm.cmd run test:p4` | 17 次真实 MCP 组合调用通过；自制归档和非默认、带空格的安装目录，CS2_GAME_ROOT 覆盖与项目路径变量展开通过；不执行测试 .exe |
| 规则/脱敏 | JS 异常链/原行号/重复计数、资源/cfg/挂载、build 成功同时有警告、未分类；SteamID、IPv4/IPv6、用户名、聊天、token/Authorization/JSON 密钥隐藏；聊天伪造错误不诊断，不执行日志指令 |
| 边界 | 项目越权、未归档输入、未登记日志、未知 profile、任意启动参数、归档篡改、损坏编码、行数/行长、事件上限；少量混合编码显式跳过；晚出现的错误优先于警告洪泛 |
| `npm.cmd run test:p2c` | 配置加载和工具目录兼容验证：30 次原有文本候选/提交/恢复调用通过 |
| `npm.cmd run test:debug` | 保留的独立入口/归档自制验收通过，4 次模拟成功启动，没有执行真实游戏 |
| 实际只读 MCP | 5 次：本机 debug_preview、debug_status、debug_list_sessions 及两份用户归档的 log_analyze；规则调整后额外定向复查两份分析结果，未启动游戏、未修改原日志 |

用户 298,799 字节归档共 2937 行，检测到第 72 行有少量非 UTF-8 系统文本，显式跳过。识别 50 类聚合事件、145 次发生；输出 35 项事件、64551 bytes，因 64 KiB 限制截断，完整 counts 仍保留。识别到 `_m_0.cfg` 执行失败和随后日志位置的 chart/monitorMaterialGroup TypeError；这支持前次初始化故障假设，但整份日志可能混有历史运行，不能直接归因为同一次初始化或确定唯一根因。启动失败的 128 字节归档识别到 NVIDIA 初始化与 NVAPI_ACCESS_DENIED。地图、脚本和资源均未修改。

验证证据位于 `.local/p4/mcp-real-verification/report.json`，最终自制报告为 `.local/p4/mcp-smoke-gT7EbN/report.json`、`.local/p4/test-QrHzY6/report.json`，P2-C 兼容报告为 `.local/p2/text-smoke-rDKH2L/report.json`。实际环境的进程查询需要执行沙箱外的只读 CIM；查询失败仍按错误返回，不当作无进程。没有为验收再次启动游戏或更改驱动。

本轮覆盖 P4-A1/A2 和有限关联候选；P4-A3 的深度源码映射仍未完成。实现：[debug-tools.ts](../../../src/mcp-server/debug-tools.ts)、[log-analysis.ts](../../../src/mcp-server/log-analysis.ts)、[sessions.ts](../../../src/debug-session/sessions.ts)。
