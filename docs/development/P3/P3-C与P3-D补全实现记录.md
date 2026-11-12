# P3-C 与 P3-D 有限静态范围补全

日期：2026-11-02。服务由 17 个工具增至 **18 个**。本轮只实现 P3-C/D；没有开发 P2-C、日志采集/分析、启动器或构建功能，没有修改 Steam 配置及 MG_HACHIMI 工程。

## P3-C：基线结构差异与工程影响

新增只读 `script_api_diff({projectId, beforeBaselineId, afterBaselineId, scriptProjectId?})`。两个 ID 必须来自该项目保存的历史快照；加载时继续验证内容摘要，不接受任意声明路径，不要求当前本机声明仍存在。已有 capture/list/read 保留。

| 返回内容 | 实现方式与边界 |
| --- | --- |
| changes | 对模块、接口/类、成员、重载、参数类型/可选性、返回类型、类型参数、继承、变量、类型别名、枚举和 deprecated 标记进行结构比较，附前后声明行号 |
| textChanged / triviaOnly | 识别文本变化及仅注释/空白变化；deprecated 仍单独形成 metadata 变化，不当作接口删除 |
| unsupported / coverage | 未支持的结构（如重导出、计算成员）单列；支持的类型表达式按 token 规范化，不能证明别名展开后的语义等价或运行兼容性 |
| companionConfig | 分别返回两份配套配置及是否变化；工程影响使用同一套有效检查设置，不把历史配置自动应用到工程 |
| impact | 可选。对同一批已捕获工程输入，使用同一已安装检查器分别替换两份声明，区分 introduced、resolved、unchanged 诊断，并返回变化符号在工程中的可解析引用位置 |

工程影响沿用 P3-B 入口闭包、声明替换、包白名单、路径与大小限制。第一次检查后的内容、缺文件观察、存在性和目录枚举被固定；第二次需要未捕获的输入则拒绝比较，不读取一份新源码后混合结论。缺依赖仍返回 partial；两轮任一诊断已截断则返回 API_DIFF_LIMIT，避免用截断列表计算“新增”。

差异与工程检查共用工作进程互斥、取消和清理机制。差异请求上限 60 秒，请求（两份基线及元数据）和输出分别最多 1 MiB；结构最多 5000 项、变化最多 500 项、工程 API 引用最多 2000 项。超过限制明确报错。快照中的捕获检查器版本保留；checkerVersion 表示本轮实际使用版本。

这完成 P3-C 计划中的有限结构差异和影响定位；没有实现通用 TypeScript 类型等价证明。没有真实更新前后两份基线时，不能把自制样例或同基线比较写成 Valve 更新结论。

## P3-D：句柄与动画链

保留原三个工具，扩展 `script_check_bindings`，规则版本升至 2。

- 字符串支持直接字面量及最多 4 层 const 初始化别名，利用检查器符号区分同名局部变量；let、包装函数、动态拼接仍未解析。
- 增加 `EntFireAtTarget`：支持直接 `FindEntityByName` 或 const 句柄初始化链；接收者必须追溯到配置 API。可把目标、输入和材质组关联到地图与模型声明，不猜运行时实体是否存在。
- Pulse 通过入口的 `m_EntryChunk`、`m_Instructions`、`m_InvokeBindings`、寄存器和常量追踪已验证的直线指令，关联 `SetAnimGraphParam` 的固定目标。支持 GET_CONST、GET_VAR、FindEntity、StringToEntityName、CONVERT_VALUE、SET_VAR、RETURN_VOID 的有限处理；变量保持符号未知，不推断跨入口状态。
- 固定目标 → 地图实体 model → 模型 anim_graph_name → 动画图参数声明，返回每层文件、摘要与来源。目标或参数重名返回 ambiguous，未支持链返回 unresolved，配置根内找不到资源返回 external_unverified。关联总量最多 20000 项，Pulse 动画使用最多 1000 项，达到上限明确拒绝。
- 增加本地样例确认的 modeldoc40；保留 modeldoc41、generic Pulse 与 animgraph19。资源有界读取增加普通文件检查、读取期间变化检测和 UTF-8 失败分类；真实路径同时约束在项目根和资源根内。

