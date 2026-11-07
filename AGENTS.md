# 项目协作约定

默认简体中文，代码、命令、路径和 API 名称保留原文；当前任务的明确要求优先。

## 中文写作

- 高信息密度、证据优先，开头直接给出发现、数字、机制或结果。允许复杂推理，重视机制与商业价值。
- 事实尽量在一句内交代时间、主体、行为、规模和来源；有依据的结论直接陈述，不补造缺失信息。
- 用“披露、实测、估算、预测、在……条件下”等措辞表达证据等级；只保留影响判断的口径、条件及因果混淆说明，通常交代一次。
- 保留因果机制、变量关系、新分类和约束分析。推论须增加新信息，如可检验预测、市场约束、成本收益或商业影响，不强加意义。
- 删除工作自评、重复解释、过度免责声明、空泛意义和重复总结。事实已清楚时，不再解释读者“不应该怎样理解”。
- 不把每份证据展开成“背景—材料—含义—限制—意义”。按实际问题组织章节，不为完整性添加引言、过渡和小结。
- 多对象、多指标比较用表格，删除重复章节及表后逐行复述。默认不用教程式讲解和假设案例；必要举例优先实际企业、产品、合同、价格或项目文件。
- 关键外部事实就近附来源，计算保留必要口径、公式和单位。信息不足时指出具体缺口，不降低证据标准。
- 删除测试：删掉一段后，读者对事实、数字、机制、因果、条件和结论的理解不变，就删除。重点检查“这说明、值得注意的是、因此、不过、需要强调的是”开头的段落，保留真实推论，删除铺垫和复述。

## 环境与路径

环境基线：2026-10-17。

- 硬件：R9-7940HX；16 GB RAM；RTX 4070 Laptop，8 GB 显存。
- 系统：Windows 64 位，PowerShell。
- 工具：Node.js 24.16.0；npm 11.13.0（`npm.cmd`）；.NET SDK 9.0.200 / 10.0.300；Git 2.50.1.windows.1；VS Code（`code.cmd`）。
- 项目：`C:\AProgramminglang\CS2Mapmcp`（2026-10-22 当前工作目录）。
- CS2：`C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive`。下表路径均相对此目录。

| 对象 | 路径 |
| --- | --- |
| Hammer | `game\bin\win64\tools\hammer.dll`，通过 Steam Workshop Tools 启动 |
| 编译 / 转换工具 | `game\bin\win64` 下的 `resourcecompiler.exe`、`dmxconvert.exe` |
| 测试地图 | `content\csgo_addons\mcp_lab\maps\mcp_lab.vmap` |
| 脚本参考目录 | `content\csgo_addons\cs_script_demo\maps\scripts`，含 `point_script.d.ts`、`tsconfig.json`、`hello.js` |

## 项目状态与资料

目标：本地 CS2 addon 诊断与受控修改 MCP，关联地图实体、脚本、资源和验证证据，支持有依据的小修改及恢复。现有已实现范围以下方阶段记录为准。

Git 仓库已建立。P0 .NET CLI 工程位于 `src/MapAdapter`，使用 .NET SDK 10.0.300、KeyValues2 1.0.0（锁文件固定）；输出及依赖缓存均在 `.local/`。2026-10-18 实测 VMAP 40：761 个元素、69 个实体、6 项前缀属性，往返比较 16,013 项记录零差异，源文件 SHA-256 不变。2026-10-19 用户确认候选副本可在 Hammer 打开和保存，P0 最小验收完成；副本未重复编译或运行游戏。

P1 程序已实现：CLI 新增 summary/find/get，`src/mcp-server` 提供四个只读 stdio MCP 工具。2026-10-19 构建及真实 SDK 客户端 smoke 通过，26 次业务调用，当前地图 761 个元素、69 个实体、16 个 CT 出生点，源地图哈希不变；目标 AI 客户端的自然语言验收尚未完成。运行 `npm.cmd run build`、`npm.cmd test`；客户端直接启动 `.local/dist/src/mcp-server/server.js`，配置使用 `config/projects.local.json`。SDK 1.32.1、Zod 4.6.7、TypeScript 7.0.2、@types/node 24.19.2，npm 锁文件固定（本次 registry 超时，使用 npmmirror 下载）。记录见 `docs/development/P1/P1实现与验证记录.md`，学习入口见 `docs/learning/从P1代码理解只读MCP.md`。

