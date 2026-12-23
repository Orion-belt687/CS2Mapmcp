# CS2Mapmcp

用本机 MCP 客户端查询、编辑和编译 CS2 的 Hammer 地图。编辑先生成候选，供复读、继续编辑或试玩。需要更新正式源图时，再审阅差异并写回。

- [第一次怎么用](docs/README.md) · [制图练习](docs/learning/README.md)
- [能力与限制](docs/known-limitations.md) · [P0–P9 和验收记录](docs/development/README.md)

## 首次运行

在仓库根目录打开 Windows PowerShell。准备 Node.js 24 和 [global.json 指定的 .NET SDK](global.json)。连接实际地图时，还需要安装 CS2 Workshop Tools。

```powershell
$env:DOTNET_CLI_HOME = Join-Path (Get-Location) '.local\dotnet-home'
dotnet restore 'src\MapAdapter\MapAdapter.csproj' --locked-mode
npm.cmd ci
npm.cmd run build
```

用 [projects.example.json](config/projects.example.json) 配置 `config/projects.local.json`。项目的 `rootPath` 指向 addon 的 `content` 目录，地图路径相对于该目录。

### 创建全新 addon

若还没有地图，可将以下内容保存为 `config/projects.local.json`，修改路径为自己的 CS2 安装位置。

```json
{
  "configVersion": 1,
  "addonCreation": {
    "gameRoot": "C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game"
  },
  "projects": []
}
```

在 MCP 客户端连接服务、关闭 CS2/Hammer 后，调用 `addon_create`，例如 `{"addonId":"my_addon","mapId":"my_map","editorClosed":true}`。省略 `mapId` 时采用 addon 名。工具从 Workshop Tools 的 `cs_script_demo` 生成白天起步图，在 `content/csgo_addons/my_addon/maps/my_map.vmap` 发布，并创建对应的 `game/csgo_addons/my_addon`。也可通过本机配置的 `addonCreation.templatePath` 指定 binary 9 / vmap 40 模板。已有 addon 受路径冲突保护。

返回的 `projectId`、`mapId` 可立即用于 `project_inspect`、`map_summary`、编辑和构建，无须再手工登记。重启从 addon 的 `.mcp-addon.json` 恢复登记。第一次替换未修改的起步图时，复用候选已有基准副本，避免额外生成默认图备份；恢复接口仍可用。

## 连接客户端

把下面的启动配置加到支持 stdio 的 MCP 客户端中，按需替换绝对路径。

```json
{
  "command": "node",
  "args": ["C:/AProgramminglang/CS2Mapmcp/.local/dist/src/mcp-server/server.js"],
  "env": { "CS2_MCP_CONFIG": "C:/AProgramminglang/CS2Mapmcp/config/projects.local.json" }
}
```

先运行 `project_inspect` 确认地图已登记、`adapterAvailable` 为 true，再用 `map_summary` 读取快照。[查图、搭建与试玩](docs/learning/README.md)

## 修改 MCP 工具

从 [server.ts](src/mcp-server/server.ts) 或 [工具注册代码](src/mcp-server/tools) 找入口。只改 TypeScript 时运行 `npm.cmd run build:ts` 并重启 MCP 服务。`npm.cmd test` 跑离线回归，无需 CS2。[源码导读](docs/learning/从一次调用读懂地图MCP代码.md) · [项目协作规则](AGENTS.md)

## 第三方依赖

MCP SDK 锁定为 `@modelcontextprotocol/sdk` 1.32.1。升级后核对 [参数与错误回执](tests/tool-schema-smoke.mjs)。地图数据读写使用 [Datamodel.NET / KeyValues2](https://github.com/ValveResourceFormat/Datamodel.NET)，采用 MIT 许可，Copyright © 2013 Tom Edwards and ValveResourceFormat contributors。分发二进制时须保留上游版权和许可声明。
