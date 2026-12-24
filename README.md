# CS2Mapmcp

让 Codex 或其他支持 MCP 的客户端在本机读写 CS2 Hammer 地图。你可以先让它画出一层的俯视图，再让它在某面墙上开窗，核对窗台高度和开口尺寸后，决定是否保留这次修改。

**编辑默认先生成独立的 VMAP 候选。** 你可以继续修改候选、单独编译试玩，或审阅差异后写回源图。安装试玩包和写回源图需要分别授权。

除了修改几何和摆放实体，还可以查询模型与材质、核对地图 I/O 和脚本绑定、检查 TS/JS 候选，并从已归档的调试日志定位错误。先用下面的只读示例确认连接，再按项目需要登记资源、脚本或构建任务。

[制图练习](docs/learning/README.md) · [支持范围与限制](docs/known-limitations.md) · [开发与验收记录](docs/development/README.md)

## 1. 在 Windows 上构建

准备 Node.js 24、[global.json](global.json) 指定的 .NET 10 SDK。使用实际游戏资源、创建 addon 或编译地图时，请在 Steam 安装 CS2 和 Counter-Strike 2 Workshop Tools。

在仓库根目录打开 PowerShell，首次运行以下命令。每步成功后再执行下一步。

```powershell
$env:DOTNET_CLI_HOME = Join-Path (Get-Location) '.local\dotnet-home'
dotnet restore 'src\MapAdapter\MapAdapter.csproj' --locked-mode
npm.cmd ci
npm.cmd run build
```

构建将 TypeScript 服务和 C# 地图适配器输出到 `.local/`。用下面两条命令检查，均应返回 `True`：

```powershell
Test-Path -LiteralPath '.local\dist\src\mcp-server\server.js'
Test-Path -LiteralPath '.local\bin\MapAdapter\Debug\net10.0\MapAdapter.dll'
```

## 2. 选择地图来源

在仓库根目录创建 `config/projects.local.json`，保存为 UTF-8。下面两种起步方式任选一种。已有配置时合并所需字段，保留原来的 `projects`。示例按 Steam 默认安装位置填写，游戏装在其他盘时请替换路径。

### 先读一张已有地图

这个最小配置使用 Workshop Tools 自带的 `cs_script_demo`，默认关闭源图和文本写回。换成自己的地图时，`rootPath` 指向 addon 的源码目录，`path` 相对于它填写。`projectId` 和 `mapId` 是你在 MCP 中使用的名字。

```json
{
  "configVersion": 1,
  "projects": [
    {
      "projectId": "demo",
      "rootPath": "C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo_addons/cs_script_demo",
      "maps": [
        { "mapId": "demo", "path": "maps/cs_script_demo.vmap" }
      ]
    }
  ]
}
```

### 创建全新 addon

如果想从一张白天起步图开始，在本机配置中启用 `addonCreation`。`gameRoot` 指向安装目录里的 `game`，与 `content` 同级。

```json
{
  "configVersion": 1,
  "addonCreation": {
    "gameRoot": "C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game"
  },
  "projects": []
}
```

服务默认从 `cs_script_demo` 读取模板。也可以用 `addonCreation.templatePath` 指定 binary 9 / vmap 40 模板的绝对路径。创建时会在 Steam 的 `content` 和 `game` 下各建一个目录，遇到已有同名 addon 会停止。

## 3. 连接 Codex

已登记过的用户用 `codex.cmd mcp get cs2_map` 核对路径即可。首次使用 Codex CLI，在仓库根目录运行以下命令，登记当前仓库的绝对路径。

```powershell
$repo = (Get-Location).Path
codex.cmd mcp add cs2_map --env "CS2_MCP_CONFIG=$repo\config\projects.local.json" -- node "$repo\.local\dist\src\mcp-server\server.js"
codex.cmd mcp list
```

在 Codex 中重新连接 MCP 或重启客户端。服务通过标准输入输出（stdio）通信，客户端负责启动 Node.js 进程。若修改本机配置或重新构建代码，重启服务加载更改。

<details>
<summary>手动编辑 Codex 配置，或使用其他 stdio 客户端</summary>

也可在 `~/.codex/config.toml` 中填写以下内容。将仓库路径改为你的实际位置，同名配置只保留一份。其他客户端使用相同的命令、参数和环境变量。

```toml
[mcp_servers.cs2_map]
command = "node"
args = ["C:/dev/CS2Mapmcp/.local/dist/src/mcp-server/server.js"]
cwd = "C:/dev/CS2Mapmcp"
startup_timeout_sec = 20
tool_timeout_sec = 180

[mcp_servers.cs2_map.env]
CS2_MCP_CONFIG = "C:/dev/CS2Mapmcp/config/projects.local.json"
```