KeyValues2 1.0.0 会丢掉元素数组中的 null 项，程序保存前拒绝此类输入；仅允许 binary 9 / vmap 40 候选往返。实体坐标为局部坐标。P0 实测记录见 `docs/development/P0/P0实现与实验记录.md`。

P2-A 已于 2026-10-23 实现：`map_plan_patch`、`map_apply_patch` 只修改 root.world 直接 CT 子实体的局部 origin，生成 `.local/p2/<planId>/` 独立候选，不覆盖源图。`npm.cmd run test:p2` 最小流程通过：Z 16→32，仅 1 项预期语义差异，源图哈希不变，重试及旧快照拒绝通过。候选待 Hammer 打开核对；源图替换和恢复由 P2-B 的独立工具负责。记录见 `docs/development/P2/P2-A实现与验证记录.md`，学习入口为 `docs/learning/MCP从查询到受控修改.md`。日常检查按用户要求保持最小范围，只确认实际输出，遇到具体错误再定向排查。

P2-B 已于 2026-10-25 实现：`map_commit_candidate` / `map_restore_backup`，项目 `sourceWritesEnabled` 缺省 false，本次未开启真实项目写入。`npm.cmd run test:p2b` 在 `.local/` 副本上通过 10 次 MCP 调用：提交与恢复、两类冲突拒绝、备份与成功重试；真实源图未变。使用源路径锁、CS2/Hammer 进程检查、替换前备份和同卷临时文件替换；持久备份和日志仍在 `.local/p2/`。中断记录须人工核对，不自动恢复；真实地图与 Hammer 验收仍待完成。详见 `docs/development/P2/P2-B实现与验证记录.md`、`docs/learning/MCP源图提交与恢复.md`。

P3-A 已于 2026-10-29 实现：`script_api_lookup` / `script_check` 查询本机声明并检查单个已登记 JS 文件，返回来源行列、API 基线与静态诊断。`npm.cmd run build:ts`、`npm.cmd run test:p3` 通过，12 次真实 MCP 调用；正确样例和本机 `hello.js` 通过，不存在接口定位为 TS2339 第 2 行第 10 列，输入哈希未变。当时共十个工具。本机配置新增可选 `scripts` 和 `cs_script_demo/hello` 示例；源图写入仍关闭。TypeScript 7.0.2 改为运行依赖，使用锁定版本的 `unstable/async`、`unstable/ast`，升级需核对接口。仅单文件静态检查，无历史 API 快照、版本差异或游戏执行验证。记录见 `docs/development/P3/P3-A实现与验证记录.md`；P2 Hammer 验收仍待完成。

2026-10-22 Luna 最小 MCP 输出复查：761 个元素、69 个实体、16 个 CT 出生点。发现 Windows 下 adapter 中文编码不匹配，已在 `Program.cs` 固定无 BOM UTF-8 输出并复查正常；Node 继续按 UTF-8 解码，不依赖终端代码页。

命令（项目根目录）：`dotnet restore src/MapAdapter/MapAdapter.csproj --locked-mode` 首次还原；`./scripts/p0.ps1 inspect` 只读摘要；`./scripts/p0.ps1 roundtrip` 生成新副本并比较；`./scripts/p0.ps1 self-test` 单个图结构回归样例。脚本使用 `.local/dotnet-home`，普通命令不自动联网还原。实际命令与配置说明见 `README.md`。

文档按用途存放，按需读取相关章节，不默认重读全文；根目录保留 `AGENTS.md` 与项目入口文件。

