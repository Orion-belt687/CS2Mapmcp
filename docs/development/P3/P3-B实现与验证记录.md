# P3-B 实现与验证记录

日期：2026-10-29（本地时间）。P3-B 已实现只读工具 `script_check_project`，当前共十一个 MCP 工具。它检查一个登记的 TS/JS 入口及实际依赖闭包，以本机 CS2 声明替换工程旧声明，返回原源码诊断、覆盖范围、版本和输入摘要。设计依据见 [实现设计](P3-B工程级脚本检查实现设计.md)。

## 实现范围

| 功能 | 实际行为 |
| --- | --- |
| 工程登记 | `scripts.projects` 登记入口、源码根、tsconfig、替换声明、补充声明和允许包；调用方只传 ID 和可选 API 基线 |
| 多文件检查 | TS/JS 相对导入、JSONC、项目内相对 extends、源码内直接/单通配 paths；配置的 exclude 不阻止入口实际导入文件 |
| 声明隔离 | 本机 `point_script.d.ts` 在内存中注入；已登记旧声明变成空模块，不读取旧字节；其他文件重声明 `cs_script/point_script` 时拒绝 |
| 包依赖 | 只读允许包的 package.json 和声明；支持已验证的 exports/types 分支及项目内自定义包目录；缺包返回 incomplete |
| 环境与版本 | 锁定 TypeScript 7.0.2，strict、ES2022、noEmit、checkJs；禁用隐式 Node/DOM 类型；报告原选项与有效选项差异、项目声明版本、安装版本与锁文件信息 |
| 诊断 | 原始文件和 1 起始行列；API 候选需有本机声明符号来源证据；普通 TS2339 不自动归为 API 更新 |
| 输入绑定 | 本次实际读取的文件内容缓存、SHA-256、字节数；inputSnapshotId 包含输入、有效选项、工程设置、API 基线和检查器版本 |
| 资源与进程 | 独立工作进程承载 native API；默认 30 秒；并发仅一个；超时通过持有的子进程句柄终止并确认清理 |

单文件 1 MiB、捕获输入合计 16 MiB/512 文件、配置继承 8 层、目录枚举 4096 项、输出 1 MiB。编译器标准库仅从锁定编译器目录读取，单独约束，不计入项目输入清单。诊断最多展示 100 项，保留实际总数；展示截断不会改变已完成的覆盖状态。

`passed` 只表示所列入口闭包在有效配置下无编译器错误。缺依赖、未登记的环境声明或动态导入不能完整解析时，返回 `incomplete` 并保留已有诊断；类型抑制文件列入 `suppressedFiles`，`any` 仍遵循 TypeScript 语义。TSX/JSX、源码 MTS/CTS、JSON 模块、包形式 extends、非空 types/typeRoots、工程引用和构建插件不属于本批支持范围。

## 调用与代码

执行 `npm.cmd run build:ts`，重启 MCP 服务后调用：

```json
{
  "name": "script_check_project",
  "arguments": { "projectId": "mg_hachimi", "scriptProjectId": "main" }
}
```

本机与共享配置已登记 MG_HACHIMI；其他电脑需调整共享模板中的绝对根目录和 API 目录。`project_inspect` 返回 `scriptProjects` 及 `check_project` 能力。

| 文件 | 职责 |
| --- | --- |
| [script-project-schemas.ts](../../../src/mcp-server/script-project-schemas.ts) | 工程配置、参数及结果 schema |
| [script-project-fs.ts](../../../src/mcp-server/script-project-fs.ts) | 受控文件系统、缓存、预算、包路径映射 |
| [script-project-worker.ts](../../../src/mcp-server/script-project-worker.ts) | 配置解析、编译程序、诊断和覆盖汇总 |
| [script-projects.ts](../../../src/mcp-server/script-projects.ts) | 请求编排、并发控制、截止时间与输出限制 |
| [script-compiler.ts](../../../src/mcp-server/script-compiler.ts) | 工作进程内持有 native 编译器子进程句柄，响应清理请求 |
| [tests/p3-project-smoke.ts](../../../tests/p3-project-smoke.ts) | 真实 stdio MCP 验证和超时子进程验收 |

P3-A 的基线函数在原 `scripts.ts` 中导出复用，基线 ID 算法及旧工具接口未变；没有为小型共享函数另建模块。native API 使用锁定版本的 `unstable/async` 和 `unstable/ast`，升级时需重新核对接口与进程启动方式。

## 结果契约与设计落地差异

