# P3-B 工程级脚本检查实现设计

日期：2026-10-29。状态：实施前设计，现已落地。实际结果、失败契约与模块拆分差异见 [P3-B 实现与验证记录](P3-B实现与验证记录.md)。以下保留实施前方案；设计阶段只核对代码、目标工程配置与接口声明。总体范围见 [规划 v0.2](../planning/CS2地图编辑MCP总体规划.md)，P3-C/D 见 [P3 剩余计划](P3剩余能力与实施计划.md)。

## 1. 仍然是 MCP，P3-B 增加什么

本项目是一个本地 MCP server。AI 客户端通过 MCP 发现、调用工具；地图读取、类型检查和后续构建是服务内部实现的能力。能力数量或复杂度增加，不改变这个角色。MCP 定义上下文与工具交互的协议，不要求后端只能完成简单操作。参见 [MCP 架构说明](https://modelcontextprotocol.io/docs/learn/architecture)。

P3-B 新增一个只读工具 `script_check_project`：从配置的 TS/JS 入口读取相关源文件与声明，使用当前本机 CS2 API 检查，并返回原始文件诊断、检查覆盖范围及输入版本。现有十个工具保持接口兼容；完成后预计为十一个工具。

第一批只支持一个入口及其依赖文件，不承诺检查仓库全部脚本。判断“通过”必须明确限定为该入口的检查范围。P3-B 不执行游戏脚本、不打包、不安装依赖、不生成修复；它也不判断按钮、Pulse 和动画是否真的在游戏里执行。

## 2. 实现依据与当前缺口

| 已读取对象 | 本次确认 | 对实现的要求 |
| --- | --- | --- |
| [现有 scripts.ts](../../../src/mcp-server/scripts.ts) | 单 JS 文件、固定虚拟路径、`noResolve: true`、固定本机配套配置 | 工程模式需要自己的文件集合和解析策略；不能只把扩展名限制改成允许 TS |
| 目标 `tsconfig.json` | JSONC，含注释/尾逗号；`target/module: esnext`、`moduleResolution: bundler`、`strict: true`、`skipLibCheck: true` | 使用编译器配置解析能力，明确记录项目设置与检查设置的差别 |
| 目标 `rollup.config.js` | 入口 `scripts/src/main.ts`，输出 `maps/scripts/main.vjs` | 手工登记已确认入口；检查器不加载或执行 Rollup 配置 |
| 目标源码 | 相对导入大量省略扩展名；`musics.ts` 导入 `sha1-uint8array` | 支持真实模块解析，检查源文件而非压缩后的 vjs |
| 旧声明 | `scripts/src/types/point_script.d.ts`，声明 `cs_script/point_script`，还含两个旧模块声明 | 在检查视图中替换整份旧声明，保留替换清单；不能把旧模块内容悄悄合并到新基线 |
| 包和版本 | `typescript: ^5.9.2`、`sha1-uint8array: ^0.10.7` 是声明范围 | 与 MCP 的 TypeScript 7.0.2 分开报告，不推断目标实际安装版本 |
| 定点路径检查 | 未找到根目录的 package-lock.json、npm-shrinkwrap.json、pnpm-lock.yaml、yarn.lock，以及 node_modules/sha1-uint8array/package.json | 首次真实检查可能覆盖不完整；不创建假声明、自动安装或以零报错作为验收条件 |

目标根目录：`C:\AProgramminglang\Sourse\MG_HACHIMI\mg_hachimi`。上述缺失仅针对列明路径，不代表扫描了其他依赖位置或整个磁盘。

## 3. 功能一：工程登记与 MCP 参数

在现有 `scripts` 配置下增加可选 `projects` 数组，旧的 `apiDirectory`、`files` 保持原语义。`configVersion` 暂维持 1，因为新增字段可选，不要求旧配置迁移。建议配置如下；这是设计示例，本轮不会写入本机配置：

```json
{
  "scriptProjectId": "main",
  "sourceRoot": "scripts/src",
  "entry": "scripts/src/main.ts",
  "tsconfigPath": "tsconfig.json",
  "replacedApiDeclarations": ["scripts/src/types/point_script.d.ts"],
  "ambientDeclarations": [],
  "allowedPackages": [
    { "name": "sha1-uint8array", "root": "node_modules/sha1-uint8array" }
  ]
}
```

这些路径相对于外层项目的 `rootPath`；CS2 声明来源复用 `scripts.apiDirectory`。入口必须位于 `sourceRoot`，配置文件可位于项目根目录，允许的包根单独登记。相同项目内 `scriptProjectId` 不能重复。`project_inspect` 增加工程 ID、入口和配置状态，不在列举时提前扫描全部源码。

新增工具参数：`projectId`、`scriptProjectId`、可选 `expectedBaselineId`。AI 不能直接传绝对路径、任意 tsconfig 内容或扩大包读取范围。注解为只读、非破坏性；调用结果不持久写入报告，测试与人工保存报告仍放 `.local/p3/`。

## 4. 功能二：配置解析与有效检查设置

先通过受控文件系统读取配置，再使用锁定的 TypeScript 7.0.2 配置解析能力处理 JSONC。已安装接口提供 `API.parseConfigFile` 和虚拟文件系统；实施时先验证 JSONC、相对配置继承与诊断行为，不自行用正则剥离注释。

| 配置内容 | P3-B 第一批处理方式 |
| --- | --- |
| `extends` | 支持项目根目录内的相对 JSON/JSONC 配置链；解析相对路径时保留各配置的基准目录；检测循环。包名形式或根目录外继承返回不支持 |
| `files/include/exclude` | 解析并报告与配置入口的关系；不把其结果直接当作本轮所有根文件。显式入口及登记的 ambient 声明是检查根；被实际导入的文件仍会检查 |
| `paths` | 支持解析后落在源码范围内的直接映射和单通配符映射；沿用声明配置的相对路径基准。不支持的映射明确阻塞，不静默按普通路径猜测 |
| `target/lib` | 使用本机已验证基线的 ES2022 与对应标准库。记录原 `esnext` 被覆盖，诊断先标记为检查环境差异，不直接归因于游戏 API 删除 |
| `module/moduleResolution` | 第一批支持 ESM 与 bundler 检查模式，MG_HACHIMI 的已知配置属于目标范围；其他模式拒绝或明确待支持，不强行重写后声称等价 |
| `strict` 等检查选项 | 保留支持的项目检查约束，并采用本机基线要求的严格检查；冲突/覆盖写入 `configAdjustments`，包括 strict 子选项，避免无说明的默认值变化 |
| `allowJs/checkJs` | 工程模式允许 JS 并检查实际进入程序的 JS；报告相对原配置新增的检查约束 |
| `types/typeRoots` | 不自动加载 MCP 项目的 @types/node 或其他环境类型。项目 ambient 声明通过明确配置登记；不支持的自动类型根返回配置问题 |
| `noResolve` | 工程模式启用受控解析；P3-A 继续保持单文件策略 |
| `skipLibCheck` | 检查模式设为 false，声明错误单独归类，避免声明冲突被隐藏 |
| `outDir/declaration/sourceMap` 等输出设置 | 不用于输出，记录为检查中未采用；强制 noEmit，禁用增量/build info 写入 |
| `jsx` | 仅有配置但未读入 JSX/TSX 时记录为未使用；真正遇到 JSX/TSX 返回暂不支持，不默认加载 React 类型 |
| `references`、自定义解析插件等 | 第一批不支持，明确报告阻塞，不执行插件或项目构建 |

`exclude` 不是文件读取的安全边界；导入可以带入被 exclude 排除的文件。实际边界由项目根、源码根、允许包和真实路径校验执行。配置语义参考 [TypeScript TSConfig](https://www.typescriptlang.org/tsconfig/)，最终行为以锁定版本的小样例为准。

## 5. 功能三：受控读取依赖文件

流程为：规范化配置路径 → 校验真实路径和文件类型 → 编译器请求文件时按规则读取 → 缓存本次输入字节 → 形成实际检查清单。复用编译器的模块解析，不自行按字符串拼接猜 `.ts`、`.js` 或 `index` 文件。

第一批支持 `.ts`、`.js`、`.d.ts`、相对导入、再导出、字面量 `import()` 和已验证的别名映射。非字面量动态导入记入 `unresolvedDynamicImports`；不把它当作已覆盖依赖。CommonJS 特殊写法、JSON 模块和未知资源导入在未支持时报告未解析/不支持，不伪造模块类型。

编译器仍在虚拟文件系统中工作，保持源码目录结构；每个虚拟文件关联原路径及原字节哈希，解析入口和元数据查询不能绕过读取规则。文件存在性、目录枚举和 realpath 回调同样受限；未知路径不得自动回退到物理文件系统。符号链接/junction 解析到允许根外时拒绝；只查询相关目录，不扫描模型、声音或整仓库。

项目 ambient 声明不一定被 import，故通过 `ambientDeclarations` 显式加入。配置候选中出现其他可能影响全局类型的本地声明时，报告需登记，避免漏读后仍称“工程完全覆盖”。替换清单中的旧 API 声明另行处理。

输入在本次调用中首次读取后固定使用捕获的内容。返回 `captured_inputs` 语义和文件哈希清单，不承诺多个物理文件在完全同一瞬间被原子读取。已观察到文件在读取期间变化则报告 `INPUT_CHANGED`；任何后续补丁仍必须重新检查源文件状态。

## 6. 功能四：本机声明替换与防止混用

先复用 P3-A 的基线读取，核对 `expectedBaselineId`。每个登记的旧声明路径在虚拟视图中被隐藏；当前声明以单一规范路径显式加入。即使旧声明经配置、导入、三斜线引用被请求，也不能返回旧字节。原文件不改动。

在实际读入的源文件/声明 AST 中查找 `cs_script/point_script` 的声明或扩充：除本机基线外若还有来源，返回 `API_DECLARATION_CONFLICT` 及原文件位置。第一批不支持项目自行扩充该模块，避免旧声明中的虚构方法通过声明合并重新生效。

完成编译程序后核对实际 source file 清单，输出 `activeApiDeclaration`、`replacedApiDeclarations` 和本机哈希，确认只有一个权威 API 来源。旧文件中额外的历史模块不自动保留；若源码依赖它们，分别报告无法解析，需要独立证据后再支持。

## 7. 功能五：包依赖和版本说明

包解析只访问 `allowedPackages` 中登记的已安装目录；读取 package.json 是数据操作，不执行包入口。支持锁定编译器能解析的 `types/typings` 和受支持的 exports 类型分支，解析结果仍须落在允许目录。转依赖也必须明确允许，不能因上游包已允许就获得整棵 node_modules 的读取权。模块规则参考 [TypeScript 模块解析文档](https://www.typescriptlang.org/docs/handbook/modules/reference.html)。

默认读取包声明，不把缺失类型自动替换为 `any`。只有 JS 且没有可用声明的包在第一批报告类型依赖不完整；不执行其 JS、不自动创建垫片。不支持的 exports 条件或声明格式也单列，不尝试加载运行时代码兜底。

针对当前 MG_HACHIMI，若标准位置仍缺少 `sha1-uint8array`：保留能产生的其他诊断，但返回依赖覆盖不完整及导入位置。缺依赖后产生的连带 `any` 结果不能证明相关调用正确；原始诊断仍可查看，汇总中标注其依赖条件。

版本信息分成 `checkerVersion`、目标 package.json 的版本范围、实际允许包的 package.json 版本和锁文件信息。第一批可识别 npm 锁文件中的对应版本；其他锁格式若未支持，只报告存在和摘要，不宣称验证一致。没有锁文件是可复现性限制，不能单独据此判断代码有错。MCP 的依赖锁定保持不变，不自动切换到原项目编译器或升级原项目依赖。

## 8. 功能六：检查流程、诊断与覆盖状态

```mermaid
flowchart LR
    A[解析工程配置] --> B[读取本机 API 基线]
    B --> C[建立受控文件系统与声明替换]
    C --> D[建立编译程序及实际依赖清单]
    D --> E[核对声明来源并收集诊断]
    E --> F[映射原路径、分类、汇总覆盖]
    F --> G[MCP 结构化返回]
```

执行层和检查结论分开，建议输出契约为：

| 字段 | 值/含义 |
| --- | --- |
| `executionStatus` | `completed`：完成本次分析；`blocked`：输入/配置不允许开始；`failed`：编译器或通信失败 |
| `verdict` | `passed`、`errors_found`、`incomplete`、`not_checked`；部分结果即使有错误也优先标 incomplete，并保留 errorCount |
| `scope` | `entry_dependency_closure`、配置入口和工程 ID；不能输出“整个仓库已通过” |
| `coverage` | `complete`/`partial`/`none`，实际文件数、依赖清单、排除声明、未解析项和原因 |
| `inputSnapshotId` | 对按规范顺序排列的实际输入路径/内容哈希、有效配置、API 基线和检查器版本求摘要；不等同于 Git 提交 |
| `baseline/compiler/config` | API 来源与哈希、检查器版本、项目版本信息、有效配置及覆盖说明 |
| `diagnostics` | 原始文件、1 起始行列、诊断码/消息、类别、相关声明证据、被其他缺口影响的标记 |
| `summary/output` | 完整已计算的错误数、各类计数、展示截断状态；诊断展示截断与分析未完成分别标记 |

只有覆盖完整且无错误才输出 `passed`。缺依赖、动态导入未解析、超出输入限制等都不能归入通过。若分析已完整完成但只展示前 100 条诊断，保留总计数和 `diagnosticsTruncated`，不把“少展示”误写成“少检查”。

诊断分类：语法、一般类型、依赖缺失、配置/检查环境、API 不匹配候选、无法分类。API 候选须有符号/类型来源可追溯到当前本机声明；无法取到证据时保留一般类型错误。`TS2339` 不自动等于 Valve 删除接口，`target` 覆盖造成的诊断也不等于游戏一定无法运行。

语法和类型问题属于工具正常分析结果，通过 `structuredContent` 返回；非法参数、未知工程、基线不匹配、越界等工具失败使用现有 `isError` 和错误码约定。已有 `@ts-ignore`、`@ts-nocheck` 等抑制遵循编译器行为，并在覆盖说明中提示；不宣称静态检查覆盖了被抑制的行为。

## 9. 功能七：资源限制和失败收尾

初始预算拟定为：单文件 1 MiB、项目与依赖输入合计 16 MiB、512 个文件、8 层配置继承、同时一个工程检查、单次 30 秒、返回最多 100 条诊断及 1 MiB 结果。标准库单独受固定版本/来源约束。数值是待实测默认值，不代表已测性能；调整只由本机配置或代码完成，AI 参数不能无限放宽。

读取、分析和输出预算分别计算。达到读取预算返回不完整并停止继续扩展；编译器启动失败返回 `COMPILER_UNAVAILABLE`；超时保留有限的已收集信息并标为未完成。忙碌时返回 `SCRIPT_CHECK_BUSY`，不额外排队大量检查。

编译器适配层负责本次创建的进程、stdout/stderr、退出状态、请求截止时间和清理。不能只用 `Promise.race` 返回超时而任由后台分析继续；需在实现验证中确认 native API 的关闭行为，必要时用受监督的独立检查进程承载 API 并结束其子进程。失败不得污染 MCP stdout，不创建构建产物或改动目标源文件。

## 10. 文件落点与实现顺序

| 文件/模块（拟定） | 职责 |
| --- | --- |
| `config.ts`、共享配置模板 | 可选 scripts.projects、唯一 ID、路径/包配置；实际项目仅登记已确认路径 |
| `script-baseline.ts` | 从 scripts.ts 提取当前基线读取与版本输出；保留 P3-A 基线 ID 算法 |
| `script-projects.ts` | 请求编排、配置解析策略、输入清单、声明替换、覆盖与结果汇总 |
| `script-project-fs.ts` | 受控读取、虚拟/原始路径映射、文件预算、包根限制和本次输入缓存 |
| `script-compiler.ts` | 锁定 TypeScript API 的程序建立、诊断、生命周期管理；先验证接口，再由新旧模式按需共用 |
| `script-project-schemas.ts`、`server.ts` | 参数/结果 schema、注册新工具、项目能力发现；不向现有 schemas.ts 塞入所有内部对象 |
| `tests/fixtures/script-project/`、`tests/p3-project-smoke.ts` | 自制多文件案例和真实 stdio 验收；产物留在 `.local/p3/` |

分五步实施：

1. **编译器接口验证与配置。** 用小样例确认 JSONC、受控解析和 native 进程收尾，确定 P3-A 可共用的最小边界；不大规模重构。
2. **相对导入和检查范围。** 打通一个 TS 入口、两个依赖文件、原始行列映射和可追溯输入清单。
3. **声明替换与依赖。** 验证旧声明不会合并，接入限定包解析及配置差异报告；缺依赖给出稳定结果。
4. **MCP 接口和异常。** 注册只读工具，落实 schema、状态分类、超时与输出限制。
5. **针对性验收与记录。** 运行自制场景、一次 P3-A 兼容检查、一次 MG_HACHIMI 工程检查，写实际结果；不追求修完旧工程全部报错。

这些是职责拆分，实施时若小型逻辑不值得独立文件可以合并；不引入数据库、任务服务或另一套 MCP 服务。

## 11. 功能验收清单

| 场景 | 必须观察到的结果 |
| --- | --- |
| 两个 TS 模块与一个 JS 模块导入 | 正确代码通过；错误定位到原文件精确行列，顶层抛异常语句不被执行 |
| JSONC、相对 extends、源码内 paths | 受支持配置得到明确有效设置；循环/越界配置拒绝；导入被 exclude 的文件仍正确处理 |
| 自制旧声明放行虚构 API | 替换后仍报错；通过三斜线或其他文件追加同名模块时被阻止，不被声明合并掩盖 |
| 一个允许包及一个缺包 | 允许包声明能解析；缺包返回 incomplete 和原导入位置，不产生虚假的通过结论 |
| 越界文件/链接、未允许包和 Node 环境 | 拒绝对应访问；不自动获得 MCP 工程的 Node 类型 |
| target 或检查器版本不同 | 报告有效选项和版本，不自动把新增诊断归为 API 更新 |
| 预算/超时分支 | 无通过结论，进程被收尾，无残留源文件修改；输出截断标记与总计数一致 |
| 现有单文件工具 | P3-A 的正确/错误样例及基线 ID 语义保持兼容 |
| MG_HACHIMI 一次检查 | 输出入口、实际覆盖、当前 API 来源、缺依赖/配置/源码诊断分组；缺依赖时允许交付 incomplete 报告 |

拟新增 `npm.cmd run test:p3b`，先 `npm.cmd run build:ts`。本阶段不重跑地图往返、真实源图写入、Hammer 或游戏全套测试；只在本阶段实际失败时定向复查。完成后的实现记录另写，不能将本文的预期结果直接复制为已通过。

P3-B 完成的判断是“可信地检查选定入口的源码及其声明依赖，并准确说明未覆盖部分”，不是“证明 MG_HACHIMI 四类运行故障已经修复”。