D1 保存 I/O/注册、D2 显式 Pulse 入口、D3 显式材质组及有限动画参数链的阶段范围已交付。任意动态数据流、跨入口 Pulse 状态、完整动画执行语义、全资源依赖遍历、VPK/挂载与游戏行为不属于本轮完成声明。

## 实际验证

| 检查 | 实际结果 |
| --- | --- |
| `npm.cmd run build:ts` | 通过；使用已锁定 TypeScript 7.0.2，没有新增依赖 |
| `npm.cmd run test:p3cd` | 自制 API/工程差异与扩展关联组合验收；API 6 次、关联 3 次 MCP 业务调用 |
| `npm.cmd run test:p3d` | 既有 Pulse/材质组组合样例 2 次 MCP 调用通过；原动态示例改用 let，使其继续覆盖真正未解析分支 |
| `npm.cmd run test:p3b` | 20 次工程检查兼容调用通过，超时子进程清理通过 |
| API 样例 | 删除、参数收紧、新增、弃用变化、类型别名/枚举、纯注释变化；准确区分 2 条新增诊断和既有 TS2322，并验证删除成员的原源码引用；缺快照拒绝 |
| 关联样例 | 自制地图覆盖保存 I/O 的目标重名/缺失/通配符、重复注册；动画参数匹配/缺失/重名/变量未知、const 句柄、伪同名 API、缺目标；资源变化后的旧游标拒绝；直接读取验证越界、外部未知、非法 UTF-8 和未知版本 |
| MG_HACHIMI 一次关联 | 90 项：11 script_input resolved、14 saved_io resolved、2 saved_io not_found_in_scope、4 pulse_entry resolved、1 animation_parameter resolved、1 animation_parameter unresolved、25 script_call unresolved、32 script_target unresolved；覆盖仍 partial |
| 真实保存 API 同基线比较 | 复用 `065B6A6A…BB7500F`，变化 0、unsupported 0；验证当前声明格式可解析，不代表真实历史版本无变化 |

MG_HACHIMI 新确认的静态链是 `hachimi.ts:935 → SetProgressBar → Pulse Progress 使用 → progress_bar → models/progress_bar.vmdl → models/progress_bar.vanmgrph:101 → CFloatAnimParameter Progress`。`SetSongItemProgress` 的 `SongItem` 变量未知，保持 unresolved。源工程仍覆盖 15 文件，缺 sha1-uint8array 声明，未安装依赖。

临时证据位于 `.local/p3/completion-20261102/` 及测试输出标明的独立目录；最终组合验收为 `.local/p3/api-diff-smoke-bhSBgi/`、`.local/p3/bindings-extended-Ay994u/`，兼容记录为 `.local/p3/project-smoke-XxVDjQ/`；`.local/p3/api/` 既有历史保留，自制基线使用独立项目 ID。未编译地图或运行游戏。

实现入口：[api-diff.ts](../../../src/mcp-server/api-diff.ts)、[script-project-worker.ts](../../../src/mcp-server/script-project-worker.ts)、[pulse-analysis.ts](../../../src/mcp-server/pulse-analysis.ts)、[script-bindings.ts](../../../src/mcp-server/script-bindings.ts)。

## 2026-11-05：真实声明历史补验

本机更新后的真实声明已捕获，与 10 月 31 日历史快照比较：14 新增、6 弃用标记、1 签名变化，0 删除，结构覆盖 complete。MG_HACHIMI 同捕获输入、同检查器双基线均 0 诊断；9 处变化符号引用均涉及新弃用接口；旧 expectedBaselineId 正确拒绝。当前 BuildID 单独留存，旧 BuildID 未捕获，不反推。具体哈希、版本、引用与调用结果见 [真实更新验收记录](真实API更新与客户端验收-2026-11-05.md)。没有迁移工程或验证新引擎下玩法。
