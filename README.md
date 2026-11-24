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

## 第三方依赖

DMX 读写使用 [Datamodel.NET / KeyValues2 1.0.0](https://www.nuget.org/packages/KeyValues2/1.0.0)，采用 MIT 许可，Copyright © 2013 Tom Edwards and ValveResourceFormat contributors。发布包含该二进制的产品时须附带相应许可与版权声明。[上游仓库](https://github.com/ValveResourceFormat/Datamodel.NET)
