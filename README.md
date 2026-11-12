# CS2Mapmcp

本地 CS2 addon 诊断与受控修改 MCP 项目，目标是关联地图、脚本、资源及验证证据，支持有依据的小修改。统一定位与路线见 [总体规划](docs/development/planning/CS2地图编辑MCP总体规划.md)。

P0–P4 已交付 **36 个 MCP 工具**。地图与文本写入分别默认关闭。P1 原生客户端查询、P2 候选 Hammer 保存和 P3-C 真实 API 对比均已于 11 月 5 日验收。P5 当前规划聚焦 Valve 官方实体节点。各文档用途见[文档导航](docs/README.md)，验证结果见[收尾清单](docs/development/planning/剩余工作与验收清单-2026-11-04.md)。

2026-10-18 实测 `mcp_lab.vmap`：761 个 DMX 元素、69 个实体、6 项前缀属性；往返比较 16,013 项记录，差异 0，源文件未变。2026-10-19 用户确认副本在 Hammer 打开和保存成功。

## 运行

在 PowerShell 中进入项目根目录。依赖固定为 .NET SDK 10.0.300、KeyValues2 1.0.0，锁文件包含传递依赖和内容哈希。

首次准备或换电脑时执行：

```powershell
$env:DOTNET_CLI_HOME = Join-Path (Get-Location) '.local\dotnet-home'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
dotnet restore 'src\MapAdapter\MapAdapter.csproj' --locked-mode
if (!(Test-Path -LiteralPath 'config\p0.local.json')) {
    Copy-Item -LiteralPath 'config\p0.example.json' -Destination 'config\p0.local.json'
}
```

本机已完成还原和配置。按需要运行一个命令：

```powershell
# 读取地图，输出 JSON，不写入地图
.\scripts\p0.ps1 inspect

# 保存独立候选副本并比较，每次使用新的目录
.\scripts\p0.ps1 roundtrip

# 开发用：单个自制图结构样例和已知依赖限制检查
.\scripts\p0.ps1 self-test
```

`config/p0.local.json` 保存本机源地图路径，Git 忽略；共享模板为 [p0.example.json](config/p0.example.json)。普通命令不进行依赖下载。退出码：0 为当前命令通过，1 为异常，2 为比较/检查失败；roundtrip 退出 0 仍需人工验收副本。

## P1 只读 MCP

首次安装 Node 依赖（固定版本见 `package-lock.json`）：

```powershell
npm.cmd ci --cache .local/npm-cache
if (!(Test-Path -LiteralPath config/projects.local.json)) {
    Copy-Item -LiteralPath config/projects.example.json -Destination config/projects.local.json
}
npm.cmd run build
npm.cmd test
```

本次安装因官方 registry 连接超时使用 npmmirror；锁文件包含镜像下载地址及完整性哈希，未更改全局 npm 配置。

`npm.cmd run build` 使用本机已还原的 .NET 依赖，并编译 TypeScript；`npm.cmd test` 通过真实 stdio MCP 调用读取 `mcp_lab`，只在 `.local/p1/` 修改测试副本并写报告。换机器时先完成上文的 .NET restore，调整本机项目配置。

客户端使用以下启动字段；具体外层格式由客户端决定。直接启动 Node，避免 npm 的命令提示污染协议 stdout：

```json
{
  "command": "node",
  "args": ["C:/AProgramminglang/CS2Mapmcp/.local/dist/src/mcp-server/server.js"],
  "env": {
    "CS2_MCP_CONFIG": "C:/AProgramminglang/CS2Mapmcp/config/projects.local.json"
  }
}
```

启动环境的 PATH 必须能找到 `node` 和 `dotnet`。服务根据自身文件位置定位仓库，不依赖客户端工作目录。手动启动可运行 `node .local/dist/src/mcp-server/server.js`，它将等待 stdin 上的 MCP 消息，不显示交互提示符。

| 工具 | 参数与结果 |
| --- | --- |
| `project_inspect` | `projectId`；返回配置的地图 ID、adapter 状态和只读范围 |
| `map_summary` | `projectId`、`mapId`；返回 SHA-256 快照、格式和统计 |
| `map_find_entities` | 项目/地图，可选 `className`、`targetName`、`limit`、`cursor`；精确匹配、ID 排序，默认 20、最多 50 |
| `map_get_entity` | 项目/地图、`entityId`、`snapshotId`；返回局部位置、朝向、直接父级和带类型属性 |

