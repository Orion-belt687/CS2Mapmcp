# P3 · 脚本检查、API 版本对比与地图关联

脚本检查使用本机 Workshop Tools 提供的 `point_script.d.ts` 和配套配置。报告用于定位源码和地图关联问题，游戏表现仍要通过编译、加载与人工试玩验证。

## 选什么工具

| 问题 | 工具与读法 |
| --- | --- |
| 本机游戏 API 有这个符号吗 | `script_api_lookup` 查声明、来源行和基线。 |
| 这份脚本或工程能通过类型检查吗 | `script_check` 查已登记单文件，`script_check_project` 查登记的 TS/JS 入口及可达依赖。工程检查在内存中用本机声明替换已登记的旧声明。 |
| Valve 更新改了什么 | 更新前后分别 `script_api_capture`，用 `script_api_list` 找基线，用 `script_api_read` 核对原文，再用 `script_api_diff` 比较结构。可传 `scriptProjectId` 检查同一份工程输入在两套声明下的影响。 |
| 地图按钮为什么没触发脚本 | 先 `map_get_connections` 查询保存的连接和目标，再用 `script_check_bindings` 检查登记脚本的直接回调、部分 Pulse 入口、材质组、实体句柄与动画参数关联。 |

## 怎么读结果

- `passed` 表示报告列出的输入未见编译器错误。缺依赖、无法解析的导入和覆盖缺口要先看报告，`incomplete` 与 `partial` 不能按通过处理。
- 旧基线和当前本机声明不符时，守卫返回 `API_BASELINE_CHANGED`。历史快照保留在 `.local/p3/api/`，旧版游戏 BuildID 未捕获时保持未知。
- API 差异区分结构变化、弃用标记和纯文本变化。工程对比固定输入与检查器，未支持的结构单列。地图关联当前只能证明有限静态关系，动态目标、运行时执行及不可见资源会标记未解析。

## 验收与代码

真实本机声明从 2026-10-31 到 11-05 的对比发现 14 项新增、6 项弃用标记变化和 1 项签名变化，未发现删除。MG_HACHIMI 同一批 16 个工程文件的两轮检查都为 0 诊断，源码仍有 9 处受变化符号引用。直接查询和旧基线拒绝也经原生 MCP 调用确认。另一次真实地图静态关联匹配了 11 条脚本输入，动态和有限资源关系仍报告覆盖缺口。

定向验收使用 `npm.cmd run test:p3`、`test:p3b`、`test:p3c`、`test:p3d` 或 `test:p3cd`。实现入口为 [脚本工具](../../../src/mcp-server/tools/script-tools.ts)、[快照](../../../src/mcp-server/api-snapshots.ts) 和 [关联检查](../../../src/mcp-server/script-bindings.ts)。
