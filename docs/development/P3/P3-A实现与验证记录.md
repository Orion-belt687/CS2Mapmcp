# P3-A 实现与验证记录

日期：2026-10-29。已实现 `script_api_lookup`、`script_check`，通过真实 stdio MCP 完成 12 次业务调用。本机 `hello.js` 和自制正确样例均通过；刻意调用不存在接口的样例返回 `TS2339`，位置为第 2 行、第 10 列。

## 实现范围

| 文件 | 变更 |
| --- | --- |
| [scripts.ts](../../../src/mcp-server/scripts.ts) | 有大小限制的输入读取、API 基线、声明 AST 索引、导出变量别名、虚拟文件系统和静态诊断 |
| [config.ts](../../../src/mcp-server/config.ts) | 可选 `scripts.apiDirectory` 与 `scripts.files`，拒绝重复脚本 ID |
| [server.ts](../../../src/mcp-server/server.ts) | 注册两个只读工具，项目查询增加脚本配置状态和 ID |
| [projects.example.json](../../../config/projects.example.json) | 地图项目 API 配置、可检查本机 hello.js 的示例项目 |
| [p3-smoke.ts](../../../tests/p3-smoke.ts)、[样例目录](../../../tests/fixtures/scripts) | 成功、语法/接口错误、环境类型与导入隔离、路径和基线检查 |
| [package.json](../../../package.json)、[锁文件](../../../package-lock.json) | 增加 `test:p3`，TypeScript 7.0.2 从开发依赖移至运行依赖；无版本升级 |

本机配置登记 `mcp_lab` 的 API 来源，以及 `cs_script_demo/hello` 只读示例。`mcp_lab` 的 `scripts.files` 保持空数组；源图写入开关未开启。

每次调用读取本机 `cs_script_demo/maps/scripts/point_script.d.ts` 和配套配置，计算 SHA-256；`baselineId = SHA256(declarationSha256 + ":" + tsconfigSha256)`，输出采集时间、原始来源与编译器版本。检查还输出脚本字节哈希。工具不持久保存声明快照；版本差异与历史基线原拟放入 P3-B，现按 [融合后的实施计划](P3剩余能力与实施计划.md) 调整为 P3-C。

API 查询通过 TypeScript AST 获取直接声明和成员，将 `export const Instance: IPointScript` 映射到 `IPointScript` 成员；查询 `Instance.OnActivate` 返回真实声明及来源行号。查询优先完整名称，再按子串匹配，结果数量受限，签名和注释各限制 4096 字符。

检查在内存虚拟项目中进行：根文件只有捕获的本机声明和单个 JS 脚本。其余路径读取不回退到物理文件系统，仅编译器自带的 `lib.*.d.ts` 可以读取。配置固定 `types: []`、`lib: ["es2022"]`、`noResolve: true`，排除 Node.js 类型的自动加载，也不会读取脚本旁的 package.json、tsconfig 或依赖文件。输入文件限 1 MiB，诊断最多返回 100 项，等待超过 15 秒关闭编译器 API 连接并报告超时。

当前锁定版本使用 `typescript/unstable/async` 和 `typescript/unstable/ast`，接口以已安装 7.0.2 的声明、实现和本次实测为准；升级时需核对，不能直接套用旧版 `createProgram` 接口。参考 [Microsoft TypeScript API 源码](https://github.com/microsoft/TypeScript/blob/main/packages/typescript/src/api/async/api.ts)，在线 main 不作为本项目版本契约。

## 实际验证

命令：`npm.cmd run build:ts`、`npm.cmd run test:p3`。本次没有修改 C#，未重复执行 P0/P1/P2 全套测试。

| 检查 | 结果 |
| --- | --- |
| 工具发现与注解 | 两个工具均可发现，`readOnlyHint: true` |
| `Instance.OnActivate` | 返回 `IPointScript.OnActivate`，原文件对应行与签名一致 |
| 自制正确脚本、本机 `hello.js` | `passed`，无诊断 |
| 不存在的接口 | `TS2339`，第 2 行、第 10 列，返回原始脚本路径 |
| Node.js / DOM 环境 | `node:fs`、`document`、`process` 均报错 |
| 导入旁边真实存在的 JS 文件 | `TS2307`，依赖不加载 |
| 错误语法 | `TS1109`，定位到第 1 行 |
| 顶层抛异常的脚本 | 静态检查通过，脚本未执行 |
| 越过项目根目录、未登记 ID | 分别返回 `PATH_NOT_ALLOWED`、`SCRIPT_NOT_FOUND` |
| 旧基线、未配置脚本的项目 | 分别返回 `API_BASELINE_CHANGED`、`SCRIPTS_NOT_CONFIGURED` |
| 输入文件 | 本机声明、配套配置、hello.js 和检查样例前后哈希不变 |

报告：`.local/p3/smoke-UBG4Lv/test-report.json`。

本机声明 SHA-256：`F8199913876BA1633ECE831594B47874E9826F185076FBD17C980D888F713BD3`。

配套配置 SHA-256：`C923105C41BC5020828D32E60B9212A3D6C012E65F6AA8786D1ED72B11DF718C`。

API 基线 ID：`065B6A6A1502B01446C20E0097AB4F1815EEEA9A20872B11B095E9BF2BB7500F`。

## 边界与下一步

当前只支持单个 `.js` 文件；不展开继承成员、不检查多文件项目、不生成修复、不比较两版 API。只接受当前已验证的配套 JSON 配置，配置变化会拒绝检查。TypeScript 的 `any`、`@ts-ignore`、`@ts-nocheck` 等仍按编译器规则处理。

本次未验证脚本实体挂载、游戏资源编译或游戏执行；P2 的候选 Hammer 核对与真实提交/恢复验收也仍独立待完成。2026-10-29 融合 MG_HACHIMI 需求后，下一批调整为 P3-B 工程级检查，再做 P3-C 持久声明快照与 `script_api_diff`；P3-D 增加有限关联检查。此为计划调整，本文已实现和验证的结果不变。
