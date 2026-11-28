# 从 P0 代码理解 CS2 地图 MCP

2026-10-18：我们已经用真实的 `mcp_lab.vmap` 完成读取和无修改往返，比较 16,013 项记录，差异为 0。当前代码是地图辅助程序，后续 MCP server 将把它包装成 agent 可以调用的工具。

本篇以本仓库实际文件为学习材料。运行结果与验收步骤见 [P0 实现与实验记录](../development/P0/P0实现与实验记录.md)，协议概念见 [MCP 技术详解](MCP技术详解与CS2项目实践.md)。

## 1. 从一条命令看完整调用链

在项目根目录运行：

```powershell
.\scripts\experiments\p0.ps1 inspect
```

```mermaid
flowchart TD
    A[PowerShell: p0.ps1 inspect] --> B[Program.cs: 选择 inspect]
    B --> C[ProjectConfiguration: 读取本机路径]
    C --> D[MapDocument: 检查文件头并读取字节]
    D --> E[KeyValues2: 解析完整 DMX 图]
    E --> F[MapSummary: 提取实体信息]
    F --> G[stdout: JSON 结果]
    H[未来 MCP tool] -.调用同一底层能力.-> B
```

`p0.ps1` 负责使用已安装依赖构建程序，然后将动作和配置传给 `.NET`。它不会自动下载软件。`Program.cs` 根据 `inspect` 或 `roundtrip` 选择业务流程。

将来 agent 发出 `map_summary` 调用时，只需增加 MCP 接口层，将参数转交给同样的地图读取能力。无需为了接入协议重写地图解析器。

## 2. 地图路径、文件头与字节怎样进入代码

[config/p0.local.json](../../config/p0.example.json) 的共享模板只定义两个字段：

```json
{
  "configVersion": 1,
  "mapPath": "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\content\\csgo_addons\\mcp_lab\\maps\\mcp_lab.vmap"
}
```

真实本机配置文件为 `config/p0.local.json`，被 Git 忽略。`ProjectConfiguration.Load` 检查配置版本、绝对路径和 `.vmap` 扩展名；普通读取入口使用 `FileAccess.Read`，不打开写入权限。

[MapDocument.cs](../../src/MapAdapter/MapDocument.cs) 从文件头读取：

```text
<!-- dmx encoding binary 9 format vmap 40 -->
```

| 字段 | 本次值 | 控制的行为 |
| --- | --- | --- |
| encoding | binary | 用二进制编码解析 |
| encoding version | 9 | 检查库是否有对应解码器 |
| format | vmap | 确认是地图源文件 |
| format version | 40 | 当前候选往返白名单只接受这一版本 |

文件头处的正则仅识别声明，不参与修改地图。其余内容交给专用库解析。

实际加载代码为：

```csharp
using var stream = new MemoryStream(bytes, writable: false);
Data = DM.Load(stream, DeferredMode.Disabled);
```

`DM` 是 `Datamodel.Datamodel` 的别名。`using var` 在作用域结束时释放对象；`DeferredMode.Disabled` 要求立即读取属性，避免内存流关闭后还需要延迟读取。

这里使用通用 `Load`，没有为每个地图元素定义一个强类型 C# 类。这样库能保留未知属性，也避免因为类中新增默认字段而改变原始地图。

## 3. 为什么一张地图有 761 个元素，却只有 69 个实体

DMX 是由元素和属性组成的数据图。元素可以代表地图根、几何、编辑器信息、实体属性容器等；`CMapEntity` 只是其中一种元素。

实际查询结果：

| 对象 | 数量 |
| --- | ---: |
| 全部 DMX 元素 | 761 |
| `CMapEntity` | 69 |
| `info_player_counterterrorist` | 16 |
| `info_player_terrorist` | 16 |

[MapSummary.cs](../../src/MapAdapter/MapSummary.cs) 先筛选 `ClassName == "CMapEntity"`，再到实体的 `entity_properties` 元素里读取 `classname`、`targetname`。元素类别与游戏实体类别处于不同层级。

本次真实读取的一个出生点：

```json
{
  "entityId": "57dc3bbf-1edf-436d-b44b-ea90e7802fb4",
  "className": "info_player_counterterrorist",
  "origin": [0, 96, 16],
  "angles": [0, 89.99999, 0],
  "coordinateSpace": "local",
  "parentIds": ["6a3c3a7f-6508-4849-819b-b3738ce06382"]
}
```