- `docs/learning/`：教程、概念解释、学习笔记；现有 `MCP技术详解与CS2项目实践.md`。
- `docs/development/`：规划、设计、实现、实验与验收记录；现有 `CS2地图编辑MCP总体规划.md`、`P0前置检查与准备清单.md`。
- 新文档按主要用途归类，跨类内容通过相对链接引用，不复制；移动文档时同步更新链接。
- `docs/development/MG_HACHIMI/`：该音游地图的实践计划、原图解析、问题分析与 MCP 完善方案、Workshop Tools 手动导入指南。原仓库为 `C:\AProgramminglang\Sourse\MG_HACHIMI\mg_hachimi`；2026-10-29 本地 main 与 fork 默认分支同为 `e149702d1ccb99c4b6caac1b3de384eca807a87d`，Git 未报告本地改动。Steam 下同名 addon 的源目录内容不完整对应仓库，不能默认等同于实际游玩版本；当前仅完成只读调查，未修复。

2026-10-29 规划融合：`docs/development/planning/CS2地图编辑MCP总体规划.md` 更新为 v0.2，融合 MG_HACHIMI 需求；v0.1 保留于 archive 目录，路径为 `CS2地图编辑MCP总体规划-v0.1历史.md`。P3-B 调整为工程级 TS/JS 检查，原拟 P3-B 的 API 快照差异移至 P3-C，P3-D 为有限实体/资源关联检查，细节见 `docs/development/P3/P3剩余能力与实施计划.md`。只读 I/O/资源查询、P2-C 文本候选、P4 日志与构建为相邻阶段补强，当时均未实现，现阶段进展见下方 P3-D 记录；地图故障根因仍需运行证据，不因规划更新视为已修复。

## 信息维护

- P3-B 已于 2026-10-29 实现：`script_check_project` 只读检查登记的 TS/JS 入口及依赖闭包，本机声明替换旧声明，报告诊断、覆盖、输入摘要与版本。P3-B 交付时共十一个工具。`npm.cmd run build:ts`、`npm.cmd run test:p3b` 通过，20 次真实 MCP 业务调用及自动超时子进程清理通过。MG_HACHIMI/main 已登记，首次实测覆盖 15 文件，因 `musics.ts:1:28` 缺少 `sha1-uint8array` 声明返回 incomplete，未安装依赖或修改目标工程。失败沿用 MCP isError；不执行脚本、不构建、不验证游戏行为。实现与实际边界见 `docs/development/P3/P3-B实现与验证记录.md`；设计见 `docs/development/P3/P3-B工程级脚本检查实现设计.md`。此为 P3-B 交付时状态；P3-C/D 当前实现与边界见下方 2026-11-02 记录。
- 已知信息直接复用；仅在更新、报错、缺失、冲突或需要实时值时定向核查，不重复扫描设备、Steam 库和软件。上述硬件配置替代旧文档中的“未确认”。
- 新确认的路径、版本、有效命令、兼容性和故障解法及时回写，替换过时条目；日志与实验细节存到对应文档，不记录凭据。
- 区分候选方案、实际实现和已验证结果。选用依赖及编译参数时核对对应官方资料或本机帮助，锁定版本；工程建立后补充实际启动、构建和测试命令。

## 开发与验证

