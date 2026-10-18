# CS2Mapmcp

本地 CS2 地图编辑 MCP 项目。当前实现 P0 地图辅助程序：读取 VMAP、生成无修改副本、比较完整 DMX 数据图。MCP 服务接入属于后续阶段。

2026-10-18 实测 `mcp_lab.vmap`：761 个 DMX 元素、69 个实体、6 项前缀属性；往返比较 16,013 项记录，差异 0，源文件未变。副本待 Hammer 打开、保存验收。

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

## 文件与范围

| 路径 | 用途 |
| --- | --- |
| [src/MapAdapter](src/MapAdapter/) | .NET CLI、DMX 读取、摘要、语义比较与往返 |
| [tests/fixtures/graph.vmap](tests/fixtures/graph.vmap) | 自制小样例：循环引用、共享引用、数组与未知属性 |
| `.local/p0/<运行编号>/` | 基准字节副本、候选地图、语义快照、差异与报告 |
| `.local/bin/`、`.local/obj/`、`.local/packages/` | 构建产物、中间文件、依赖缓存，均 Git 忽略 |

写入只生成 `.local/` 中的新文件，不覆盖源地图。候选往返限 `binary 9 / vmap 40`；包含 `null` 元素数组的输入拒绝保存，因为 KeyValues2 1.0.0 的二进制写入会丢失这类空项。实体坐标目前为局部坐标。

## 文档

- [P0 实现与实验记录](docs/development/P0实现与实验记录.md)：结果、依赖限制、产物与 Hammer 验收步骤。
- [从 P0 代码理解 CS2 地图 MCP](docs/learning/从P0代码理解CS2地图MCP.md)：结合真实文件讲解实现与后续 MCP 接入。
- [总体规划](docs/development/CS2地图编辑MCP总体规划.md)。

## 第三方依赖

DMX 读写基于 [Datamodel.NET / KeyValues2](https://github.com/ValveResourceFormat/Datamodel.NET)，MIT，Copyright © 2013 Tom Edwards and ValveResourceFormat contributors。[1.0.0 包](https://www.nuget.org/packages/KeyValues2/1.0.0)对应仓库提交 `08cf5c4af764824e29828dabfe8c2cc30fa71305`。发布包含其二进制的产品时须附带相应许可与版权声明。测试源样例为本项目自制，用户地图与本机依赖缓存不纳入仓库。