正常分析返回 `executionStatus: completed`，`verdict` 为 `passed`、`errors_found` 或 `incomplete`。依赖覆盖缺口优先于错误数判定 verdict。配置、路径、资源上限、超时和编译进程失败沿用项目已有 MCP `isError: true` 与 `{status: error, operation, code, message}`，不构造缺少输入的正常检查报告，也不返回 passed。

这比设计中的建议状态表更窄：本批未增加 `blocked/failed/not_checked` 正常结果变体，读取上限与超时不返回部分编译结果。调用方应先检查 MCP `isError`，再读取 verdict。清理已确认时超时码为 `SCRIPT_CHECK_TIMEOUT`；未收到完整清理确认时为 `SCRIPT_CLEANUP_FAILED`，不能据此声称所有子进程已停止。

输入语义为 `captured_inputs`：文件首次读取后在本次检查复用，单文件读取前后检查大小和修改时间；它不是多文件原子磁盘快照，也不证明游戏加载的是这些文件。工具返回结构化报告，不持久化 API 历史或完整源码快照；本次实验报告由测试客户端保存到 `.local/p3/`。

## 验证

`npm.cmd run build:ts` 与 `npm.cmd run test:p3b` 通过。验收通过真实 stdio SDK 客户端发起 20 次业务调用，另外检查工具发现、声明配置校验及超时子进程清理。

| 场景 | 观察结果 |
| --- | --- |
| 两个 TS 文件与一个 JS 文件 | passed，覆盖 3 文件；JSONC/extends/paths 生效，exclude 的被导入文件仍检查，源码顶层异常未执行，入口哈希一致 |
| 旧声明与虚构方法 | TS2339 定位 helper.ts 第 2 行；API 候选带本机声明来源；旧声明字节不进入输入清单 |
| 同名模块追加声明 | API_DECLARATION_CONFLICT |
| 缺包与允许包 | 缺包 incomplete；自制包声明解析通过，其 JS 入口未执行 |
| Node/DOM、动态导入、未登记 ambient | 不引入宿主类型；报告诊断及覆盖缺口 |
| 相对导入和 junction 越界 | PATH_NOT_ALLOWED |
| 配置循环/越界、旧基线、过大文件 | 对应稳定错误码，无通过结论 |
| 120 条类型诊断 | 总数 120，展示 100，截断标记 true，覆盖仍完整，verdict 为 errors_found |
| 同时两次调用 | 一个返回 SCRIPT_CHECK_BUSY |
| P3-A 兼容 | 查询基线 ID 相同，单 JS 正确/错误样例分别 passed/failed |
| 超时清理 | 1.5 秒测试截止时间触发取消；自制编译子进程已终止，总收尾小于 6 秒，无外部干预 |

早期超时测试发现仅依赖 Windows taskkill 会受进程权限限制；已改为工作进程持有其创建的子进程句柄，并通过 IPC 确认清理。早期人工清理后的结果不作为验收证据。最终自动验收报告见 `.local/p3/project-smoke-4AACtx/test-report.json`，包含自定义包目录与声明路径约束复验；此前标准包目录完整验收见 `.local/p3/project-smoke-dIiRGl/test-report.json`。

## MG_HACHIMI 实际结果

2026-10-29 对 `C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi` 运行一次只读 MCP 工程检查。入口为 `scripts/src/main.ts`，实际覆盖 15 文件，结果 `incomplete`，1 条诊断：

| 代码 | 来源位置 | 内容 |
| --- | --- | --- |
| TS2307 | scripts/src/musics.ts:1:28 | 无法解析 sha1-uint8array 或其类型声明 |

工程登记的包根 `node_modules/sha1-uint8array` 当前不可用；项目声明依赖范围为 `^0.10.7`、TypeScript 为 `^5.9.2`，本次检查器为 7.0.2。目标工程未发现已安装 TypeScript 元数据或四种常见锁文件。本机 API 声明取自 `cs_script_demo/maps/scripts/point_script.d.ts`，工程的 `scripts/src/types/point_script.d.ts` 已在检查视图中替换。

原始结果：`.local/p3/hachimi-check-KjfrcS/report.json`。覆盖缺口存在时，其他位置没有报告错误不能证明相关调用正确。若继续完善该工程的检查条件，需准备匹配项目依赖的类型声明，再复查；本批未安装或改动该工程依赖。

本次没有修改 MG_HACHIMI 源码或地图，没有执行 Rollup、游戏资源编译、Hammer 或游戏运行验证，源图写入保持关闭。API 历史与影响分析进入 P3-C；实体/资源关联进入 P3-D；四类玩法故障尚未通过运行证据验证或修复。