本机默认项目和地图 ID 都为 `mcp_lab`。CT 类别为 `info_player_counterterrorist`。详情必须使用查询结果的快照；翻页须保持筛选条件和 `limit`。地图变化返回 `MAP_CHANGED`，重新查询后再读取。属性中的 float 是 IEEE754 十六进制位模式，常用坐标和朝向另有数值数组。

每次 adapter 调用启动已构建的 .NET 程序；单次超时 15 秒，stdout/stderr 合计限制 4 MiB。历史查询验证见 [P1 实现与验证记录](docs/development/P1/P1实现与验证记录.md)。

## P2-A 修改候选

更新后执行 `npm.cmd run build`，重新启动 MCP 服务即可发现新增工具。最小验证命令为 `npm.cmd run test:p2`：生成一个真实候选，并在 `.local/` 副本上检查旧快照冲突；不运行完整 P1 测试。

| 工具 | 参数 | 行为 |
| --- | --- | --- |
| `map_plan_patch` | 项目/地图、`entityId`、`snapshotId`、`coordinateSpace: "local"`、`newOrigin: [x,y,z]` | 返回 `planId` 和新旧位置，保存基准与计划 |
| `map_apply_patch` | 项目/地图、`planId` | 生成并验证独立候选，返回候选路径、快照及实际差异 |

先用查询工具取得当前实体 ID 和快照，再生成计划；申请的坐标会转换为 float32，预览返回实际存储值。仅允许 `root.world` 的直接 CT 子实体，嵌套组、prefab、其他类别与朝向修改暂不支持。应用时只接受已有 `planId`，不接受新的位置或任意路径。

每次操作保存到 `.local/p2/<planId>/`：`plan.json`、`baseline.vmap`、`candidate.vmap`、`semantic-diff.json`、`report.json`。成功计划重试会检查候选哈希后返回原记录；未完成操作保留 `failure.json` 或锁文件时应生成新计划，不自动覆盖已有文件。完成记录中的 `sourceUnchanged` 表示生成候选时的检查结果。

P2 首版的程序验证见 [P2-A 实现与验证记录](docs/development/P2/P2-A实现与验证记录.md)。2026-11-04 已补真实地图提交/恢复及用户 Hammer 位置核对，证据和仍待验收项见 [收尾记录](docs/development/P2/候选验证与多文件事务收尾记录.md)。

## P2-B 提交与恢复

运行 `npm.cmd run build` 后重启 MCP 服务。最小测试为 `npm.cmd run test:p2b`，仅将真实地图复制到 `.local/p2/`，再对副本做提交、备份和恢复；真实地图不进入该测试服务的配置。

需要实际提交时，在 `config/projects.local.json` 对应项目中设置 `"sourceWritesEnabled": true`，然后重启服务。省略此字段等价于 `false`。本次实现没有打开真实项目的写入开关；`project_inspect` 会返回该开关的当前状态。

| 工具 | 参数 | 结果 |
| --- | --- | --- |
| `map_commit_candidate` | 项目/地图、`planId`、`expectedSourceSnapshotId`、`candidateSnapshotId`、`editorClosed: true` | 核对原图与候选，保存 `commit-backup.vmap`，替换源图，返回 `committed` |
| `map_restore_backup` | 项目/地图、`planId`、`expectedSourceSnapshotId`、`editorClosed: true` | 仅撤销对应提交；先保存 `restore-backup.vmap`，恢复原始字节，返回 `restored` |

提交使用 P2-A 生成结果中的候选哈希和源快照；恢复使用提交结果的 `afterSnapshotId`。`editorClosed` 是调用方对编辑器状态的声明，不能由模型无依据填入。程序还会检查是否有 `cs2` 或 `hammer` 进程；即便只是游戏在运行也会拒绝，不自动关闭程序。

如果源图有后续编辑，恢复返回 `MAP_CHANGED`，即使传入新的当前哈希也不会强行恢复。不要删除后续编辑来绕过冲突，应另行决定保留或合并方式。成功重试只在源图仍处于该操作结果版本时返回历史记录。