客户端找不到 Node.js 时，把 `command` 改为 `node.exe` 的绝对路径。[Codex MCP 配置说明](https://developers.openai.com/codex/mcp/)

</details>

## 4. 在对话里验证连接

**使用已有地图**，把这段话发给 Codex：

> 用 cs2_map 检查项目 demo，确认适配器可用。读取地图 demo 的快照，告诉我格式、实体数量，再生成一张地面层俯视图。只读源图。

成功时，`project_inspect` 返回 `adapterAvailable: true`，`map_summary` 返回 `snapshotId`。用同一快照调用 `map_overview`，可在 `.local/overview/` 查看 SVG 和坐标 JSON。虚线表示估算的边界，模型和部分 SmartProp 可能只标原点。视线、碰撞和通行需要在 Hammer 或游戏里检查。

**创建新 addon**，先关闭 CS2 和 Hammer，再发送：

> 请用 addon_create 创建 my_addon，地图名为 my_map。我已关闭 CS2 和 Hammer。完成后读取地图摘要，告诉我源图路径和构建任务 ID。

这会创建 `content/csgo_addons/my_addon/maps/my_map.vmap` 和对应的 `game/csgo_addons/my_addon`。工具返回的 `projectId`、`mapId` 可以立即使用。重启后服务会从源目录的 `.mcp-addon.json` 恢复登记。新项目默认允许源图写回，并登记了地图构建任务和部署目标。

## 5. 从候选到试玩

在自己的地图上试一次小改动：

> 在 my_addon 的 my_map 里，先查地坪和出生点，在玩家前方留出通道，放一段长 256、厚 16、高 128 单位的白模墙。只生成候选，给我看俯视图和尺寸，暂时不要编译或写回。

| 目标 | 调用顺序与检查点 |
| --- | --- |
| 生成候选 | `map_summary` 取快照，`map_edit_catalog` 查具体操作，`map_plan_edit` 预览，`map_apply_edit` 生成候选。 |
| 继续修改 | 用 `candidatePlanId` 读取候选，下一次计划传 `baseCandidatePlanId` 和该候选的 `snapshotId`。 |
| 编译试玩 | 经授权用 `build_start` 的 `mapCandidate` 指定最终候选，`build_status` 核对 VPK。安装前用 `deploy_preview` 核对目标，获授权并关闭 CS2/Hammer 后用 `deploy_apply` 安装。 |
| 写回源图 | 先用 `map_preview_commit` 审阅整条候选链的差异，再用返回的独立写回 `planId` 调用 `map_commit_candidate`。须启用 `sourceWritesEnabled`、获得授权并关闭 CS2/Hammer。 |

新 addon 首次替换未修改的起步图时，会复用已校验的基准副本，省去一份重复备份。正式源图用 `map_restore_backup` 恢复，试玩包用 `deploy_restore` 回退。`.local/` 中保存着候选、事务记录和备份，需要恢复时请保留对应目录。编译成功后仍要在游戏里检查出生、通行、碰撞和实际观感。

[建墙、开窗和摆放模型](docs/learning/制图实操.md) · [脚本和日志](docs/learning/脚本与日志.md) · [候选、构建与交付](docs/development/MCP候选续编与构建.md)

## 开发与排查

- 只改 TypeScript 后运行 `npm.cmd run build:ts`。改动地图适配器后运行 `npm.cmd run build`。
- 运行 `node tests/tool-schema-smoke.mjs` 检查工具发现、参数与错误提示。运行 `npm.cmd test` 做离线回归，无需安装 CS2。
- 需要提取已编译资源时，单独运行 `dotnet restore 'src/ResourceProbe/ResourceProbe.csproj' --locked-mode` 和 `dotnet build 'src/ResourceProbe/ResourceProbe.csproj' --no-restore`。
- 地图写入支持 binary 9 / vmap 40，遇到无法保留的元素数组空项会拒写。构建任务可执行本机代码，启用前请审查命令与输入。更多配置见 [项目示例](config/projects.example.json)。
- 本机配置与产物分别放在 `config/*.local.json` 和 `.local/`。排查连接问题时先核对服务入口、配置路径及 `adapterAvailable`。[维护与故障排查](docs/development/维护与故障排查.md) · [源码导读](docs/learning/从一次调用读懂地图MCP代码.md) · [协作规则](AGENTS.md)

## 第三方依赖

MCP SDK 锁定为 `@modelcontextprotocol/sdk` 1.32.1。升级后核对 [参数与错误回执](tests/tool-schema-smoke.mjs)。地图数据读写使用 [Datamodel.NET / KeyValues2](https://github.com/ValveResourceFormat/Datamodel.NET)，采用 MIT 许可，Copyright © 2013 Tom Edwards and ValveResourceFormat contributors。分发二进制时须保留上游版权和许可声明。
