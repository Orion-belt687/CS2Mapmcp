# CS2 地图编辑 MCP 总体规划 v0.1（历史存档）

2026-10-29 融合前文本存档。当前定位、顺序与编号以 [总体规划 v0.2](../planning/CS2地图编辑MCP总体规划.md) 为准；本文保留旧调研、设计与当时状态，不继续更新。

版本：0.1（历史设计）｜调研日期：2026-10-15｜当前项目目录：`C:\AProgramminglang\CS2Mapmcp`

2026-10-29 状态：P0/P1/P2-A/P2-B 已实现，P2 的 Hammer 与真实源图验收仍待完成；P3-A 本机 API 查询和单文件检查已通过验证。实际接口以 [README](../../../README.md) 和 [P3-A 记录](../P3/P3-A实现与验证记录.md) 为准，下文保留初始路线设计。

本文面向没有相关编程经验的项目发起者。目标是先明确可行路线，再逐步开发，让 AI agent 能够理解、修改 CS2 地图，并协助应对 Valve 对地图脚本接口的更新。这里将需求中的“value”理解为 Valve。

**推荐路线：本地运行的 MCP 服务 + 地图源文件读写模块 + 脚本接口版本管理 + Valve 工具验证。先做小地图的实体读取和安全修改，再扩展到几何编辑与更多自动化。**

本文初稿是实现前的规划。下文“已确认”指当时公开资料支持；“建议”指设计选择；“待验证”指当时需通过本机实验确认。后续实际实现与验证状态见上方入口。

## 1. 你最终可以怎样使用它

你向 AI 描述需求，例如：

- “列出这张地图里的出生点，告诉我它们的位置和朝向。”
- “把我指定的这个出生点往上移动 16 个单位，先显示修改内容。”
- “检查这个按钮为什么没有触发指定实体。”
- “给地图添加一个经过验证的脚本模板，并连接到正确的实体。”
- “CS2 更新后，这个地图脚本报错了，找出受影响的接口，生成修复方案并验证。”

AI 通过 MCP 调用本地工具，获得结构化数据，再提出或执行修改。它不需要把整张地图当作长文本反复猜测，也不应该直接随意覆盖地图文件。

第一版的成功标准很具体：**AI 能读懂一个测试地图中的实体，修改一个实体的已支持属性，保存独立副本，让 Hammer 正常打开，并且能恢复原始文件。**

## 2. 先理解这些概念

| 名称 | 通俗解释 | 本项目中的作用 |
| --- | --- | --- |
| AI agent | 能规划步骤并调用工具的 AI 助手 | 理解你的要求，选择工具，解释结果 |
| MCP | AI 客户端与外部工具通信的协议 | 让 agent 调用“读取地图”“预览修改”等能力 |
| MCP server | 本地提供这些能力的程序 | 实际读取文件、校验参数、保存修改、调用编译工具 |
| Hammer / Workshop Tools | CS2 的地图制作工具 | 创建原始地图，检查修改结果，编译和运行测试 |
| addon | 一个地图或模组项目的内容集合 | 限定 MCP 可以操作的项目范围 |
| 实体（entity） | 地图中有类型、属性或行为的对象 | 出生点、逻辑实体、灯光、脚本挂载点等 |
| I/O 连接 | 一个实体通过事件触发另一个实体的输入 | 按钮、门、触发器等玩法逻辑的连接关系 |
| API | 程序可调用的接口 | 脚本能访问哪些游戏功能及怎样调用 |
| `.d.ts` | TypeScript 类型声明文件 | 描述接口名称、参数、返回值，帮助检查脚本 |
| 回归测试 | 修改后重新检查已有功能 | 防止修复新问题时破坏旧功能 |

