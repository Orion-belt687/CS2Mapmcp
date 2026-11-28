# CS2Mapmcp

通过本地 MCP 客户端查询和编辑 CS2 的 Hammer 源图（VMAP）。在配置好的 addon 中，agent 可以从模板建图、摆放模型、选面换材质、连接按钮与地图脚本，并构建候选地图。

**想知道某个东西能不能做？** [按制图任务查能力](docs/README.md)，可直接查斜栏杆、可爬梯、窗洞、门声和天空盒的支持范围与验收结果。

## 首次运行

在 Windows PowerShell 中操作。项目已在 Node.js 24 上验证；客户端的 PATH 需要能找到 `node` 和 `dotnet`。项目使用 .NET SDK 10.0.300，允许同一功能带的补丁版本。[SDK 配置](global.json)

```powershell
Set-Location -LiteralPath 'C:\AProgramminglang\CS2Mapmcp'
$env:DOTNET_CLI_HOME = Join-Path (Get-Location) '.local\dotnet-home'
dotnet restore 'src\MapAdapter\MapAdapter.csproj' --locked-mode
npm.cmd ci --cache .local/npm-cache
npm.cmd run build
```

`npm.cmd test` 运行离线回归，使用仓库夹具和临时工程配置。它用 Node.js、.NET 和 Git，无需设置本机 addon 或安装 CS2。请先按上面步骤还原依赖并构建。源图与文本写回测试使用临时副本，仍会检查 CS2 和 Hammer 是否已关闭。要用本机已登记的 `mcp_lab` 跑原读图检查，可调用 `npm.cmd run test:cs2`。

工程登记写在 `config/projects.local.json`。已有配置可直接沿用。首次接入时，下面是只读查询 `mcp_lab` 所需的完整最小配置。确认 `rootPath` 指向本机 addon 的 **content 源目录**，且该目录下存在 `maps/mcp_lab.vmap`。要接入自己的地图，可替换项目 ID、地图 ID 和路径。[包含资源、脚本等字段的完整示例](config/projects.example.json)

```json
{
  "configVersion": 1,
  "projects": [{
    "projectId": "mcp_lab",
    "rootPath": "C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo_addons/mcp_lab",
    "maps": [{ "mapId": "mcp_lab", "path": "maps/mcp_lab.vmap" }]
  }]
}
```

## 在客户端读第一张图

在 MCP 客户端添加一个 **stdio** 服务，填写以下启动字段。如果仓库位置不同，同时调整两个绝对路径。

```json
{
  "command": "node",
  "args": ["C:/AProgramminglang/CS2Mapmcp/.local/dist/src/mcp-server/server.js"],
  "env": { "CS2_MCP_CONFIG": "C:/AProgramminglang/CS2Mapmcp/config/projects.local.json" }
}
```

连接后可直接告诉 agent：

> 调用 `project_inspect` 检查项目 `mcp_lab`，确认能看到地图 `mcp_lab` 且 `adapterAvailable` 为 true。然后调用 `map_summary` 读取这张图，告诉我地图格式、实体数和 `snapshotId`。

收到源图的格式、实体数与快照，就完成了首次查询。若 `adapterAvailable` 为 false，先检查构建结果和客户端的 PATH；若返回 `MAP_READ_FAILED`，核对工程根目录与地图相对路径。准备编辑时，先查 `map_edit_catalog`，再用 `map_plan_edit` 和 `map_apply_edit` 生成可审阅的候选。

[制图能力与教程](docs/README.md) · [已知限制](docs/known-limitations.md) · [协作与验证约定](AGENTS.md)

## 修改 MCP 工具

[server.ts](src/mcp-server/server.ts) 加载工程配置、注册各组工具并连接 stdio。[register-tool.ts](src/mcp-server/tools/register-tool.ts) 统一处理参数、工具注解和 MCP 回执。修改某个工具时，先在对应组里查工具名，再沿注册里的调用找到业务实现。

| 工具 | 注册入口 |
| --- | --- |
| 模板、地图查询、几何、编辑、候选及源图写回 | [map-tools.ts](src/mcp-server/tools/map-tools.ts) |
| 资源查找、声音事件、SmartProp 和资源声明 | [asset-tools.ts](src/mcp-server/tools/asset-tools.ts) |
| 脚本检查、地图与脚本关联、API 基线 | [script-tools.ts](src/mcp-server/tools/script-tools.ts) |
| 文本读取、单文件或批次候选与写回 | [text-tools.ts](src/mcp-server/tools/text-tools.ts) |
| 项目登记检查、隔离构建、部署 | [project-tools.ts](src/mcp-server/tools/project-tools.ts) |
| 调试会话、日志归档与分析 | [debug-tools.ts](src/mcp-server/tools/debug-tools.ts) |

`src/` 存放 TypeScript 服务、C# 适配器和调试实现。`npm.cmd run build` 从 [scripts/build.ps1](scripts/build.ps1) 启动开发构建，地图由 MCP `build_start` 调用项目的固定任务。`scripts/experiments/` 存放依赖特定地图或历史版本的回放脚本。[脚本入口清单](scripts/README.md)

`.local/dist/` 和 `.local/bin/` 存放可重建的编译产物，客户端从前者启动 Node 服务，服务从后者调用 C# 适配器。`.local/` 内还有候选、备份、构建记录和日志，清理时应区分这些记录与编译产物。只改工具注册或 TypeScript 实现时，执行 `npm.cmd run build:ts` 后重启 MCP 服务即可。

## 第三方依赖

DMX 读写使用 [Datamodel.NET / KeyValues2 1.0.0](https://www.nuget.org/packages/KeyValues2/1.0.0)，采用 MIT 许可，Copyright © 2013 Tom Edwards and ValveResourceFormat contributors。发布包含该二进制的产品时须附带相应许可与版权声明。[上游仓库](https://github.com/ValveResourceFormat/Datamodel.NET)