备份、操作意图与结果均存于 `.local/p2/<planId>/`。为满足同卷替换要求，源图旁会短暂创建 `.mcp-<planId>-commit.tmp` 或 `-restore.tmp`；正常结束后不保留。程序中断后若出现 `RECOVERY_REQUIRED` 或遗留锁，先核对源图、意图和备份，不自动删记录或继续覆盖。实现与测试边界见 [P2-B 实现与验证记录](docs/development/P2/P2-B实现与验证记录.md)。

## P3-A 脚本 API 查询与检查

执行 `npm.cmd run build:ts` 后重启 MCP 服务；`npm.cmd run test:p3` 运行本阶段验证。本机配置和共享模板已加入 `scripts`：`apiDirectory` 指向包含 `point_script.d.ts`、`tsconfig.json` 的本机目录；`files` 使用 `{ "scriptId": "hello", "path": "hello.js" }` 登记脚本，路径相对于该项目的 `rootPath`，不能越界。

| 工具 | 参数 | 返回 |
| --- | --- | --- |
| `script_api_lookup` | `projectId`、`query`、可选 `limit`（默认 20，最多 50） | 声明签名、注释、原始文件行列、API 基线 |
| `script_check` | `projectId`、`scriptId`、可选 `expectedBaselineId` | `passed` / `failed`、诊断代码和文件行列、脚本哈希、API 基线 |

可以查询 `projectId: "mcp_lab"`、`query: "Instance.OnActivate"`；示例检查使用 `projectId: "cs_script_demo"`、`scriptId: "hello"`。`mcp_lab` 当前登记的脚本为空，添加实际脚本时更新其 `scripts.files`。未配置 `scripts` 的旧项目仍能使用地图工具；`project_inspect` 返回脚本配置状态与已登记 ID。

查询按名称忽略大小写匹配，优先完整名称，再做子串匹配；支持 `Instance.OnActivate` 这样的导出变量别名，不展开继承成员。基线包含声明和配套配置的路径、SHA-256、采集时间和 TypeScript 版本；`baselineId` 由两份输入文件哈希组合计算。将查询基线传给检查工具后，基线变化返回 `API_BASELINE_CHANGED`。本阶段每次读取当前基线，不保存历史声明快照或比较版本差异。

检查使用锁定的 TypeScript 7.0.2，本机配置限已验证的 `strict: true`、`target: "es2022"`、`checkJs: true`、`noEmit: true`；配套 JSON 配置出现其他选项时拒绝并要求核对。检查器只提供目标文件、本机声明和编译器标准库，默认 `types: []`、`lib: ["es2022"]`，不自动引入 Node.js / DOM 类型；项目其他文件及包导入不加载。单文件限制 1 MiB，检查等待上限 15 秒，诊断最多返回 100 项并标注截断。

`passed` 仅表示该输入快照的静态检查无错误；不执行脚本，不证明挂载、资源编译或游戏行为正确，类型抑制指令和 `any` 仍遵循 TypeScript 语义。实际结果见 [P3-A 实现与验证记录](docs/development/P3/P3-A实现与验证记录.md)。

## P3-B 工程级脚本检查

执行 `npm.cmd run build:ts` 后重启 MCP 服务；`npm.cmd run test:p3b` 运行本阶段最小验证。

| 工具 | 参数 | 返回 |
| --- | --- | --- |
| `script_check_project` | `projectId`、`scriptProjectId`、可选 `expectedBaselineId` | `passed` / `errors_found` / `incomplete`、原文件诊断、覆盖范围、API 基线、输入摘要和版本 |

本机已登记 `projectId: "mg_hachimi"`、`scriptProjectId: "main"`，入口 `scripts/src/main.ts`。配置位于 `scripts.projects`，字段与 MG_HACHIMI 完整示例见 [专项模板](config/projects.hachimi.example.json)；所有工程内路径相对于项目 rootPath。`replacedApiDeclarations` 登记被本机 API 取代的旧 .d.ts；`ambientDeclarations` 登记额外环境声明；`allowedPackages` 限定可读包及目录，不自动下载依赖。

检查仅覆盖入口实际依赖闭包，支持 TS/JS、JSONC、相对 extends、源码内 paths、允许包声明；固定 strict/ES2022/noEmit，报告有效设置与原配置差异。配置越界、不支持的设置、输入超限或超时使用 MCP `isError` 和错误码；缺依赖返回正常的 `incomplete` 报告。单次上限 30 秒，同一服务只接受一个工程检查，展示最多 100 条诊断并保留总数。