`entityId` 用于稳定识别对象；名称可能重复。`origin` 是元素本身存储的局部坐标；程序当前不计算父级变换，不能据此直接实现任意 prefab 中的世界坐标移动。

摘要只供查询。保存地图使用的仍是完整 DMX 数据图，未被展示的几何和编辑器属性会留在其中。

## 4. roundtrip 具体做了什么

运行方式：

```powershell
.\scripts\experiments\p0.ps1 roundtrip
```

[P0Experiment.cs](../../src/MapAdapter/P0Experiment.cs) 的执行顺序：

1. 以只读方式获取原图字节并计算 SHA-256。
2. 解析全部数据，检查格式和已知保存限制。
3. 建立原图语义快照。
4. 在 `.local/p0/` 中创建唯一运行目录，保存原始字节为 `baseline.vmap`。
5. 调用 `Data.Save`，将完整数据图写入新的 `mcp_lab_roundtrip.vmap`。
6. 重新解析候选副本，生成第二份快照并比较。
7. 再读取一次源文件，核对源文件哈希是否变化。
8. 保存摘要、快照、差异和报告。

候选文件用 `FileMode.CreateNew` 创建：同名文件存在时失败，不覆盖文件。程序没有“覆盖原图”的命令。输出目录固定在项目 `.local/` 内，并拒绝已有路径中的 junction 或符号链接等重定向目录。

## 5. 如何证明保存后保留了数据

### 两种 SHA-256 各管一件事

| 校验 | 输入 | 用途 |
| --- | --- | --- |
| 文件哈希 | 原始文件字节 | 确认源文件未变，判断副本是否逐字节相同 |
| 语义哈希 | 规范化后的完整数据图记录 | 判断元素、属性和关系是否一致 |

本次副本比原图少 24 字节，文件哈希不同；语义哈希相同。二进制重新序列化后的布局可以变化，而元素及属性内容仍保持一致。

### 数据图怎样转成可比较记录

[SemanticSnapshot.cs](../../src/MapAdapter/SemanticSnapshot.cs) 将每个元素的元信息和属性放入按路径排序的字典。路径由 JSON 数组编码，防止属性名中的分隔符造成冲突。

元素引用记录被引用对象的 GUID。这样即使 A 引用 B、B 又引用 A，也不会无限递归。所有元素的内容在各自的 GUID 下记录，数组中的引用及顺序单独保留。

| 数据 | 比较方法 |
| --- | --- |
| 元素身份 | GUID、类别、名称、外部 stub 状态 |
| 属性 | 名称、值类型、值、覆盖类型 |
| 数组 | 元素类型、顺序、每项内容 |
| 浮点、坐标、矩阵、朝向 | 每个 float 的原始位模式 |
| 颜色 | RGBA 四通道 |
| 二进制属性 | Base64 表示的完整字节 |
| 文档元数据 | 格式版本、根引用、前缀 ID 与前缀属性 |

16,013 项是这些比较记录的数量，不是测试用例数量；一个数组记录可以包含很多数值。比较器对未知类型报错，避免跳过无法解释的数据后给出成功结论。

## 6. 实验中怎样发现并限制依赖问题