- 每轮新增、修改或删除代码后，完成必要验证，整理本轮提交范围、验证结果与拟用提交信息，并主动请求用户批准一次 Git 提交；获批后再提交，不能只报告完成而遗漏提交请求。用户已明确授权的提交直接执行，不重复询问。
- 仅新增或修改文档时，无需主动请求提交批准；用户明确要求提交文档时直接执行。代码与文档混合改动按代码改动规则处理。提交前核对差异，不夹带无关改动，不提交本机配置、凭据或 `.local/` 产物。
- 围绕当前阶段完成最小可验收结果，避免提前建设无关系统。保留用户修改；常规、可逆且已授权的操作直接完成，目标歧义或超出授权时再询问。
- 实验副本、备份、日志和编译产物放 `.local/`（Git 忽略）；测试源样例放 `tests/`，锁文件及共享配置模板纳入版本管理，本机配置用 `config/*.local.json`。源地图作为基准；先生成副本和差异，替换原文件前备份、检查路径与哈希及 Hammer 编辑状态。
- 保留完整 DMX 数据图、未知属性、引用、ID 和未修改结构；不从实体摘要重建地图，不用正则全局替换。识别编码及格式版本，未知版本只读或拒绝写入。
- 地图脚本以本机声明与示例为准，区分 Node.js 与游戏运行环境。MCP `stdout` 仅用于协议，日志写 `stderr`；捕获子进程输出，校验参数、路径、退出码和超时。
- 使用 PowerShell 语法并引用含空格路径，文件操作优先 `-LiteralPath`，程序调用优先参数数组。
- 地图验证检查解析、数据保留、往返语义一致及 Hammer 打开保存；按改动需要执行编译、加载和玩法验证，分别记录结果。无新问题不重复编译或做全面性能测试。
- 文档修改只检查内容、结构与链接。失败围绕日志和最小复现定位；交付报告改动、文件、实际验证和影响使用的剩余问题，未验证项只说明一次。

## 2026-10-31：P3-C 轻量版已交付

新增 `script_api_capture`、`script_api_list`、`script_api_read`，保存、列出和读取本机 API 历史快照；当前共十四个工具。构建及 5 次最小 MCP 调用通过。完整结构差异与工程影响分析仍待实现。快照位于 `.local/p3/api/`，清理实验产物时保留该目录。接口、存储与验收见 [P3-C 轻量版实现记录](docs/development/P3/P3-C轻量版实现记录.md)。

## 2026-10-31：P3-D 首版

新增 `map_get_connections`、`script_check_bindings`、`asset_inspect_declarations`，当前十七个工具。MG_HACHIMI 实测 27 条保存 I/O、11 个脚本输入注册、4 处 Pulse 入口关联；材质组与动画参数声明查询通过。自动关联仅覆盖直接字面量调用，动态目标/对象句柄及完整动画链仍未解析；总体覆盖 partial。共 9 次定向 MCP 调用，未运行游戏或地图回归。配置与示例见 [P3-D 实现与能力示例](docs/development/P3/P3-D实现与能力示例.md)。

## 2026-10-31：地图补充审阅与文档归档

仅文档改动。两次只读 MCP 调用复核 MG_HACHIMI：工程检查 15 文件、缺 sha1-uint8array 声明仍 incomplete；关联 76 项（29 resolved、2 not_found_in_scope、45 unresolved）。新增时间偏移截断、连击存档字段、回合与声音生命周期、变速判定编号等源码审阅，未修图或运行游戏。报告见 [补充问题审阅](docs/development/MG_HACHIMI/补充问题审阅-2026-10-31.md)。原 cfg 和脚本使用 0–6 共七个轨道编号，后续不要直接按六轨修改。

开发文档分入 planning、P0、P1、P2、P3、archive；地图专题保留 MG_HACHIMI，教程保留 learning。统一入口为 [文档导航](docs/README.md)，移动时更新相对链接；本轮保留全部 `.local/p3/api/` 快照。

## 2026-11-01：debug addon 现场反馈

用户确认运行 mg_hachimi_debug，Hammer 日志 46 compiled、0 failed，六类玩法/显示均失效。定向只读核查：content 有谱面 cfg 和 Pulse 源，game 有 main.vjs_c 和选曲模型，但未找到谱面 cfg 与对应 Pulse 编译文件；地图 VPK 50 条目录项也无 cfg/Pulse。其他挂载来源及运行日志未核实。源码确认空 charts 会在 HachimiGame 构造器的 updateText 读取 music.chart 时异常，导致新实例无法赋值；这是待运行日志确认的共同故障路径。优先恢复初始化与部署，再修偏移/成绩；未改地图或资源。详见 [补充问题审阅](docs/development/MG_HACHIMI/补充问题审阅-2026-10-31.md)。