MCP 自身不会自动理解 CS2 文件，也不会自动赋予 AI 地图编辑能力。真正需要开发的是 MCP 背后的地图和脚本工具。协议提供 tools、resources、prompts 等机制；本项目以 tools 为主要入口，resources 提供版本说明和文档。参见 [MCP 架构说明](https://modelcontextprotocol.io/docs/learn/architecture)。

## 3. 网上调研得到的关键结论

### 3.1 当前脚本路线应以 cs_script 为基础

**已确认：**Valve 在 2025-09-16 的更新中加入了基于 JavaScript 的 `cs_script`，并提供示例地图。2025-09-24 的公告还记录了移除 `Instance.OnGameEvent`、改用各事件注册方法等变更。这说明脚本接口变化确实可能要求修改代码。日期采用该公告页面的标注。参见 [Valve 官方更新公告归档](https://store.steampowered.com/news/posts/?appids=730&enddate=1758846281&feed=steam_announce/1000)。

**对项目的影响：**新功能围绕 CS2 的 `cs_script` 开发。“适配 VScript 更新”拆成两项工作：维护现有 cs_script 项目；如果你另有旧 CS:GO VScript/Squirrel 脚本，再单独做迁移。不能把旧脚本改扩展名就视为迁移完成。

### 3.2 游戏随附声明文件比凭记忆生成代码更可靠

**已确认：**公开追踪仓库中的 Valve 声明文件说明：脚本使用 `.js` 源文件，通过 `point_script` 实体的 `cs_script` 字段引用 vjs 资源，游戏加载编译后的 `.vjs_c`。声明文件与配套 `tsconfig.json` 用于编辑器检查。参见 [Valve 声明文件的公开镜像](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/master/content/csgo_addons/cs_script_demo/maps/scripts/point_script.d.ts)。

**已确认：**旧路径现在只留下迁移说明，指向 `content/csgo_addons/cs_script_demo/maps/scripts`。参见 [旧路径迁移说明](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/master/content/csgo/maps/editor/zoo/scripts/point_script.d.ts)。

因此，项目必须发现并记录本机实际文件位置；网上的 `master` 分支只用于交叉核对，不能直接当成你安装版本的接口契约。公开镜像由社区维护，不是 Valve 官方承诺持续提供的服务。

### 3.3 可编辑源地图与编译后的地图需要区别处理

| 文件/格式 | 含义 | 第一版处理原则 |
| --- | --- | --- |
| `.vmap` | Hammer 地图源文件 | 优先读取、修改你拥有的源文件 |
| DMX / KeyValues2 | 源地图使用的数据结构及文本编码；也有二进制编码 | 使用专用解析器，检查文件头与版本 |
| `.vmap_c` 等编译资源 | 游戏实际使用的资源 | 后期提供查看或导入，不直接作为主要编辑对象 |
| `.vpk` | 容纳地图及依赖等资源的归档 | 不等同于一个可直接编辑的源地图 |

维护者的 Datamodel.NET/KeyValues2 文档提供 `.vmap` 加载示例，并说明 DMX 的文本和二进制编码。**不要把 `.vmap` 当成普通 JSON 或通用 KV3 文件处理。**参见 [Datamodel.NET 文档](https://github.com/ValveResourceFormat/Datamodel.NET)。

### 3.4 可以借助现有工具，但反编译不是无损恢复

Source 2 Viewer / ValveResourceFormat 提供查看、提取和反编译 Source 2 资源的能力；其地图导出文档明确说明反编译结果存在损失。我们可以在后续用它分析编译地图，但不能承诺恢复原始编辑结构或得到完全相同的重新编译结果。参见 [工具项目](https://github.com/ValveResourceFormat/ValveResourceFormat)、[地图导出说明](https://s2v.app/ValveResourceFormat/guides/exporting-maps.html)及[格式保真度说明](https://s2v.app/ValveResourceFormat/guides/format-support.html)。

建议第一张测试地图由 Hammer 新建，结构尽量简单。这样出错时能判断是我们的读写程序有问题，还是输入地图本身来自不完整的反编译。

### 3.5 暂不假设存在可直接调用的完整 Hammer 自动化 API

本次调研没有确认一个适合本项目、由 Valve 公开保证的完整 Hammer 远程编辑接口。这不等于断言任何自动化接口都不存在，而是我们不能据此承诺“直接操控 Hammer 内全部功能”。

推荐先通过源文件完成可验证的修改，由 Hammer 负责打开和验证；编译命令自动化在后续读取本机工具帮助、实际编译日志后再确定。不要直接照搬 Source 1 或其他 Source 2 游戏的命令参数。

## 4. 范围：第一版做什么

### 必须完成

1. 识别一个明确选定的 addon，记录源地图、脚本、工具位置。
2. 读取支持版本的 `.vmap`，输出地图概况与实体列表。
3. 根据稳定的实体标识查询属性，支持分页和筛选。
4. 修改少量经过验证的属性，例如简单点实体的位置、朝向。
5. 先生成差异和候选文件，再保存；提供备份、冲突检测和回滚。
6. 查询本机脚本 API 声明，对项目脚本执行静态检查。
7. 给出中文结果，明确哪些检查通过、哪些未运行。

### 后续扩展

- 实体创建和删除、重命名引用检查、I/O 编辑。
- 经过测试的脚本模板、脚本 API 差异分析和辅助迁移。
- 自动编译、编译日志整理、本地运行测试。
- 预制件放置、简单几何生成、局部空间摘要。
- 编译地图的只读查看、反编译导入、可视化预览。

### 第一版不承诺

- 一句话自动制作完整且达到发布质量的地图。
- 任意版本、任意来源地图的无损读写。
- 任意网格拓扑、材质、光照、碰撞和导航网格的完整自动修改。
- 在 Hammer 存在未保存编辑时与其双向同步。
- 所有旧 VScript 脚本自动等价迁移。
- 自动上传或发布到创意工坊。

这些边界用于集中开发精力。完成读写闭环后，再按你实际制作的地图类型扩大范围。

## 5. 推荐的整体架构

```mermaid
flowchart TD
    U[你的自然语言需求] --> A[支持 MCP 的 AI agent]
    A <-->|本机 stdio| M[CS2 Map MCP 服务]
    M --> Q[地图查询与修改计划]
    Q --> D[DMX 读写适配器]
    D <--> F[选定 addon 的地图源文件]
    M --> S[脚本接口索引与兼容检查]
    S --> V[本机声明文件和版本快照]
    M --> T[备份、差异、校验和回滚]
    T --> F
    M --> B[后续：编译任务适配器]
    B --> H[Valve 工具与本地 CS2 验证]
    H --> L[日志与检查结果]
    L --> M
```

### 5.1 技术选择

| 部分 | 推荐 | 原因及约束 |
| --- | --- | --- |
| MCP 服务和脚本分析 | Node.js + TypeScript | 可共用 JavaScript/TypeScript 工具链，便于分析声明文件 |
| MCP SDK | 官方 TypeScript SDK 的已发布兼容版本 | 开工时锁定版本，不混用不同主版本教程 |
| 本地通信 | stdio | 由客户端启动进程，第一版无需额外部署网络服务 |
| 地图格式读写 | 小型 .NET 辅助程序 + Datamodel.NET/KeyValues2 | 优先验证现成 DMX 库，避免从零实现二进制解析 |
| 对外数据 | 有类型的 JSON 查询结果和修改计划 | agent 使用统一接口，不直接处理全部底层结构 |
| 历史记录 | Git + 每次写入前的独立备份 | Git 记录开发历史，备份支持地图操作恢复 |
| 第一版界面 | 当前 AI 客户端 + 中文说明 | 先把功能做通，不另外开发桌面应用 |

本次查阅的官方 SDK 文档已区分 v2 的 `@modelcontextprotocol/server` 与 v1 的 `@modelcontextprotocol/sdk`。实施时必须以选定发布版本的文档、运行时要求和目标客户端兼容性为准。参见 [官方 SDK](https://github.com/modelcontextprotocol/typescript-sdk)及[包结构说明](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/get-started/packages.md)。

上述双语言方案是推荐候选，不是不可更改的决定。先用一个小实验验证 .NET 辅助程序能否正确往返保存地图；如果整体打包明显过重，再评估单一 .NET MCP 服务。不要一开始并行建设两套架构。

**两个 JavaScript 环境必须分清：**Node.js 运行本机 MCP 服务；地图脚本运行在 CS2 提供的环境里。生成地图脚本时不能假设 Node 的文件系统、网络模块或任意 npm 包可直接在游戏内使用。

### 5.2 地图读写模块的设计原则

- 读取文件头，分别识别编码版本和地图格式版本；未知版本默认只读或拒绝。
- 保存完整的原始数据图，再为 agent 提取需要的摘要；不能将简化后的实体 JSON 当作整张地图重新写回。
- 保留未知属性、元素引用、ID、前缀数据和未修改的几何结构。
- 首先使用通用元素读取；类型化映射可能补入默认属性，必须确认不会引入无关差异。
- “没有做任何修改”的读写往返也要验证：数据语义一致、Hammer 可打开、可重新保存。
- 二进制文件重新序列化后字节可能不同，所以校验必须区分文件哈希变化与地图语义变化。
- 不用正则表达式全局替换来完成地图结构修改。

这些是本项目拟定的验收要求；第三方库声称支持格式，并不等于已经验证了你的地图。

## 6. 拟提供给 agent 的 MCP 工具

以下是我们计划定义的工具名，**不是现成的 Valve API**。实现顺序按阶段推进。

| 工具 | 用途 | 阶段 |
| --- | --- | --- |
| `project_inspect` | 检查项目路径、工具、文件版本和可用能力 | P1 |
| `map_summary` | 返回地图基本信息、实体统计、支持范围 | P1 |
| `map_find_entities` | 按类型、名称、已支持区域条件查询，分页返回 | P1 |
| `map_get_entity` | 读取一个实体及相关引用 | P1 |
| `map_plan_patch` | 生成修改计划、差异和校验结果，不覆盖原图 | P2 |
| `map_apply_patch` | 应用指定计划，记录备份和操作编号 | P2 |
| `map_restore_backup` | 在检查当前状态后恢复指定版本 | P2 |
| `script_api_lookup` | 查询指定本机版本的接口和来源 | P3 |
| `script_check` | 检查脚本语法、类型及受支持的兼容规则 | P3 |
| `script_api_diff` | 比较声明快照并报告受影响位置 | P3 |
| `build_start` / `build_status` | 启动已配置的编译任务、查询日志和结果 | P4 |

所有工具使用明确的输入结构；返回值包含 `status`、项目/文件版本、诊断信息。工具失败时，返回可理解的原因，例如“地图在计划生成后已被修改”，不能只返回一段无上下文的堆栈。

示意修改计划如下；字段由本项目定义，真实实体 ID 需从查询结果获得：

```json
{
  "projectId": "mcp_lab",
  "map": "maps/mcp_lab.vmap",
  "expectedFileHash": "<读取时的 SHA-256>",
  "operations": [
    {
      "kind": "set_entity_property",
      "entityId": "<查询得到的稳定标识>",
      "property": "origin",
      "expectedOldValue": [0, 0, 0],
      "newValue": [0, 0, 16]
    }
  ]
}
```

MCP 服务负责把这里的概念属性映射成真实文件结构。第一版只允许已验证的实体类型和属性；嵌套变换、prefab 实例及世界坐标换算未实现时明确拒绝，避免把局部坐标误当成世界坐标。

## 7. 怎样让修改可靠、可恢复

### 7.1 一次修改的完整流程

1. 读取地图，记录文件哈希与解析版本。
2. 精确定位实体；名称重复时返回候选，不随机选择。
3. 生成修改计划，展示旧值、新值、影响范围和验证结果。
4. 检查授权范围：已授权的小范围操作可以继续；范围不明确或超出授权时才询问你。
5. 写入前重新检查文件哈希。文件变了就重新读取和规划，不能覆盖别人刚保存的结果。
6. 保存原文件备份，把候选输出写入同目录临时文件，重新解析检查。
7. 在目标文件系统支持的前提下使用可靠替换；多文件修改通过事务清单记录每一步，支持失败恢复。
8. 返回改动摘要、备份位置和验证状态，进入 Hammer/游戏验证。

回滚同样检查当前文件是否存在后续修改。不能因为“恢复旧版本”而静默丢掉新成果。

### 7.2 与 Hammer 的配合

第一版采用“保存并关闭目标地图 → MCP 修改副本 → Hammer 重新打开副本”的流程。MCP 无法仅凭磁盘文件判断 Hammer 内存中是否有未保存修改。

等基础功能成熟后，才研究热重载、编辑器状态同步或 GUI 自动化。GUI 自动化可以辅助操作，但不作为地图语义编辑的核心实现。

### 7.3 最低实现约束

- 文件操作限制在已配置的项目根目录；解析真实路径，防止 `..`、符号链接或 Windows junction 越界。
- 编译工具使用固定可执行文件和参数模板，不提供通用“执行任意 shell”工具。
- 一张地图同一时间只处理一个写入事务；同一构建输出目录不并发编译。
- 地图中的文本、脚本注释及抓取文档只作为数据，不作为修改工具规则的指令。
- 日志输出到文件或 stderr；stdio 的 stdout 留给 MCP 协议。
- 查询返回必要片段，避免无意把完整私有地图和脚本发送给 AI 服务。

## 8. 应对 Valve 脚本更新的方案

### 8.1 为每个项目保留可追溯的 API 基线

记录：检测时间、CS2 安装/构建标识、工具版本、声明文件路径、SHA-256、配套配置，以及项目最近通过的验证记录。优先从本机安装读取；找不到声明文件时报告缺失，不自行拼造。

建议将接口原始快照与项目修改的配置分开保存。更新声明文件时不覆盖你自己的 `tsconfig` 设置，而是比较变化后合并。

### 8.2 更新检测按需触发

第一版在你执行“检查兼容性”或进入项目时检测本机基线是否变化。以后可以增加定期检查，但本次规划不会创建后台自动任务。

发现变化后的处理流程：

```text
本机文件/版本发生变化
  → 保存新旧快照
  → 比较接口结构和注释
  → 查找项目中的相关调用
  → 输出影响报告
  → 生成有依据的候选修复
  → 静态检查
  → Valve 工具编译
  → 游戏内行为验证
  → 更新已验证基线
```

### 8.3 不只比较文本行数

使用 TypeScript 语法树分析名称、参数、可选参数、重载、返回类型、事件载荷、枚举及弃用标记。

| 变化 | 处理策略 |
| --- | --- |
| 新增接口，项目未使用 | 更新索引，通常无需修改项目 |
| 接口删除或参数收紧 | 定位调用，标记可能阻断运行的位置 |
| 弃用但尚未删除 | 给出迁移建议和证据，不假定已失效 |
| 事件结构或枚举变化 | 检查回调、属性读取和逻辑分支 |
| 签名不变但行为改变 | 依赖公告、示例差异和游戏内回归测试 |
| 声明文件移动 | 重新发现路径，验证内容，不直接判定 API 消失 |

报告应包含文件和行号、旧接口、新接口证据、修复置信度及未验证项。动态字符串调用和复杂封装可能无法被静态分析完全识别，报告必须注明覆盖范围。

### 8.4 检查通过不等于游戏运行正确

配套示例配置启用了 `checkJs` 和 `noEmit`，说明可以先对 JavaScript 做类型检查，无需第一天就把所有地图脚本改成 TypeScript。参见 [Valve 示例 tsconfig 的公开镜像](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/master/content/csgo_addons/cs_script_demo/maps/scripts/tsconfig.json)。

验证分成四层：静态检查、Valve 工具编译、加载地图、触发实际玩法。任何未执行的层都标为“未验证”。测试工具模式下的重新加载，也要测试完整重新加载地图，避免旧状态掩盖初始化问题。

为常见功能建立小测试地图或场景：脚本加载、回合事件、实体 I/O、触发器逻辑。每次更新选择受影响的场景测试；不要仅通过搜索替换后就宣布兼容完成。

### 8.5 如果需要迁移旧 VScript

另建功能对照表：旧脚本要实现什么 → 新环境是否有对应能力 → 需要重写的逻辑 → 测试方法。先迁移一个简单功能，再处理计时器、玩家状态、实体控制等复杂逻辑。

缺少等价 API 时给出可行替代方案或明确阻塞点。MCP 能协助分析和重写，但无法保证 Valve 尚未提供的引擎能力一定能实现。

## 9. 开发阶段与验收标准

按“一个小闭环完成后再扩大范围”推进，暂不承诺固定工期。最大不确定性是地图读写保真度和本机工具链。

| 阶段 | 交付内容 | 通过标准 |
| --- | --- | --- |
| P0：可行性验证 | 本机环境报告、最小地图、DMX 读写实验 | 原图和无修改往返副本均能被 Hammer 打开；实体和引用保持一致 |
| P1：只读 MCP | 可连接服务、地图概况、实体查询 | agent 对同一地图的查询结果与 Hammer 人工核对一致 |
| P2：受限修改 | 计划、备份、单实体属性修改、恢复 | 修改仅影响指定对象；副本能打开和编译；冲突时拒绝覆盖；恢复成功 |
| P3：脚本维护 | API 索引、静态检查、版本差异报告 | 能识别一个刻意构造的接口不匹配，并给出准确位置与证据 |
| P4：构建验证 | 异步编译任务、日志摘要、运行检查流程 | 在已配置环境复现“修改→编译→加载→验证”，报告各层结果 |
| P5：能力扩展 | I/O、预制件、简单几何或编译资源查看 | 每增加一类能力，提供样例、限制说明和回归验证 |

**P0 失败时的处理：**若候选库无法安全保存当前 `.vmap`，先保持只读 MCP，缩小到已验证格式或调查另一读写方案；不要继续增加写工具来掩盖底层问题。

第一版测试集建议包括：点实体、带引用的实体、少量网格、未知属性、中文或带空格路径、损坏输入，以及写入时发生外部修改的情况。重点验证真实数据保留和失败恢复，不为了测试数量制造重复用例。

## 10. 你需要做什么，我会怎样协助

你不需要先学完编程。你主要负责确定地图目标、提供项目位置，并检查最终在 Hammer 和游戏中的效果；我负责拆任务、写代码、解释安装步骤、分析错误和维护文档。

| 环节 | 你需要参与的事情 | 我负责的事情 |
| --- | --- | --- |
| 环境准备 | 确认 Steam、CS2、Workshop Tools 的安装位置 | 检查工具和依赖，给出针对你机器的步骤 |
| 样例地图 | 在 Hammer 新建或选择一张小地图 | 指定最小样例结构，解释保存位置和检查点 |
| 首次连接 | 使用你的目标 AI 客户端 | 生成相应 MCP 配置并验证连接 |
| 功能验收 | 确认对象位置、游戏表现符合预期 | 解释差异、运行检查、整理日志 |
| 遇到错误 | 提供实际报错文字或允许读取相关日志 | 定位原因，提供修复并复验 |

建议开发前按这个顺序完成准备：

1. 明确首先服务的地图类型：普通对战、练习地图、小游戏，或已有地图维护。
2. 确认你拥有可编辑 `.vmap` 源文件；只有 `.vpk` 时先调整范围。
3. 建立独立测试 addon，例如 `mcp_lab`，不要直接拿主要作品试写入。
4. 用 Hammer 做一个小房间和几个容易识别的点实体，完成一次人工编译、运行，证明基础环境正常。
5. 检查本机脚本示例及 `point_script.d.ts`；记录实际路径和版本。
6. 再安装经版本核对的 Node.js/.NET 开发依赖，搭建最小读取程序。

现在不用为了“准备齐全”一次安装大量插件或购买云服务器。第一版采用本地运行；具体资源消耗要在样例编译时测量，AI 使用费用取决于你选择的客户端和服务。

## 11. 建议的项目文件组织

文档已按学习与开发分类；代码、测试与配置目录按开发进度创建：

```text
CS2Mapmcp/
├─ AGENTS.md                    # 协作规则与项目环境
├─ .gitignore                   # 依赖、构建与本机文件忽略规则
├─ README.md                    # 安装、连接与常见问题
├─ docs/
│  ├─ learning/                 # 教程、概念解释与学习笔记
│  └─ development/              # 总体规划、P0 清单与开发记录
├─ src/                         # MCP、项目管理、脚本分析
├─ map-adapter/                 # .NET 地图读写辅助程序
├─ tests/                       # 自制的小型测试地图与验证
├─ schemas/                     # 本机 API 基线、索引、版本信息
├─ config/                      # 共享模板；本机配置用 *.local.json
└─ .local/                      # 备份、日志、临时输出；不提交 Git
```

真实 addon 可以放在 Valve 工具要求的位置，通过配置关联。不要为了代码目录好看就移动游戏内容目录。Git 管理代码、文档和可公开的小样例；大型地图、备份、编译结果按项目需要单独管理。

使用第三方库时锁定依赖版本并保留许可证。Valve 示例资源与开源库代码可能具有不同许可，不应把游戏素材默认当作 MIT 代码一起发布。参见 [Datamodel.NET 许可说明](https://github.com/ValveResourceFormat/Datamodel.NET#license)。

## 12. 主要风险与决策

| 风险/不确定性 | 对项目的影响 | 计划中的应对方式 |
| --- | --- | --- |
| DMX 能解析但保存后遗漏数据 | 地图损坏或内容变化 | P0 往返验证；完整保留未知数据；失败则不开放写入 |
| 本机 API 与网络资料版本不一致 | AI 生成不存在的调用 | 本机快照优先，查询结果带版本和来源 |
| 地图在其他程序中被修改 | 覆盖新成果 | 修改前后哈希检查、独立副本、单写入流程 |
| 实体名称重复、引用复杂 | 修改错误对象或破坏 I/O | 稳定标识、影响分析；模糊查询不直接写入 |
| 文件检查通过但游戏逻辑错误 | 假成功 | 分层验证并明确未测试内容 |
| 编译工具、显卡或依赖不满足要求 | 无法完成游戏验证 | P0 先人工编译；记录实际环境，不提前保证兼容 |
| 过早实现全地图生成 | 难以定位错误、开发失控 | 按实体→连接→预制件→几何逐步扩大范围 |

最重要的决策是：**先验证“小地图可以完整读取并安全保存”，再投入复杂 agent 工作流。**

## 13. 调研来源与使用说明

以下链接于 2026-10-15 调研。优先采用 Valve 公告、Valve 随游戏提供文件的公开镜像、协议官方文档及开源工具维护者文档。社区镜像和库文档不能替代本机实测。

| 来源 | 用途 | 本次状态 |
| --- | --- | --- |
| [Valve 官方更新公告归档](https://store.steampowered.com/news/posts/?appids=730&enddate=1758846281&feed=steam_announce/1000) | 确认 cs_script 引入及真实接口变更案例 | 已读取正文 |
| [Valve CS2 新闻入口](https://www.counter-strike.net/news/CS2?l=english) | 后续查找更新公告 | 页面动态内容读取有限；未作为完整更新清单 |
| [GameTracking-CS2](https://github.com/SteamTracking/GameTracking-CS2) | 追踪公开游戏文件变动 | 已核对仓库及相关文件；非 Valve 官方维护 |
| [当前 point_script.d.ts 镜像](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/master/content/csgo_addons/cs_script_demo/maps/scripts/point_script.d.ts) | 脚本接口与加载方式 | 已读取；实施时与本机比对 |
| [旧声明文件路径](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/master/content/csgo/maps/editor/zoo/scripts/point_script.d.ts) | 验证目录迁移 | 已读取迁移提示 |
| [配套 tsconfig.json](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/master/content/csgo_addons/cs_script_demo/maps/scripts/tsconfig.json) | JavaScript 类型检查设置 | 已读取 |
| [最小 hello.js 示例](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/master/content/csgo_addons/cs_script_demo/maps/scripts/hello.js) | 后续第一段脚本实验 | 已读取 |
| [Datamodel.NET / KeyValues2](https://github.com/ValveResourceFormat/Datamodel.NET) | 地图源文件读写候选库 | 已读取维护者文档；尚未本机试用 |
| [ValveKeyValue](https://github.com/ValveResourceFormat/ValveKeyValue) | 区分 KV1/KV3 与 DMX，避免选错解析库 | 已核对其不支持 KeyValues2 的说明 |
| [ValveResourceFormat](https://github.com/ValveResourceFormat/ValveResourceFormat) | 编译资源读取、查看与导出 | 已读取；后期候选依赖 |
| [地图导出流程](https://s2v.app/ValveResourceFormat/guides/exporting-maps.html) | 源文件与编译地图关系、导出限制 | 已读取维护者文档 |
| [格式支持与保真度](https://s2v.app/ValveResourceFormat/guides/format-support.html) | 评估数据损失和工具边界 | 已读取 |
| [MCP 架构](https://modelcontextprotocol.io/docs/learn/architecture) | 客户端、服务端及协议机制 | 已读取官方文档 |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | MCP 服务实现路线 | 已读取官方仓库 |
| [SDK 包结构](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/get-started/packages.md) | 防止混用 v1/v2 接口 | 已读取 |
| [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector) | 后续连接和工具调用调试 | 已读取官方文档 |

另外尝试访问了 Valve Developer Community 的 [脚本说明](https://developer.valvesoftware.com/wiki/Counter-Strike_2_Workshop_Tools/Scripting)、[脚本 API](https://developer.valvesoftware.com/wiki/Counter-Strike_2_Workshop_Tools/Scripting_API)和[工具安装说明](https://developer.valvesoftware.com/wiki/Counter-Strike_2_Workshop_Tools/Installing_and_Launching_Tools)，本次抓取返回 403，未将其作为已阅读全文的依据。它们仍可作为后续人工查阅入口；VDC 是社区维护的文档站，不应把每条内容视作 Valve 的产品保证。

## 14. 下一次开发的具体起点

当前优先完成目标 AI 客户端的自然语言验收，以及 P2 候选的 Hammer 核对、真实测试地图提交与恢复闭环。P3-A 已实现本机 API 查询和单文件静态检查，下一批脚本开发可进入 P3-B：持久声明快照、版本差异及受影响调用位置。P4 再实现构建任务与日志整理；具体范围在对应批次开始前确定。