2026-10-29 的 MG_HACHIMI 实测覆盖 15 文件，因 `musics.ts:1:28` 缺少 `sha1-uint8array` 声明而返回 incomplete。未执行目标源码、安装依赖或修改地图。实现、验收及限制见 [P3-B 实现与验证记录](docs/development/P3/P3-B实现与验证记录.md)。

## 文件与范围

| 路径 | 用途 |
| --- | --- |
| [src/MapAdapter](src/MapAdapter) | .NET CLI、DMX 读取、摘要、语义比较与往返 |
| [tests/fixtures/graph.vmap](tests/fixtures/graph.vmap) | 自制小样例：循环引用、共享引用、数组与未知属性 |
| `.local/p0/<运行编号>/` | 基准字节副本、候选地图、语义快照、差异与报告 |
| `.local/bin/`、`.local/obj/`、`.local/packages/` | 构建产物、中间文件、依赖缓存，均 Git 忽略 |

P0/P2-A 只生成 `.local/` 文件；P2-B 在项目明确开启写入后才替换源图，并保存备份。候选往返限 `binary 9 / vmap 40`；包含 `null` 元素数组的输入拒绝保存，因为 KeyValues2 1.0.0 的二进制写入会丢失这类空项。实体坐标目前为局部坐标。

## 文档

- [P3-B 实现与验证记录](docs/development/P3/P3-B实现与验证记录.md)：工程检查实现、20 次 MCP 验收、MG_HACHIMI 结果及使用边界。
- [P3-B 工程级脚本检查实现设计](docs/development/P3/P3-B工程级脚本检查实现设计.md)：实施前设计；实际落地差异见实现记录。
- [P3 剩余能力与实施计划](docs/development/P3/P3剩余能力与实施计划.md)：P3-B 工程检查、P3-C API 快照差异、P3-D 实体/资源关联检查，以及各批次验收。
- [MG_HACHIMI 地图实践资料](docs/development/MG_HACHIMI/README.md)：原图解析、GitHub fork 比较、音游故障分析、MCP 完善方案和 Workshop Tools 导入指南。
- [P3-A 实现与验证记录](docs/development/P3/P3-A实现与验证记录.md)：本机 API 基线、查询、单文件检查与验证边界。
- [P2-B 实现与验证记录](docs/development/P2/P2-B实现与验证记录.md)：源图提交、备份恢复、冲突及中断处理边界。
- [MCP 源图提交与恢复](docs/learning/MCP源图提交与恢复.md)：源图锁、文件替换、版本约束与恢复语义。
- [P2 单实体修改与候选副本计划](docs/development/P2/P2单实体修改与候选副本计划.md)：P2 历史设计、批次拆分和最小验收。
- [MCP 从查询到受控修改](docs/learning/MCP从查询到受控修改.md)：快照、计划 ID、完整图修改、工具副作用与重试。
- [P1 接入与文件调整计划](docs/development/P1/P1接入与文件调整计划.md)：只读工具范围、需要调整的代码及验收方式。
- [从 P1 代码理解只读 MCP](docs/learning/从P1代码理解只读MCP.md)：代码阅读顺序、参数校验、子进程、快照分页及练习。
- [P0 实现与实验记录](docs/development/P0/P0实现与实验记录.md)：结果、依赖限制、产物与 Hammer 验收步骤。
- [从 P0 代码理解 CS2 地图 MCP](docs/learning/从P0代码理解CS2地图MCP.md)：结合真实文件讲解实现与后续 MCP 接入。
- [总体规划](docs/development/planning/CS2地图编辑MCP总体规划.md)。

## 第三方依赖

