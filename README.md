# CS2Mapmcp

**注意！本项目为纯粹vibecoding产物，可能包含大量屎山**

CS2Mapmcp 是一个在 Windows 本机运行的 MCP 服务。通过 Codex 等支持 stdio 的 AI 客户端，你可以用自然语言查询和编辑 Hammer 已保存的 CS2 源图（`.vmap`），再把选中的版本编译成试玩包（`.vpk`）。

已有地图的修改先生成独立的**候选图**。例如，给一面墙开窗后，可以查看开口尺寸和俯视图，接着修改窗台高度，或直接编译候选试玩。正式写回源图和安装试玩包分别需要用户授权。

[从源码构建](#从源码构建) · [制图练习](docs/learning/README.md) · [支持范围与限制](docs/known-limitations.md) · [开发与验收记录](docs/development/README.md)

## 可以做什么

- <a name="创建全新-addon"></a>**创建独立 addon**，生成白天起步图并登记构建任务和部署目标。已有项目也能从模板或预设建图。
- **按楼层查看地图**，生成 SVG 俯视图和坐标 JSON，查找出生点、实体与 I/O 连接，测量房间、开口和通道。
- **搭建和修改几何**，包括墙体、坡道、楼梯、柱和拱。可以开窗、挤出网格面、调整地形、更换材质和修改 UV。
- **布置场景**，搜索模型、材质和声音事件，沿路线摆放道具，调整支持的 SmartProp，设置天空、灯光、雾和曝光。
- **制作交互**，为按钮、触发区和脚本实体接线，静态核对地图 I/O 与脚本回调。
- **检查 JS/TS 脚本**，对照本机 CS2 API 查类型错误、比较版本差异。已登记的文本文件可以单独或批量生成候选、审阅和恢复。
- **编译与部署试玩包**，在独立副本中构建选定候选，查看编译诊断，预览安装目标，支持回退最近一次部署。
- **定位运行问题**，按配置启动 Workshop 调试环境，退出后归档日志，按阶段汇总报错并查找相关源码。

写入支持 **binary 9 / vmap 40**。俯视图能帮助核对尺寸和布局，模型与部分 SmartProp 可能只显示包围盒或原点。视线、碰撞、光照和交互仍需在 Hammer 或游戏里验收。[候选、构建与交付](docs/development/MCP候选续编与构建.md)

## 从源码构建

在 Windows 安装 **Node.js 24**（含 npm）和 **.NET 10 SDK**。[global.json](global.json) 指定 SDK `10.0.300`，允许同一功能带的更新补丁。构建 MCP 本身无需安装 CS2。使用游戏资源、创建 addon 或编译地图时，另需在 Steam 安装 CS2 和 Counter-Strike 2 Workshop Tools。

在仓库根目录打开 PowerShell，按锁文件还原依赖并构建。

```powershell
$env:DOTNET_CLI_HOME = Join-Path (Get-Location) '.local\dotnet-home'
dotnet restore 'src\MapAdapter\MapAdapter.csproj' --locked-mode
npm.cmd ci
npm.cmd run build
```

检查 Node.js 服务入口和 C# 地图适配器，两条命令都应返回 `True`。

```powershell
Test-Path -LiteralPath '.local\dist\src\mcp-server\server.js'
Test-Path -LiteralPath '.local\bin\MapAdapter\Debug\net10.0\MapAdapter.dll'
```

`npm.cmd run build` 编译地图适配器和 TypeScript 服务。只改 TypeScript 时可用 `npm.cmd run build:ts`。如需提取已编译的 SmartProp 或从模型推算接口，再单独构建资源探针。

```powershell
dotnet restore 'src/ResourceProbe/ResourceProbe.csproj' --locked-mode
dotnet build 'src/ResourceProbe/ResourceProbe.csproj' --no-restore
```

可用 `npm.cmd test` 运行离线回归。测试使用仓库自带的 [VMAP 样例](tests/fixtures/)，无需本机地图配置。

构建产物、候选和备份保存在 `.local/`；本机路径及写入权限由 `config/*.local.json` 管理，参见 [工程配置示例](config/projects.example.json)。

[源码导读](docs/learning/从一次调用读懂地图MCP代码.md) · [维护与故障排查](docs/development/维护与故障排查.md) · [脚本入口](scripts/README.md) · [文档索引](docs/README.md)

## 第三方依赖

MCP SDK 锁定为 `@modelcontextprotocol/sdk` 1.32.1。升级后核对 [参数与错误回执](tests/tool-schema-smoke.mjs)。地图数据读写使用 [Datamodel.NET / KeyValues2](https://github.com/ValveResourceFormat/Datamodel.NET)，采用 MIT 许可，Copyright © 2013 Tom Edwards and ValveResourceFormat contributors。分发二进制时须保留上游版权和许可声明。
