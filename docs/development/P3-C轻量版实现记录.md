# P3-C 轻量版实现记录

2026-10-31 已实现 API 快照保存、列表与读取，共新增三个 MCP 工具，服务现有十四个工具。完整 API 结构差异、双基线工程检查和引用影响定位仍未实现。

| 工具 | 参数 | 行为 |
| --- | --- | --- |
| `script_api_capture` | projectId | 读取配置的本机声明及配套配置，保存原字节、来源路径、首次采集时间、哈希、检查器版本；重复内容返回 reused |
| `script_api_list` | projectId、可选 after、limit | 按 baselineId 升序分页，默认 20、最多 50；nextCursor 作为下一次 after |
| `script_api_read` | projectId、baselineId、可选 document、offset、limit | 校验快照后读取 declaration 或 tsconfig；默认 8000、最多 16000 个 UTF-16 代码单元，nextOffset 用于续读 |

当前已经为 `mg_hachimi` 保存一份本机 API 基线，可通过列表发现，再按 ID 读取。重启 MCP 服务即可发现新工具。捕获写本地记录，标为非只读；列表和读取为只读。读取历史不依赖当前游戏文件仍然存在。

## 保存与保留规则

存储位置为 `.local/p3/api/<projectId>/<baselineId>.json`。为隔离项目来源，路径比原设计增加 projectId 层；项目 ID 限字母、数字、下划线和短横线。单个 JSON 包含元数据及两份文件的 Base64 原字节，避免多文件中断造成半份快照。先写随机临时文件并 flush，再以硬链接发布完整记录；已有目标不覆盖，校验后复用。异常中断的 `.pending-*` 不作为有效快照展示。

baselineId 沿用 P3-A 的两份文件内容哈希组合算法。相同内容保留首次采集元数据，不记录每次观察事件。当前仅接受配置的本机 API 来源，sourceKind 为 configured_local_api；gameBuildId 明确为 null，不把采集日期、检查器版本或文件时间当作 CS2 版本。工程随附旧声明导入留待后续。

列表和读取均校验内容哈希与项目身份；损坏记录返回 API_SNAPSHOT_INVALID，不静默修补或覆盖。快照文件读取上限 3 MiB；列表超过 10000 项拒绝继续。目录重定向拒绝访问。捕获复用现有基线读取规则，每份输入上限 1 MiB，配套配置仍须满足已支持的 P3-A 设置。

此目录属于需要保留的历史资料，**清理 `.local/` 实验产物时应排除 `.local/p3/api/`**。工具不自动删除历史，也不提供自动清理。需要迁移或备份时复制整个 api 目录；它仍被 Git 忽略，不是异地备份。首次捕获只建立基线，不代表已经拥有更新前后的比较证据。

## 最小验证

执行一次 TypeScript 构建及 5 次真实 stdio MCP 调用：捕获、重复捕获复用、列表发现、声明分页读取、配套配置读取，均通过。记录位于 `.local/p3/p3c-minimal-report.json`。保存的是本机真实基线；未执行项目源码、安装依赖、修改目标地图或运行 P3-B/地图回归测试。最终项目 ID 路径限制补充后仅重建，不重复业务测试。

实现入口：[api-snapshots.ts](../../src/mcp-server/api-snapshots.ts)。基线函数仅增加原始字节返回，旧工具输出接口不变。

后续完整 P3-C 需要在同一批捕获源码、依赖、有效选项和检查器版本下切换两份声明，再报告结构差异与新增诊断；本批不提前实现这部分。
