# CS2Mapmcp

本地 CS2 地图编辑 MCP 项目。P0 已完成读取、无修改副本、完整 DMX 比较及 Hammer 打开保存验收。P1 新增 TypeScript stdio MCP 服务，提供项目检查、地图概况、实体筛选和详情查询；自然语言客户端验收尚待完成。

2026-10-18 实测 `mcp_lab.vmap`：761 个 DMX 元素、69 个实体、6 项前缀属性；往返比较 16,013 项记录，差异 0，源文件未变。2026-10-19 用户确认副本在 Hammer 打开和保存成功。

## 运行

在 PowerShell 中进入项目根目录。依赖固定为 .NET SDK 10.0.300、KeyValues2 1.0.0，锁文件包含传递依赖和内容哈希。

首次准备或换电脑时执行：

```powershell
$env:DOTNET_CLI_HOME = Join-Path (Get-Location) '.local\dotnet-home'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
dotnet restore 'src\MapAdapter\MapAdapter.csproj' --locked-mode
if (!(Test-Path -LiteralPath 'config\p0.local.json')) {
    Copy-Item -LiteralPath 'config\p0.example.json' -Destination 'config\p0.local.json'
}
```

本机已完成还原和配置。按需要运行一个命令：

```powershell
# 读取地图，输出 JSON，不写入地图
.\scripts\p0.ps1 inspect

# 保存独立候选副本并比较，每次使用新的目录
.\scripts\p0.ps1 roundtrip

# 开发用：单个自制图结构样例和已知依赖限制检查
.\scripts\p0.ps1 self-test
```

`config/p0.local.json` 保存本机源地图路径，Git 忽略；共享模板为 [p0.example.json](config/p0.example.json)。普通命令不进行依赖下载。退出码：0 为当前命令通过，1 为异常，2 为比较/检查失败；roundtrip 退出 0 仍需人工验收副本。

## P1 只读 MCP

首次安装 Node 依赖（固定版本见 `package-lock.json`）：

```powershell
npm.cmd ci --cache .local/npm-cache
if (!(Test-Path -LiteralPath config/projects.local.json)) {
    Copy-Item -LiteralPath config/projects.example.json -Destination config/projects.local.json
}
npm.cmd run build
npm.cmd test
```

本次安装因官方 registry 连接超时使用 npmmirror；锁文件包含镜像下载地址及完整性哈希，未更改全局 npm 配置。

`npm.cmd run build` 使用本机已还原的 .NET 依赖，并编译 TypeScript；`npm.cmd test` 通过真实 stdio MCP 调用读取 `mcp_lab`，只在 `.local/p1/` 修改测试副本并写报告。换机器时先完成上文的 .NET restore，调整本机项目配置。

客户端使用以下启动字段；具体外层格式由客户端决定。直接启动 Node，避免 npm 的命令提示污染协议 stdout：

```json
{
  "command": "node",
  "args": ["C:/A Programming lang/CS2Mapmcp/.local/dist/src/mcp-server/server.js"],
  "env": {
    "CS2_MCP_CONFIG": "C:/A Programming lang/CS2Mapmcp/config/projects.local.json"
  }
}
```

启动环境的 PATH 必须能找到 `node` 和 `dotnet`。服务根据自身文件位置定位仓库，不依赖客户端工作目录。手动启动可运行 `node .local/dist/src/mcp-server/server.js`，它将等待 stdin 上的 MCP 消息，不显示交互提示符。

| 工具 | 参数与结果 |
| --- | --- |
| `project_inspect` | `projectId`；返回配置的地图 ID、adapter 状态和只读范围 |
| `map_summary` | `projectId`、`mapId`；返回 SHA-256 快照、格式和统计 |
| `map_find_entities` | 项目/地图，可选 `className`、`targetName`、`limit`、`cursor`；精确匹配、ID 排序，默认 20、最多 50 |
| `map_get_entity` | 项目/地图、`entityId`、`snapshotId`；返回局部位置、朝向、直接父级和带类型属性 |

本机默认项目和地图 ID 都为 `mcp_lab`。CT 类别为 `info_player_counterterrorist`。详情必须使用查询结果的快照；翻页须保持筛选条件和 `limit`。地图变化返回 `MAP_CHANGED`，重新查询后再读取。属性中的 float 是 IEEE754 十六进制位模式，常用坐标和朝向另有数值数组。

MCP 不提供写入工具，每次查询启动已构建的 .NET adapter；单次超时 15 秒，stdout/stderr 合计限制 4 MiB。验证记录见 [P1 实现与验证记录](docs/development/P1实现与验证记录.md)。

## 文件与范围

| 路径 | 用途 |
| --- | --- |
| [src/MapAdapter](src/MapAdapter/) | .NET CLI、DMX 读取、摘要、语义比较与往返 |
| [tests/fixtures/graph.vmap](tests/fixtures/graph.vmap) | 自制小样例：循环引用、共享引用、数组与未知属性 |
| `.local/p0/<运行编号>/` | 基准字节副本、候选地图、语义快照、差异与报告 |
| `.local/bin/`、`.local/obj/`、`.local/packages/` | 构建产物、中间文件、依赖缓存，均 Git 忽略 |

写入只生成 `.local/` 中的新文件，不覆盖源地图。候选往返限 `binary 9 / vmap 40`；包含 `null` 元素数组的输入拒绝保存，因为 KeyValues2 1.0.0 的二进制写入会丢失这类空项。实体坐标目前为局部坐标。

## 文档

- [P1 接入与文件调整计划](docs/development/P1接入与文件调整计划.md)：只读工具范围、需要调整的代码及验收方式。
- [从 P1 代码理解只读 MCP](docs/learning/从P1代码理解只读MCP.md)：代码阅读顺序、参数校验、子进程、快照分页及练习。
- [P0 实现与实验记录](docs/development/P0实现与实验记录.md)：结果、依赖限制、产物与 Hammer 验收步骤。
- [从 P0 代码理解 CS2 地图 MCP](docs/learning/从P0代码理解CS2地图MCP.md)：结合真实文件讲解实现与后续 MCP 接入。
- [总体规划](docs/development/CS2地图编辑MCP总体规划.md)。

## 第三方依赖

DMX 读写基于 [Datamodel.NET / KeyValues2](https://github.com/ValveResourceFormat/Datamodel.NET)，MIT，Copyright © 2013 Tom Edwards and ValveResourceFormat contributors。[1.0.0 包](https://www.nuget.org/packages/KeyValues2/1.0.0)对应仓库提交 `08cf5c4af764824e29828dabfe8c2cc30fa71305`。发布包含其二进制的产品时须附带相应许可与版权声明。测试源样例为本项目自制，用户地图与本机依赖缓存不纳入仓库。