DMX 读写基于 [Datamodel.NET / KeyValues2](https://github.com/ValveResourceFormat/Datamodel.NET)，MIT，Copyright © 2013 Tom Edwards and ValveResourceFormat contributors。[1.0.0 包](https://www.nuget.org/packages/KeyValues2/1.0.0)对应仓库提交 `08cf5c4af764824e29828dabfe8c2cc30fa71305`。发布包含其二进制的产品时须附带相应许可与版权声明。测试源样例为本项目自制，用户地图与本机依赖缓存不纳入仓库。

## 2026-10-31：P3-C 轻量版已交付

新增 `script_api_capture`、`script_api_list`、`script_api_read`，保存、列出和读取本机 API 历史快照；当前共十四个工具。构建及 5 次最小 MCP 调用通过。完整结构差异与工程影响分析仍待实现。快照位于 `.local/p3/api/`，清理实验产物时保留该目录。接口、存储与验收见 [P3-C 轻量版实现记录](docs/development/P3/P3-C轻量版实现记录.md)。

- [P3-D 关联检查现状与实施规划](docs/development/P3/P3-D关联检查现状与实施规划.md)：实施前规划；首版已交付，实际边界见 P3-D 实现记录。

## 2026-10-31：P3-D 首版

新增 `map_get_connections`、`script_check_bindings`、`asset_inspect_declarations`，当前十七个工具。MG_HACHIMI 实测 27 条保存 I/O、11 个脚本输入注册、4 处 Pulse 入口关联；材质组与动画参数声明查询通过。自动关联仅覆盖直接字面量调用，动态目标/对象句柄及完整动画链仍未解析；总体覆盖 partial。共 9 次定向 MCP 调用，未运行游戏或地图回归。配置与示例见 [P3-D 实现与能力示例](docs/development/P3/P3-D实现与能力示例.md)。

## 2026-11-02：P3-C/D 有限静态范围补全

新增只读 `script_api_diff`，共 18 个工具；补 const 名称/句柄及固定目标 Pulse → 模型 → 动画图参数关联。命令：`npm.cmd run build:ts`、`npm.cmd run test:p3cd`；配置和调用示例见 [补全记录](docs/development/P3/P3-C与P3-D补全实现记录.md)。未知动态关系和缺依赖继续返回 partial，不代表地图已修复。

## P2-C 单文件文本候选

新增 `text_read`、`text_create_candidate`、`text_commit_candidate`、`text_restore_backup`，支持登记的 TS/JS/cfg/json 文件。`textFiles` 登记文件 ID，`textWritesEnabled` 缺省 false，与地图写入开关分开。MG_HACHIMI 已登记 main/hachimi，当前只允许读和生成候选。

候选保留原编码、BOM 和换行，在 `.local/p2/text/` 保存字节副本与 Git 差异；应用和恢复先备份，遇到后续编辑或中断记录则拒绝覆盖。不自动构建、运行游戏或 Git commit。`npm.cmd run build` 构建，`npm.cmd run test:p2c` 执行自制文件验收；接口与实际示例见 [P2-C 实现记录](docs/development/P2/P2-C文本候选实现与验证记录.md)。

## 独立调试入口与日志归档（保留的本地入口）

先 `npm.cmd run build:ts`；从 `config/debug.example.json` 准备本机 `config/debug.local.json`。用 `./scripts/debug-session.ps1 preview` 核对，再 `./scripts/debug-session.ps1 launch` 请求启动指定 addon 的 Workshop 环境。结束 CS2/Workshop 后，使用返回的 sessionId 执行 `./scripts/debug-session.ps1 archive -SessionId <UUID> -ConfirmEnded`；`status` 查看状态，`close -SessionId <UUID> -ConfirmEnded` 只关闭未归档会话。

日志原文和清单保存在 `.local/p4/logs/<sessionId>/archive/`，不清空游戏原日志，不自动运行地图，不修改 Steam 持久启动项。2026-11-03 用户登录 Steam 后成功进入地图并保存编辑；实际 298,799 字节运行日志归档通过，原文件/副本/清单哈希一致。早前 agent 测试的 NVAPI 错误保留为该次运行记录。详细边界、备用导出路径和命令见 [实现记录](docs/development/P4/独立调试入口与日志归档实现记录.md)。`npm.cmd run test:debug` 运行自制验收；当前已接入 MCP 并新增有限离线分析，见下方最新说明。

## P4-A 与调试 MCP（2026-11-03）

首次配置时，将模板里的通用项目/addon/map 名称改为自己的工程。projects.example.json 的路径变量需要设置 CS2_GAME_ROOT（指安装下的 game 目录），或在本机文件中改为绝对路径；调试配置也可直接填写 gameRoot。原有本机配置不需要迁移。

新增 debug_preview、debug_launch、debug_status、debug_archive、debug_close、debug_list_sessions、log_analyze，共 29 个工具。Agent 可通过 project_inspect 发现调试 profile；已有归档使用 debug_list_sessions → log_analyze，用户要求开始调试时才调用 debug_launch。分析只读取已归档副本，返回行号、重复计数、脱敏上下文和未知项，不提供活动日志流、任意路径或命令执行。

安装路径来自 CS2_GAME_ROOT 或本机 debug 配置的 gameRoot，没有默认盘符；CS2_MCP_DEBUG_CONFIG 可指定调试配置文件。共享 projects.example.json/debug.example.json 使用通用名称和环境变量，MG_HACHIMI 示例保留在 config/projects.hachimi.example.json。本机已有绝对路径配置兼容，不自动扫描 Steam 库。

`npm.cmd run build:ts` 后重连 MCP，`npm.cmd run test:p4` 运行组合验收。当前为有限规则诊断，少量非 UTF-8 行会明确跳过并标记 partial，超阈值拒绝；最多 50 事件/64 KiB，缺 source map 不反推 TS 行列。接口、实际归档验收和边界见 [P4-A 实现记录](docs/development/P4/P4-A离线日志分析与调试MCP实现记录.md)。

## P4-A3 阶段与源码关联（2026-11-04）

`log_analyze` 可传 `profileId` 使用项目 `logProfiles`：按固定文本汇总阶段观察，或用带 SHA-256 的本地产物/source map/源码返回源位置候选；`project_inspect` 可发现配置。通用模板附可选阶段示例，标记需替换为工程实际输出，不自动改游戏脚本。未观察到不等于阶段失败，本地材料一致也不证明实际运行版本。A1–A3 的有限离线范围已补齐，该批工具为 29 个；同日 P4-B 后续已交付，见下节。配置字段、调用示例、支持的 map 格式和测试见 [P4-A 实现记录](docs/development/P4/P4-A离线日志分析与调试MCP实现记录.md#2026-11-04p4-a3-阶段证据与源码关联)。

## P4-B 固定构建任务（2026-11-04）

新增 `build_start` / `build_status`，合计 **31 个 MCP 工具**。项目 `buildTasks` 登记脚本/Valve 资源/地图的固定命令，默认禁用；`project_inspect` 可发现任务。输入复制到 `.local/p4/builds/<buildId>/work`，可用 `candidatePlanId` 叠加本项目单文件文本候选。异步 worker 记录输入、工具/依赖、日志与产物哈希；成功仅代表隔离构建，不自动部署或运行游戏。

任务模板：[build-tasks.example.json](config/build-tasks.example.json)；调用、限制和实际验收见 [P4-B 实现记录](docs/development/P4/P4-B受控构建实现与验证记录.md)。`npm.cmd run build:ts` 后重连 MCP；`npm.cmd run test:p4b` 执行自制构建验收。Windows 超时进程树清理需要宿主允许 taskkill；查询/终止失败会保留中断锁。尚未完成的功能和现场验收见 [剩余清单](docs/development/planning/剩余工作与验收清单-2026-11-04.md)。

## 2026-11-04：候选与真实验收收尾

新增 5 个工具，合计 36 个：text_create_batch、text_check_candidates、text_commit_batch、text_restore_batch、text_recover_batch。调用流程、参数、恢复边界及最小测试见 [收尾记录](docs/development/P2/候选验证与多文件事务收尾记录.md)。build_start 可选 candidateBatchId；与 candidatePlanId 互斥。多文件提交逐文件原子替换，发生中断需显式恢复，不承诺全部文件同时可见。

调试配置可选 launchVia: steam，并登记 steamExecutable 或设置 CS2_STEAM_EXE；默认 direct，不推断客户端盘符。真实资源固定任务可选 [SDK 暂存适配器](scripts/compile-valve-staged.mjs)，使用方式见 [P4-B](docs/development/P4/P4-B受控构建实现与验证记录.md)。新代码构建后重连 MCP。

2026-11-05：原生 Codex MCP 查询、真实 API 历史对比及用户另存后的 Hammer 修改候选保存三项验收均通过。API 对比识别 21 项变化，同输入双基线均 0 诊断；Hammer 保存保留目标 CT (288,288,32)，完整引用图配对后只剩 3 项编辑器元数据差异。证据及边界见 [客户端与真实 API 验收](docs/development/P3/真实API更新与客户端验收-2026-11-05.md)。