## 2026-11-01：P4-A 离线日志规划

总体规划更新为 v0.3，§5.4 明确下一批 P4-A：用户结束 Workshop 调试后导入静态副本，拟新增 log_analyze，只接受登记日志 ID，有限诊断、默认脱敏、无实时 tail/注入/内存读写/控制台命令执行。输入约定 `.local/p4/logs/<sessionId>/`；尚未实现或修改本机配置。学习文档见 [CS2 日志与只读 MCP](docs/learning/CS2日志与只读MCP.md)。官方说明 -condebug 输出 console.log；本机候选日志路径当次未找到，Workshop 启动链实际落盘路径待一次采集确认。声明提供 Console.Log，Instance.Msg 仍在但 deprecated，不据此判定已删除。

## 2026-11-02：P3-C/D 补全与设计同步

新增 script_api_diff，当前 18 个工具；支持保存基线的有限结构差异、同捕获工程输入/同检查器的双基线诊断及变化符号引用位置。P3-D 增加 const 字符串/FindEntityByName 句柄和固定目标 Pulse → 模型 → 动画参数链，支持 modeldoc40。MG_HACHIMI 只读实测 90 项，进度条动画参数链 resolved；SongItem 可变状态仍 unresolved，15 文件工程仍缺 sha1-uint8array 声明。详情与验证见 [P3 补全记录](docs/development/P3/P3-C与P3-D补全实现记录.md)；不把有限阶段完成解释为全部动态分析或游戏验收完成。

本轮前三项只改文档：同步当前状态；P2-C 拟优先复用 Git worktree/补丁，MCP 保留身份/快照/边界/验证保护；日志采集拟采用独立调试入口的一次性参数，Workshop 参数传递和落盘仍待实测。P2-C、启动器、log_analyze 与受控构建未实现，未改 Steam 配置、源地图或 MG_HACHIMI 工程。下一批回到 P4-A；见 [设计决策](docs/development/planning/P2-C与Git及日志采集设计决策.md)。

## 2026-11-02：P2-C 首版

上一轮已提交为 00ada25。本轮新增 text_read、text_create_candidate、text_commit_candidate、text_restore_backup，当前共 22 个工具。项目 textFiles 登记 TS/JS/cfg/json 文件，textWritesEnabled 默认 false，与地图写入独立；本机及模板 MG_HACHIMI 登记 main/hachimi，均未开启真实文本写入。只支持已存在的单文件精确替换，保留 UTF-8/UTF-16LE BOM、CRLF/LF，拒绝混合换行和越界/链接；在 .local/p2/text 保存候选、Git no-index 审阅差异、备份及操作记录，复用 .NET 原子替换。Git diff 针对 UTF-8/LF 审阅副本，不能直接当成原编码部署补丁；不创建 worktree、不改索引或自动 Git commit。

构建、30 次 P2-C MCP 调用、10 次 P2-B 兼容及 P3-C/D 组合验收通过。MG_HACHIMI main.ts 的 index > 0 → >= 0 只生成演示候选，未写回；syntax/build/gameplay 均 not_run。尚无候选自动接入 P3、构建部署或多文件事务。接口、报告与边界见 [P2-C 实现记录](docs/development/P2/P2-C文本候选实现与验证记录.md)。

## 2026-11-02：独立调试入口与显式日志归档

新增本地脚本 scripts/debug-session.ps1：preview/launch/status/archive/close，配置为 config/debug.local.json（模板 debug.example.json）。固定启动 game/bin/win64/cs2.exe，参数 -tools -addon <登记名> -condebug，不改 Steam 持久选项，不自动运行/编译地图，不提供终止进程功能。归档要求显式 ConfirmEnded 与 CS2/Hammer/csgocfg 进程均停止；只复制登记来源，保留原字节，在 .local/p4/logs/<sessionId>/archive 保存日志与 manifest，已有日志标记可能混有历史运行，不自动裁剪或清空。单文件 8 MiB，拒绝链接/越界、变化和重复覆盖；中断锁须人工核对。