选用的 [KeyValues2 1.0.0](https://www.nuget.org/packages/KeyValues2/1.0.0) 已固定在工程和锁文件中。它负责 DMX 格式读写；项目负责判断哪些输入可以安全保存。

自制 [graph.vmap](../../tests/fixtures/graph.vmap) 包含循环引用、共享引用、未知字段和数组。早期加入一个 null 数组槽位后，二进制保存把该槽位删掉，导致数组从三项变两项。

处理方式是保存前扫描元素数组，发现 null 就拒绝。我们没有修改第三方源码，也没有为了得到“通过”而从比较器中排除这种差异。

[FixtureCheck.cs](../../src/MapAdapter/FixtureCheck.cs) 集中验证一个小样例：

- 普通图结构往返保持一致。
- 刻意修改 `unknown_tag` 后，比较器检测到变化。
- 加入 null 数组项后，保存预检拒绝。

当前地图不含触发这项限制的结构，实际往返通过。未来遇到新结构时，应先定位具体属性和依赖行为，再扩大支持范围。

## 7. 为什么选 C#，以及“能读取”到什么程度

选择 C# 是为了直接使用现有 .NET DMX 读写库，减少从零实现二进制解析、引用恢复和序列化的工作。MCP 不限定语言，后续 TypeScript 接口可以通过子进程调用它；代价是需要维护两套语言工具链。这是当前 P0 的工程选择，不代表 C# 对 VMAP 有独占能力。

依赖页面中的 `Copyright (c) 2013` 是版权标注，不是当前包的发布日期。实际锁定的 `KeyValues2 1.0.0` 在 NuGet 上标注更新于 **2026-09-07**，包目标框架为 .NET 9。版本和来源可核对 [NuGet 包页](https://www.nuget.org/packages/KeyValues2/1.0.0)与 [packages.lock.json](../../src/MapAdapter/packages.lock.json)。

| 层次 | 当前证据 | 支持边界 |
| --- | --- | --- |
| DMX 编码解析 | 本机 binary 9 / vmap 40 样例加载成功 | 编码解码成功不等于理解全部地图功能 |
| 已解析数据保留 | 761 个元素、6 项前缀属性，16,013 项比较记录零差异 | 两侧使用同一解析库，无法独立排除库两次都没有暴露的信息 |
| 地图业务语义 | 识别 69 个实体及其 ID、类别、局部坐标和朝向 | 尚未实现全部几何、材质、prefab、I/O 等语义操作 |
| 外部资源 | 保存已加载图中的资源路径或引用 | 不等于递归读取外部材质、模型、纹理或编译产物 |

DMX 编码版本与 VMAP 格式版本是两回事。若新增地图字段仍由现有 DMX 类型组成，通用解析器可能读取并保留该字段，而项目仍需额外开发才能理解其用途；若编码、新数据类型或引用规则改变，就可能需要更新依赖和适配器。仅按文件头允许 VMAP 40 保存，也不能证明覆盖了该版本的所有结构。

当前可确认的是**这一张本机样例的已解析数据图往返一致**，不能保证 2026 年所有地图的全部信息均可无损读取和编辑。已发现的 null 数组项丢失问题正是具体反例；对这类输入程序拒绝写入。仍需 Hammer 验收候选副本，才能增加独立工具的兼容证据。

## 8. 当前代码怎样接入后续 MCP

```mermaid
flowchart LR
    A[agent 选择 map_summary] --> B[未来 TypeScript MCP server]
    B --> C[验证 projectId 和路径]
    C --> D[启动 MapAdapter inspect]
    D --> E[捕获 stdout JSON 与 stderr 日志]
    E --> F[检查退出码并转换为 MCP 工具结果]
    F --> A
```

当前接口约定已经为这层连接提供基础：

| 已有机制 | 接入 MCP 后的用途 |
| --- | --- |
| 命令名 `inspect` | 映射成只读工具 |
| JSON 摘要 | 转为 `structuredContent` |
| stderr 日志 | 不污染 MCP 协议 stdout |
| 非零退出码与错误 JSON | 转为工具执行错误 |
| 独立配置 | 服务端根据已配置项目解析真实路径 |
| 独立输出副本 | 写工具的候选输出基础 |

MCP 层还需要工具定义、参数 schema、目标客户端连接验证、超时和子进程输出限制。CLI 的本机路径配置不等于未来远程调用的授权机制；正式开放工具前会增加明确的项目边界。

修改出生点属于之后的写入能力：agent 查询对象后生成变更计划，服务端核对旧文件哈希和旧属性，再修改完整数据图并保存副本。P0 只验证无修改保存，尚未实现这项变更流程。

## 9. 先读哪些代码

| 顺序 | 文件 | 阅读重点 |
| --- | --- | --- |
| 1 | [Program.cs](../../src/MapAdapter/Program.cs) | 命令怎样进入功能；成功、失败怎样返回 |
| 2 | [MapDocument.cs](../../src/MapAdapter/MapDocument.cs) | 原始字节怎样进入库；哪些输入允许保存 |
| 3 | [MapSummary.cs](../../src/MapAdapter/MapSummary.cs) | 数据图怎样提取成你能看懂的实体 |
| 4 | [P0Experiment.cs](../../src/MapAdapter/P0Experiment.cs) | 完整实验步骤和输出文件 |
| 5 | [SemanticSnapshot.cs](../../src/MapAdapter/SemanticSnapshot.cs) | 类型、引用、数组和差异的表示 |

你现在可以先执行一次 `inspect` 看实体摘要，再对照 Hammer 中的出生点；无需反复运行 `roundtrip`。本次候选地图已生成，下一项验收是打开并另存副本，步骤见 [实验记录](../development/P0/P0实现与实验记录.md#hammer-验收步骤)。
