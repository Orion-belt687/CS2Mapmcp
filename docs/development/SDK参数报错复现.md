# SDK 参数报错复现

2026-11-28 在 `dev` 的 `1aa71dd` 上验证。用 Node.js `v24.16.0` 和 MCP SDK `1.32.1` 通过 stdio 启动本仓库服务。临时配置将 `review_fixture/draft` 指向 `tests/fixtures/editable.vmap`，调用前后夹具 SHA-256 一致。[原审阅](archive/Claude初次审阅-2026-11-22.md#已在-c37b006-处理的引导问题)

| 调用 | 触发条件 | 实际回执 |
| --- | --- | --- |
| `map_plan_edit` | `projectId`、`mapId` 和完整的 `create_world_box` 操作齐全，省略顶层 `snapshotId`。 | `isError: true`，回执只有一项文本。错误为 `-32602`，定位 `expected string, received undefined at snapshotId`。 |
| `project_inspect` | 传 `{"projectId":42}`。 | `isError: true`，回执只有一项文本。错误为 `-32602`，定位 `expected string, received number at projectId`。 |
| `map_plan_edit` | 使用夹具的正确 `snapshotId`，省略 `operation.size`。 | `isError: true`，`structuredContent.code` 为 `INVALID_ARGUMENT`，`hint` 指向 `map_edit_catalog`。 |

SDK 在调用工具处理器之前校验公开输入 schema，所以前两次由 SDK 返回错误文本。第 3 次通过公开的编辑请求外层校验，进入项目的 `editInput` 校验和错误包装。重构后的工具注册仍存在这两条路径。[编辑入口](../../src/mcp-server/tools/map-tools.ts) · [错误封装](../../src/mcp-server/tools/register-tool.ts)

完整请求及回执保存在本机 `.local/sdk-arguments-9BMH0v/report.json`。[收尾进度](../../CLAUDE_REVIEW.md#收尾进度)

## 修复与回归

SDK 继续执行请求分派和输入校验。服务在发送回执时识别 SDK 1.32.1 的工具参数错误，保留第一条原始错误文本，并补充提示文本和结构化 `INVALID_ARGUMENT` 回执。`map_plan_edit` 的 `snapshotId` 报错指向 `map_summary`，其他顶层字段报错提示查看该工具的 `inputSchema`。[出站回执处理](../../src/mcp-server/tools/tool-hint-transport.ts)

`npm.cmd run build:ts` 和 `node tests/tool-schema-smoke.mjs` 通过。stdio 回归覆盖上表两种顶层参数错误、子操作漏参以及未知工具。修复前后 54 个工具的定义、提示模板、能力声明和未知工具的回执一致。若升级 SDK，现有测试会核对这类参数错误是否仍带项目提示。[协议回归](../../tests/tool-schema-smoke.mjs)