TS 构建与自制 test:debug 通过。真实启动进程收到参数，game/csgo/console.log 新建 128 bytes；CS2 报 NVAPI_ACCESS_DENIED，未进入工具界面。外部进程检查仍发现本轮失败进程，归档正确拒绝；开发验收核对身份后定向清理该测试 PID，再归档错误日志通过。未改驱动、源码或资源，正常工具界面与地图加载仍待用户桌面验收。过程见 [实现记录](docs/development/P4/独立调试入口与日志归档实现记录.md)。没有实现 P4-A、没有新增 MCP 工具，仍为 22 个。Windows PowerShell 5.1 辅助脚本使用 ASCII 源码并仅为子进程设置 ExecutionPolicy Bypass，不修改持久策略；Codex 执行沙箱无法查询 CIM 时需沙箱外运行，不能把查询失败视为无进程。

## 2026-11-03：用户正常调试与日志归档正例

用户在登录 Steam 后成功进入 mg_hachimi_debug 地图并编辑 maodie_ball。4 次只读 MCP 调用确认 debug 源图同 ID 80963ca7-d85b-42ed-843e-4cb5518b3acd 的 scales 约 3.252664，仓库参考为 1；只证明已保存源图差异，不代替编译/玩法验证。临时只读配置位于 .local/hachimi/scale-check-anCKND，常用 MCP 仍指原仓库，查询用户编辑时先确认实际目标。

会话 25b62c83-af2a-4429-8802-5f7c564316fc 的日志从启动前 15,712 bytes 更新为 298,799 bytes；确认 CS2/Workshop 均停止后归档通过，原文件/副本/清单 SHA-256 一致，原日志保留，会话 archived，活动标记释放。旧日志整份保存且标记可能含历史运行，未提供 build/manual_console 因而跳过。正常用户桌面启动与日志归档已有正例；早前 agent 环境的 NVAPI 错误不推定为用户桌面故障。详情见 [入口与归档实现记录](docs/development/P4/独立调试入口与日志归档实现记录.md) 末尾。无 P4-A 代码，本轮无代码改动。

## 2026-11-03：P4-A 有限离线诊断与调试 MCP

独立入口/归档代码已接入 MCP，新增 debug_preview、debug_launch、debug_status、debug_archive、debug_close、debug_list_sessions、log_analyze，共 29 个工具。安装根优先 CS2_GAME_ROOT，其次本机 debug 配置 gameRoot；CS2_MCP_DEBUG_CONFIG 指定配置文件。代码/PowerShell 不再默认 addon 或盘符，主配置 rootPath/apiDirectory 支持 CS2_GAME_ROOT/MG_HACHIMI_ROOT 白名单变量；通用模板与 MG_HACHIMI 示例分开，本机配置不改不提交。

分析只接受项目已归档 manifest 登记的日志 ID，校验归属/文件名/哈希、路径及输入限制；无活动日志读取或指令执行。有限诊断、重复计数、默认脱敏、50 事件/64 KiB，错误优先于警告；原行号保留，少量非法 UTF-8 行明确跳过并 partial，超过 20 行或 5% 拒绝。缺 source map 不反推 TS 行列，阶段 profile/深度关联及 P4-B 仍未实现。用户 298799 字节归档识别到 cfg exec 失败和 chart/monitorMaterialGroup TypeError；第 72 行跳过，可能混有历史运行，不据此确认唯一根因或自动修图。

构建、17 次自制 MCP 组合调用、保留 CLI 自制验收以及 5 次实际只读 MCP 调用通过。未重新启动游戏；实际预览/状态可用，活动会话为空。接口、配置、证据和限制见 [P4-A 实现记录](docs/development/P4/P4-A离线日志分析与调试MCP实现记录.md)。此前“22 个工具/仅 CLI/未实现 P4-A”均为对应日期的历史状态。

## 2026-11-04：P4-A3 阶段与源码关联补齐

log_analyze 增加可选 profileId，项目 logProfiles 登记固定阶段标记和带 SHA-256 的本地产物/source map/源码；工具仍为 29 个。project_inspect 可发现日志 profile，analysisProfileId 可关联已有 P3-D 登记。阶段返回 observed/not_observed、次数、首末原行号及首次观察行序，聊天和损坏行不参与匹配；不自动插入日志、不从缺失标记判断失败，不对混合历史运行作因果推断。

source map 仅支持无 sourceRoot/sections 的普通 v3，材料必须位于项目根内、非链接，单文件 8 MiB/总计 16 MiB，mappings 256 KiB。精确日志路径匹配及全部登记哈希一致才返回源位置候选；拒绝上一行回退、越界坐标和嵌入源码不符。文件缺失、过期或格式错误保留基础诊断并返回 unavailable。运行版本仍未知，不把本地哈希一致当作游戏已加载证明；P4-B 构建/运行身份仍未实现。

构建与 test:p4 通过，21 次 SDK MCP 调用及定向关联边界检查；报告 .local/p4/mcp-smoke-oeFa0S/report.json。没有启动游戏、修改本机配置或目标工程；实际 MG_HACHIMI 的 source map 未登记，不推算历史异常 TS 位置。P4-A 有限离线范围已补齐，接口与限制见 [P4-A 实现记录](docs/development/P4/P4-A离线日志分析与调试MCP实现记录.md)。

## 2026-11-04：P4-B 固定构建与剩余清单

新增 build_start/build_status，当前 31 个工具。项目 buildTasks 固定配置 executable/args/inputs/output/artifacts，默认禁用；不接受调用者传命令。复制登记输入到 .local/p4/builds/<buildId>/work 后派发持久 worker；记录输入/配置/工具/依赖/锁文件及候选、退出码、日志和新产物哈希。支持本项目 P2-C 文本候选叠加，不写回源文件、不安装依赖、不部署、不启动游戏。相同源根/输出目标互斥；超时/输出超限仅清理自建子进程树，不能确认则 interrupted 并保留锁。

TS 构建、P4-B 自制 Node 类型擦除任务和 MCP 重连/互斥/候选/失败/超时孙进程/篡改/越界验证通过；Windows 沙箱拒绝 taskkill 时保持保守中断，沙箱外验收通过。P4-A 21 次兼容调用通过。没有准备 MG_HACHIMI 锁定依赖、运行真实 Rollup 或 Valve 编译；resourcecompiler -help 仅核对本机参数。部署/游戏加载身份仍未知。接口与报告见 [P4-B 记录](docs/development/P4/P4-B受控构建实现与验证记录.md)，当前未完成事项见 [剩余清单](docs/development/planning/剩余工作与验收清单-2026-11-04.md)。P4-A/P4-B 由用户明确授权合并一次 Git 提交。

## 2026-11-06：P5-A 连接参数候选

新增 `map_plan_edit` / `map_apply_edit`，共 38 个工具。首版按地图快照、来源与连接 UUID 修改已有按钮到脚本的 `overrideParam`，核对两个回调的静态注册，仅交付独立候选。5 次隔离 MCP 调用验证单字段差异、旧值与快照拒绝。Hammer 另存、地图编译及按键 A/B 标记待验。接口与复验命令见 [P5-A 实施记录](docs/development/P5/P5-A连接参数候选实现记录.md)。

## 2026-11-06：P5-B 脚本挂载候选

`map_plan_edit` / `map_apply_edit` 支持 `set_script_asset`，沿用现有 38 个工具。mcp_lab 已登记原脚本 lab_io 和带独立日志标记的 lab_io_alt，6 次定向 SDK 调用通过，重读候选仅改 `cs_script`；Hammer 另存与新标记待验。接口、资源配置及验收入口见 [P5-B 实现记录](docs/development/P5/P5-B更换实体脚本实现记录.md)。
