# MCP 技术详解与 CS2 地图项目实践

版本：0.1｜资料核对日期：2026-10-15｜适合读者：没有相关编程经验，希望理解项目怎样工作的你

配套文档：[CS2 地图编辑 MCP 总体规划](../development/planning/CS2地图编辑MCP总体规划.md)。

**MCP 是让 AI 应用以统一方式发现和调用外部能力的通信协议。我们要开发的，是一个通过 MCP 暴露 CS2 地图查询、修改和脚本检查能力的本地程序。**

本文前半部分解释协议，后半部分给出本项目的工程设计。标为“项目设计”的工具名、配置项、数据结构均是我们的拟定方案；代码用于讲解，尚未安装依赖、运行或验证地图操作。

关于版本：本次查阅时，官方 `latest` 指向 **2026-07-28**。该版与 2025 年教程存在明显差异。本文会区分新版协议、旧版兼容方式和 SDK 使用方式；实际开发仍需确认你的目标客户端支持什么。参见 [当前版本规范](https://modelcontextprotocol.io/specification/2026-07-28)。

## 阅读路线

- 想先理解它是什么：读第 1～4 节。
- 想知道程序怎样通信：读第 5～8 节。
- 想知道我们的 CS2 工具怎么实现：读第 9～14 节。
- 想了解安装、调试和学习顺序：读第 15～18 节。

不需要背诵所有英文名称。先理解每个部件负责什么，再看例子里的数据流。

## 1. 为什么需要 MCP

### 1.1 AI 能写出代码，并不代表它已经操作了你的地图

假设你说：“把地图中指定的出生点抬高 16 个单位。”

单纯的语言模型可以解释做法，但要实际完成任务，还需要程序读取文件、找出对象、修改坐标、保存并检查结果。这些操作需要明确的工具。

如果每个 AI 客户端都用自己的方式接入工具，我们的 CS2 工具就可能需要为每个客户端重新写连接代码。MCP 统一了工具发现、参数描述、调用和结果传递的规则。

它统一的是外部接口；内部仍需实现真正的地图读写逻辑。可以把它理解为：AI 应用和地图工具约定了一套共同的“请求表单”和“结果表单”。

### 1.2 它带来哪些实际收益

对这个项目，主要收益是三点：

1. **可复用。**同一个地图服务可以面向不同的兼容客户端，减少重复集成。
2. **可约束。**我们可以只开放“查询实体”“应用已校验计划”等明确操作。
3. **可观察。**每次调用都有名称、参数、结果，方便解释和排错。

代价也存在：需要维护协议连接、输入输出格式和客户端兼容性。对于一次性的小脚本，MCP 不一定必要；对于你希望长期交给 agent 使用的一组地图能力，它更有价值。

### 1.3 MCP 不负责哪些事情

MCP 本身不会训练 AI、保存全部对话、理解 DMX 格式、修复脚本，或自动赋予文件权限。它也不要求服务端内部再运行一个大模型。

我们的第一版可以完全没有模型 API 调用：外部 agent 负责推理，服务端负责确定性的读写和检查。这样更容易定位问题，也不需要给地图服务额外配置模型 API 密钥。

## 2. 一次使用中有哪些参与者

官方架构区分 **host、client、server**。它们是不同职责，不一定是三个独立窗口。参见 [MCP 架构说明](https://modelcontextprotocol.io/docs/learn/architecture)。

| 部件 | 你可以怎样理解 | 在本项目中的职责 |
| --- | --- | --- |
| 用户 | 提出目标的人 | 决定要改什么，判断游戏效果是否符合预期 |
| 模型 / agent | 分析问题、选择下一步的部分 | 查询实体、解释差异、根据检查结果调整方案 |
| Host，宿主应用 | 你正在使用的 AI 应用 | 管理对话、模型调用、工具展示、权限和用户交互 |
| MCP client | 宿主内负责说 MCP“语言”的连接模块 | 连接服务、发现能力、发出请求、接收结果 |
| MCP server | 我们开发的本地服务 | 接收工具调用，执行项目逻辑并返回结果 |
| 地图适配器 | 理解地图文件的专业模块 | 将 DMX 数据转换为可查询结构，保留原数据并写回 |
| Hammer / CS2 | 地图的实际使用环境 | 检验文件能否编辑、编译和运行 |

```mermaid
flowchart LR
    U[你] --> H[AI 宿主应用]
    H <--> L[语言模型]
    H --> C[MCP client]
    C <-->|MCP 消息| S[本地 CS2 MCP server]
    S --> D[地图读写模块]
    D <--> F[地图源文件]
    S --> A[脚本分析模块]
    S --> B[构建任务模块]
    B --> V[Valve 工具]
```

在我们的推荐部署中，MCP client 和 server 运行在你的电脑上。模型可能由云服务提供，也可能本地运行，取决于宿主。**本地 MCP 并不等于整个 AI 流程完全离线：返回给模型的工具结果可能会发送到模型服务。**

服务通常只收到工具参数和协议元信息，不会因为建立连接就自动获得完整聊天历史。因此，“刚才那张地图”不能只存在于人类对话里；调用参数应包含明确的 `projectId` 和地图标识。

## 3. MCP、普通 API、命令行、提示词分别是什么

| 技术 | 主要回答的问题 | 在本项目中的位置 |
| --- | --- | --- |
| 普通函数 / 库 | 程序内部如何完成计算或读写？ | DMX 解析、坐标检查、哈希计算 |
| 命令行工具 CLI | 怎样从终端启动一个功能？ | 地图辅助程序、编译工具、人工调试入口 |
| HTTP API | 怎样通过网络请求访问一个服务？ | 后续远程部署时可能使用 |
| 模型的工具调用 | 模型怎样表达“我要调用某个功能”？ | 宿主将模型意图转成实际调用 |
| MCP | 宿主怎样统一发现并使用外部能力？ | 我们对 AI 客户端提供的连接接口 |
| 提示词 / 工作流程说明 | 告诉 agent 应怎样思考和操作？ | 解释先查对象、再预览修改、最后验证 |

这些可以组合。MCP 工具内部可以调用库，也可以调用 CLI；一个 CLI 也可以在不连接 AI 的情况下运行。

我们应该把核心地图逻辑与 MCP 分离：即使没有 agent，也能直接测试“读取地图”和“应用计划”。这样模型没有调用工具时，仍能判断究竟是地图代码出错，还是客户端连接出了问题。

## 4. 三类核心能力：Tools、Resources、Prompts

### 4.1 Tools：请求程序完成一件事

Tool 是具名的可调用能力。服务器用 `tools/list` 提供定义，客户端用 `tools/call` 调用。定义包含名称、用途描述和输入结构，也可以描述输出结构。参见 [Tools 规范](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)。

本项目的例子：

- `map_find_entities`：查找出生点。
- `map_plan_patch`：计算修改计划。
- `map_apply_patch`：应用已保存的计划。
- `script_check`：检查脚本。

Tool 不一定会修改东西，查询也适合做成 tool。设计重点是把使用条件写清楚，例如“查询前 50 个匹配实体，返回 ID 与地图快照；不修改文件”。

### 4.2 Resources：提供可读取的资料

Resource 用 URI 标识一份内容，可通过 `resources/read` 获取；资源列表和模板可以帮助客户端发现内容。具体怎样展示、何时加入模型上下文，由宿主决定。参见 [Resources 规范](https://modelcontextprotocol.io/specification/2026-07-28/server/resources)。

项目设计示例：

```text
cs2map://projects/mcp_lab/summary
cs2map://api/baselines/api-001/point-script
cs2map://operations/op-001/report
```

这里的 `cs2map://` 是我们定义的资源地址方案，不是互联网上已经存在的网站。服务端收到 URI 后，根据内部规则找到内容。

发布一个 resource 不代表 AI 一定会读取它。因此，关键接口查询还应有 `script_api_lookup` 工具，不能把“客户端自动加载所有文档”作为正确运行的前提。

### 4.3 Prompts：提供可复用的操作引导

Prompt 是服务端提供的参数化消息模板，可以通过 `prompts/list` 和 `prompts/get` 发现、获取。它通常面向用户主动选择的工作流程。参见 [官方 Prompts 规范源码](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/server/prompts.mdx)。

我们可以提供“检查地图逻辑”“分析脚本兼容性”等模板，提示 agent 先读哪些数据、按什么顺序验证。

模板不会自动执行全部步骤，也不能代替服务端的文件校验。即使 agent 忘了读模板，写入接口仍必须检测文件冲突。

### 4.4 第一版怎样选

| 需求 | 优先方案 | 原因 |
| --- | --- | --- |
| 查询实体、检查脚本 | Tool | 参数明确，结果可直接继续使用 |
| 查看 API 基线、完整报告 | Resource + 查询工具 | 既便于阅读，也兼顾客户端差异 |
| 引导一套诊断流程 | Prompt，后加 | 可以提升便利性，但不作为核心依赖 |
| 地图三维交互界面 | 后续再评估 | 属于额外界面工程，MCP 基础连接不会自动提供 |

## 5. 程序之间实际传递什么

### 5.1 JSON 是一种数据表示方法

下面是一小段数据，不是自然语言指令，也不是地图文件本身：

```json
{
  "projectId": "mcp_lab",
  "entityId": "ent-demo-01",
  "position": [128, 64, 32]
}
```

`projectId` 是键，`"mcp_lab"` 是字符串值；`position` 的值是由三个数字组成的数组。程序依据键名取值，不需要像人一样猜测一句话的含义。

我们的内部数据还会记录坐标空间、地图快照和格式版本，避免“位置”含义不明确。

### 5.2 JSON-RPC 给数据加上“调用信封”

MCP 使用 JSON-RPC 2.0 消息。请求含有方法与请求 ID，响应使用相同 ID 对应回去；通知没有请求 ID，也不要求对方返回响应。参见 [基础消息规范](https://modelcontextprotocol.io/specification/2026-07-28/basic)。

以下是 **2026-07-28 协议的示意调用**，项目和实体均为虚构。缩进仅用于阅读，stdio 实际发送时会序列化成单行。

```json
{
  "jsonrpc": "2.0",
  "id": 41,
  "method": "tools/call",
  "params": {
    "name": "map_get_entity",
    "arguments": {
      "projectId": "mcp_lab",
      "mapId": "map-demo",
      "entityId": "ent-demo-01"
    },
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": {
        "name": "example-map-host",
        "version": "0.1.0"
      },
      "io.modelcontextprotocol/clientCapabilities": {}
    }
  }
}
```

逐层看：

- `jsonrpc`：使用的消息格式版本。
- `id`：这次通信的编号；不是实体编号，也不是事务编号。
- `method`：MCP 定义的方法，此处为调用工具。
- `name`：我们定义的工具名。
- `arguments`：工具的业务参数。
- `_meta`：协议元信息；与地图属性分开。

一个对应的成功响应可以是：

```json
{
  "jsonrpc": "2.0",
  "id": 41,
  "result": {
    "resultType": "complete",
    "_meta": {
      "io.modelcontextprotocol/serverInfo": {
        "name": "cs2-map-mcp",
        "version": "0.1.0"
      }
    },
    "isError": false,
    "content": [
      {
        "type": "text",
        "text": "{\"entityId\":\"ent-demo-01\",\"origin\":[128,64,32],\"coordinateSpace\":\"world\",\"snapshotId\":\"snap-demo-01\"}"
      }
    ],
    "structuredContent": {
      "entityId": "ent-demo-01",
      "origin": [128, 64, 32],
      "coordinateSpace": "world",
      "snapshotId": "snap-demo-01"
    }
  }
}
```

`content` 是展示内容；`structuredContent` 是程序易于读取的数据。这里同时给出 JSON 文本与结构化对象，方便兼容不同客户端。返回格式依据 [工具结果规范](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#structured-content)。

注意三种“完成”不同：消息请求处理完毕、地图文件成功保存、地图在游戏中验证成功。这个查询结果只证明查询完成。

### 5.3 SDK 帮我们处理协议细节

SDK 是供开发者调用的程序库。它负责消息解析、方法分派、协议封装等工作；我们主要注册工具和实现函数。

在当前 TypeScript SDK v2 的高层接口中，`resultType` 等通信层字段由 SDK 处理，业务函数通常返回 `content` 等结果。**抓包看到的 JSON 与回调函数返回的对象，不必逐字段相同。**参见 [SDK 的协议版本适配说明](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28)。

## 6. 程序怎样连接：stdio 与 HTTP

### 6.1 第一版采用 stdio

stdio 是标准输入、标准输出等进程通信通道。宿主启动我们的服务进程，将请求写入它的 `stdin`，从 `stdout` 读取结果。协议消息采用 UTF-8、逐行传输；调试日志应写入 `stderr`。参见 [stdio 规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)。

```text
宿主程序启动 cs2-map-mcp
       │
       ├─ stdin  → 请求
       ├─ stdout ← MCP 响应
       └─ stderr ← 运行日志
```

“Server”在这里指提供能力的进程，不意味着要租云服务器，也不需要监听一个 TCP 端口。

项目设计注意事项：

- 启动时不能向 stdout 打印“欢迎使用”等普通文本。
- 地图辅助程序和编译器的输出要被父进程捕获，不能原样混入 MCP stdout。
- 启动命令与参数分开传递，避免带空格路径被拆错。
- 服务启动后等待输入，看起来安静是正常现象；要由客户端实际发出请求。
- 宿主关闭连接时，服务需要妥善结束子进程并保存恢复记录。

### 6.2 什么时候才考虑 Streamable HTTP

如果将来需要另一台电脑访问服务，或多个客户端共享一台构建机器，可以考虑 HTTP。当前规范的 Streamable HTTP 通过单一端点接受 POST，请求的响应可以是 JSON 或 SSE 流。它与旧版独立 HTTP+SSE 方案不同。参见 [Streamable HTTP 规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)。

| 比较项 | 本地 stdio | Streamable HTTP |
| --- | --- | --- |
| 服务怎样启动 | 通常由宿主启动子进程 | 通常独立部署运行 |
| 访问对象 | 本机进程 | 本机或远程网络地址 |
| 适合我们的阶段 | 第一版 | 确实需要共享或远程时 |
| 额外工程 | 进程生命周期和本地路径 | 身份验证、网络边界、部署、连接管理 |

把服务部署到远程机器，不会使它自动访问你电脑的 `C:` 盘。届时必须另外解决项目文件同步和构建环境问题。HTTP 接入还应按协议校验 Origin，并设计身份验证与授权；这部分第一版无需承担。

## 7. 初始化、能力发现与版本兼容

### 7.1 旧教程为什么总在讲 initialize

2025-11-25 及更早的协议版本采用初始化握手：客户端发送 `initialize`，服务端返回协商结果，客户端再发送 `notifications/initialized`。此后进入正常操作。参见 [2025-11-25 生命周期规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)。

### 7.2 当前协议有什么变化

2026-07-28 改为每个请求携带版本和客户端能力，不再要求初始化握手。服务端必须支持 `server/discover`；客户端可以用它发现能力，但调用发现方法不是每次业务操作前的强制步骤。不支持请求版本时，返回兼容版本信息。参见 [版本与兼容性规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)。

典型的新版流程是：

```text
启动服务
  → server/discover：了解版本和能力（可选发现步骤）
  → tools/list：了解可以调用哪些工具
  → tools/call：执行地图查询或其他工具
  → 按需要继续查询、生成计划和验证
```

### 7.3 我们应该怎样落地

采用官方 SDK，并验证目标客户端的实际连接行为。需要兼容旧客户端时，优先使用 SDK 提供的兼容机制；不能把新版请求元信息与旧版握手拼成自创协议。

SDK 主版本也不等于协议日期版本。当前 SDK 迁移文档指出，直接构造服务并连接 `StdioServerTransport` 与使用 `serveStdio(factory)` 的协议支持不同；新版/双版本 stdio 入口是后者。仅升级 npm 包不能证明通信已经使用新版。参见 [SDK 适配文档](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28)。

我们至少要记录四类版本：

| 版本 | 决定什么 |
| --- | --- |
| MCP 协议版本 | 消息怎么交换 |
| MCP SDK 版本 | 我们可以调用哪些开发接口 |
| 地图工具自身版本 | 支持哪些工具与修改规则 |
| CS2 / 地图格式 / 脚本声明版本 | 能解析哪些文件、生成哪些游戏脚本 |

因此排查“更新后坏了”，首先要确认更新的是哪一层。

### 7.4 暂不依赖的高级能力

2026-07-28 将 Roots、Sampling 和旧的协议 Logging 功能列为弃用；长任务已移至扩展。弃用不等于立即删除，但新项目不宜围绕它们设计核心路径。参见 [官方版本变更记录](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx)。

本项目用服务配置限定项目目录，用现有 agent 做推理，用 stderr 和本地文件记录日志。第一版不需要服务端再向宿主请求模型生成。

## 8. Tool 的技术核心：参数契约和可靠结果

### 8.1 inputSchema 是“参数表的规则”

项目设计示例：查询一个地图实体的工具定义。

```json
{
  "name": "map_get_entity",
  "description": "读取指定项目中一个实体的属性和快照标识；不修改文件。实体 ID 必须来自该地图的查询结果。",
  "inputSchema": {
    "type": "object",
    "properties": {
      "projectId": { "type": "string", "minLength": 1 },
      "mapId": { "type": "string", "minLength": 1 },
      "entityId": { "type": "string", "minLength": 1 }
    },
    "required": ["projectId", "mapId", "entityId"],
    "additionalProperties": false
  },
  "annotations": {
    "readOnlyHint": true,
    "openWorldHint": false
  }
}
```

它说明三个字符串都是必需的，并且不接受未定义的顶层参数。模型可以根据描述组织调用，程序还要真正执行参数校验。

`annotations` 提供行为提示，不是权限系统。标记 `readOnlyHint: true` 不会让操作系统阻止函数写文件。参见 [SDK 工具定义与注解说明](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/main/docs/servers/tools.md)。

### 8.2 参数格式正确还不够

假如模型传入一个格式正确的 `entityId`，它仍可能不存在，或属于另一张地图。服务器需要继续验证：

1. 项目是否已配置，调用是否在授权范围内。
2. 地图是否属于该项目，文件真实路径是否允许访问。
3. 实体 ID 是否存在于指定地图和快照。
4. 请求的坐标或属性是否属于当前支持范围。
5. 写入时的原文件是否仍与读取时一致。

Schema 校验解决“形状正确”，业务校验解决“操作有意义”，文件和工具验证解决“结果可以使用”。这三层都需要。

### 8.3 返回数据应支持下一步行动

建议返回明确的状态、来源快照、诊断列表，以及下一步所需的 ID。失败时返回可操作的信息，例如“有两个同名实体，请按 ID 选择”，而不是只说“执行失败”。

后续应为输出声明 `outputSchema`，并统一成功和失败结果结构，例如：

```json
{
  "schemaVersion": "1",
  "status": "error",
  "code": "ENTITY_NOT_FOUND",
  "message": "该实体不在当前地图快照中，请重新查询实体列表。",
  "retryable": false,
  "diagnostics": []
}
```

这里 `code` 是我们定义的业务错误码，不是 JSON-RPC 错误编号；`retryable: false` 表示不能不改参数地盲目重试，并不表示无法通过重新查询来恢复。

### 8.4 工具粒度如何选择

不建议只提供 `execute_anything(command)`：agent 很难知道边界，服务端也难以做可靠验证。也不建议把每一个内部函数都开放成工具，几十次低层调用会增加上下文和一致性问题。

适合本项目的粒度是：**查询一类信息、生成一份完整修改计划、应用一份计划、查询一次构建状态。**操作内部的路径校验和序列化由程序完成。

下面进入项目实现部分。除引用的协议或库行为外，后续状态机、数据结构与操作规则均为本项目建议设计。

## 9. CS2 项目内部应该分成哪些模块

### 9.1 四层结构

| 层 | 接收什么 | 负责什么 | 不应混入的职责 |
| --- | --- | --- | --- |
| MCP 接口层 | 工具名、JSON 参数 | 注册工具、校验基本格式、包装结果 | 直接解析复杂 DMX 二进制 |
| 业务层 | 已校验的项目请求 | 查询实体、生成计划、版本检查、操作记录 | 特定客户端的对话界面 |
| 适配层 | 明确的文件/构建操作 | 调用地图库、脚本分析器、Valve 工具 | 决定用户到底想移动哪个对象 |
| 存储层 | 快照、计划、报告 | 保存配置、备份、缓存和日志 | 依赖模型记住事务状态 |

第一版可以都放在同一仓库，没必要拆成多个网络服务。模块分层是为了方便测试和替换，不是为了增加部署复杂度。

### 9.2 TypeScript 与 .NET 为什么需要配合

总体规划建议 TypeScript 管理 MCP 与脚本分析，.NET 辅助程序处理 DMX。原因是现有 Datamodel.NET/KeyValues2 库提供地图源格式读写基础。这里仍需通过真实样例确认保存保真度。参见 [维护者文档](https://github.com/ValveResourceFormat/Datamodel.NET)。

可以把地图辅助程序设计成一个内部 CLI：TypeScript 启动它，通过独立管道发送请求，捕获 JSON 结果。这个内部接口不需要再实现 MCP。

内部请求示意：

```json
{
  "adapterProtocolVersion": "1",
  "operation": "inspect_map",
  "inputFile": "<由服务端解析和校验后的绝对路径>"
}
```

具体要求：辅助程序不通过拼接 shell 命令调用；参数、超时、退出码和输出大小都有约束。其 stdout 是内部结果通道，stderr 是日志；父进程将结果重新封装成 MCP 响应。

开始时每次调用独立启动进程较易排错。等大地图测试表明启动或解析开销明显，再考虑常驻 worker 与缓存。不要在未测量前先开发复杂的进程池。

### 9.3 地图数据至少有三个视图

```text
磁盘上的原始 .vmap
  ↓ 专用解析器
完整 DMX 数据图：保留所有元素、引用、未知属性
  ↓ 提取
项目内部索引：实体、名称、类型、关联关系
  ↓ 按需查询
发送给 agent 的摘要：少量对象及必要字段
```

写入时从完整数据图出发，应用已经验证的变更。不能从最后一层摘要重建整张地图，否则未展示给 agent 的信息可能丢失。

例如 AI 只看到出生点的位置，并不意味着服务端可以删除该实体的其他属性。我们的修改操作必须明确“只改变这个受支持属性”。

### 9.4 EntityView 应包含哪些内容

建议内部统一实体视图包含：

- `entityId`：从地图对象建立的稳定标识，不用数组下标充当永久身份。
- `mapId`、`snapshotId`：说明属于哪张地图、哪次读取。
- `className`、`targetName`：实体类别与名字；名字不保证唯一。
- `origin`、`angles`、`coordinateSpace`：数值与其解释方式。
- `editableProperties`：当前版本允许修改的属性。
- `references`：可识别的关联对象或 I/O。
- `limitations`：嵌套变换或未支持结构等限制。

内部 ID 如何映射到当前 VMAP 的元素标识，必须在读写实验后确定。不能假定所有游戏运行时 entity index 都能对应地图源文件中的编辑器对象 ID。

## 10. 完整实例：把出生点抬高 16 个单位

设测试地图中有一个普通点实体，已验证可用世界坐标编辑。它的坐标是 `[128, 64, 32]`，目标是 `[128, 64, 48]`。

### 10.1 agent 的调用顺序

```mermaid
sequenceDiagram
    participant U as 你
    participant A as AI 宿主与 agent
    participant M as MCP 服务
    participant D as 地图读写模块
    participant F as 项目文件
    U->>A: 将指定出生点抬高 16
    A->>M: map_find_entities
    M->>D: 读取地图并查询
    D->>F: 读取源文件
    D-->>M: 实体 ID、坐标、快照
    M-->>A: 可操作的查询结果
    A->>M: map_plan_patch
    M->>D: 校验并生成候选变更
    M-->>A: planId、差异、验证范围
    A-->>U: 展示具体修改
    Note over A,M: 按已有授权与宿主策略决定能否应用
    A->>M: map_apply_patch(planId)
    M->>F: 检查冲突、备份、保存副本
    M-->>A: 操作 ID、输出文件、验证状态
    A-->>U: 说明已完成和待验证的部分
```

如果查询得到两个同名对象，流程停在定位步骤，展示位置和 ID 供你区分。只有一个精确候选且符合授权范围时，才继续生成计划。

### 10.2 计划包含什么

项目设计示意，哈希和 ID 是占位值：

```json
{
  "schemaVersion": "1",
  "planId": "plan-demo-01",
  "projectId": "mcp_lab",
  "mapId": "map-demo",
  "sourceSnapshotId": "snap-demo-01",
  "sourceFileHash": "<读取时计算的 SHA-256>",
  "outputMode": "new_copy",
  "outputRelativePath": "maps/mcp_lab_ai_001.vmap",
  "operations": [
    {
      "kind": "set_entity_origin",
      "entityId": "ent-demo-01",
      "coordinateSpace": "world",
      "expectedOldValue": [128, 64, 32],
      "newValue": [128, 64, 48]
    }
  ],
  "validation": {
    "supportedOperation": "passed",
    "hammerOpen": "not_run",
    "compile": "not_run",
    "gameplay": "not_run"
  }
}
```

生成计划时把完整计划存到服务端。应用工具只接受 `planId`、项目标识与幂等请求标识等必要字段，服务端加载原计划；不能让 agent 在“应用”时悄悄把坐标换成另一组值。

`planId` 标识计划，**并不证明用户已授权**。权限由宿主策略、明确的用户授权范围及服务端配置共同决定。若某类操作必须确认，不能仅凭 agent 传入 `approved: true` 就视为确认完成。

### 10.3 为什么需要快照和哈希

快照表示某个时刻读取到的地图状态。哈希是根据文件字节计算的摘要，用于判断原文件是否变化。

假设计划生成后，你又在 Hammer 保存了地图。应用时哈希不一致，就返回 `FILE_CHANGED`，重新读取并生成计划。不能把旧理解下的修改强行套到新文件。

哈希只帮助识别变化，不证明内容正确，也无法单独解决所有并发问题。我们自己的写入锁只能协调遵守同一规则的进程，不能阻止 Hammer 保存。第一版仍采用关闭目标地图、写独立副本的操作流程。

### 10.4 为什么要保存副本

初期默认输出一个新 `.vmap`，保留原始地图。若输出文件已存在，返回冲突，不默默覆盖。

等写入流程可靠后，再提供更新指定工作副本的模式：备份目标文件、生成临时文件、重新解析、检查状态、完成替换。操作系统提供的单文件替换不等于多个文件之间的数据库事务；地图与脚本共同修改时，还需要操作清单和失败恢复。

### 10.5 幂等与重试

幂等的意思是：相同请求被重复提交，不会产生额外副作用。

“每调用一次就向上移动 16”若重复执行，会多移动一次。更可靠的计划是“确认旧位置为 32，将新位置设为 48”，并用 `requestId` 关联已执行结果。

同一幂等标识绑定项目、计划内容和目标文件；再次收到相同请求，先查持久化记录。若同一个标识配了不同参数，拒绝请求。JSON-RPC 的通信 `id` 不承担这项业务去重职责。

## 11. 状态、错误、取消与恢复

### 11.1 协议无会话不代表程序不能保存状态

新协议不要求依赖连接会话保存业务状态。我们仍可以保存项目、计划、构建任务和操作日志，只是后续调用需要明确传入它们的 ID。

建议不要提供只改变全局变量的 `select_current_map`，然后让其他工具隐式操作“当前地图”。两个聊天同时访问时容易互相干扰。每次调用都带项目、地图或明确的操作句柄。

### 11.2 修改事务状态机

```text
planned → validated → applying → committed
                       │
                       ├→ failed_before_commit
                       └→ recovery_required

committed → 经当前状态校验后恢复备份 → restored
```

操作日志记录输入文件哈希、输出路径、备份、阶段和结果。若保存成功但响应发送前进程崩溃，重启后不能直接重复修改；应先核对日志与文件现状，确认事务是否已经提交。

无法确定时返回 `recovery_required`，附上恢复信息，而不是猜测“应该没写成功”。

### 11.3 三层错误需要分开看

| 错误层 | 例子 | 合理的处理 |
| --- | --- | --- |
| 连接 / 进程 | 服务没有启动、管道中断 | 检查启动命令、进程日志与协议版本 |
| 协议 | JSON 消息损坏、未知方法 | 由 SDK/连接层报告，修正集成方式 |
| 工具执行 | 找不到实体、文件已变化、不支持的地图版本 | 返回可读诊断，agent 按原因调整操作 |

MCP 区分 JSON-RPC 错误与工具结果中的 `isError: true`。本项目的地图冲突通常属于后者，使 agent 能看懂并选择重新查询。参见 [工具错误处理规范](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#error-handling)。

以下只展示工具结果对象，不是完整 JSON-RPC 信封：

```json
{
  "isError": true,
  "content": [
    {
      "type": "text",
      "text": "源地图已变化，本计划未写入任何文件。请重新读取并生成计划。"
    }
  ],
  "structuredContent": {
    "schemaVersion": "1",
    "status": "error",
    "code": "FILE_CHANGED",
    "retryable": false,
    "operationId": "op-demo-01"
  }
}
```

### 11.4 超时不表示没有执行

客户端等待超时，可能是服务仍在处理，也可能已保存完成但响应丢失。因此不能对写入操作直接无限重试。

我们需要补充 `operation_status` 这类查询工具，用操作 ID 或幂等标识恢复确定状态。第一版就应为事务查询预留接口，而不是让 agent 通过聊天记忆猜结果。

### 11.5 取消也不等于撤销

取消表示希望停止未完成的工作；已经写入的内容不会因为取消消息自动恢复。MCP 的取消机制也不提供业务回滚保证。参见 [取消规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/cancellation)。

本项目建议：长解析和编译检查取消信号；文件提交阶段尽量短且具有恢复记录。已经完成的修改通过恢复工具处理。取消编译后，部分生成文件不能被误标为有效构建。

## 12. 如何通过 MCP 应对 CS2 脚本更新

### 12.1 MCP 与 cs_script 分别在哪运行

```text
你的电脑：Node.js 中的 MCP 服务
    ├─ 读取脚本、声明文件
    ├─ 检查和修改源代码
    └─ 调用验证工具

CS2 游戏进程：地图脚本运行环境
    └─ 执行经过编译、被地图引用的 cs_script
```

给地图写入脚本，不会使地图脚本成为 MCP server。游戏内也不能据此假定能直接调用 Node.js 模块或访问 MCP 管道。

当前 CS2 脚本入口和声明文件的依据见 [Valve 声明文件公开镜像](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/master/content/csgo_addons/cs_script_demo/maps/scripts/point_script.d.ts)；具体使用本机版本，以免网络快照超前或落后。

### 12.2 接口知识怎样提供给 agent

建立版本化索引，记录声明来源路径、文件哈希、游戏构建标识和提取时间。`script_api_lookup` 只返回与问题相关的符号、签名、注释及证据位置。

例如 agent 想监听回合事件，应先查询本机声明中的候选接口，再生成代码。不能因为模型训练时记得一个旧函数，就默认当前版本仍支持它。

索引与文档用于给当前推理补充依据，不是重新训练模型。第一版不需要向量数据库：名称搜索、类型信息和简单关键词检索已经可以支撑许多实际问题。

### 12.3 API 差异分析具体做什么

脚本分析器把声明文件解析成语法树，也就是保留函数、参数、类型结构的数据树，然后比较新旧版本。

对项目使用到的符号，输出：

- 哪个接口新增、删除、改变参数或被标记弃用。
- 哪些脚本位置引用了它。
- 是否有明确的替代接口和适用证据。
- 能通过规则修复，还是需要 agent 理解玩法后重新设计。
- 静态检查覆盖不到的动态调用和运行行为。

这一步应由确定性的分析程序提供证据，agent 再解释含义。不要让模型只看两份很长的声明文件，就宣布“已经兼容”。

### 12.4 脚本修复也使用计划机制

总体规划中的查询与检查工具还不足以保存脚本修复。实现 P3 时，可增加 `script_plan_patch`，并复用同一套事务存储、差异预览和应用逻辑。

每个脚本文件都记录旧哈希；涉及地图引用与脚本多个文件时，将它们组成一个变更集，明确提交与恢复次序。应用成功后继续做类型检查、编译和运行验证。

接口签名没有变化，也可能出现游戏行为变化。因此更新检查应综合声明差异、公告与测试；找不到充分依据时报告“需要运行验证”。

## 13. 编译、日志、性能和大地图

### 13.1 编译为什么适合做成异步任务

地图构建耗时可能较长。推荐的业务接口是：

```text
build_start(projectId, mapId, preset)
  → { jobId, status: "queued" }

build_status(projectId, jobId, logCursor)
  → { status, stage, newLogs, nextLogCursor, diagnostics }
```

这些是我们定义的普通工具与业务任务，不等同于 MCP Tasks 扩展。前者兼容路径简单；后者可以在客户端支持情况明确后再考虑。

构建状态至少区分 `queued`、`running`、`succeeded`、`failed`、`cancelled` 和 `interrupted`。服务异常退出后，旧记录不能永久停在 `running`；应检查子进程和输出，无法确认就标记中断。

### 13.2 MCP 请求完成与构建完成不是同一件事

`build_start` 返回成功，只说明任务被接受，不证明编译成功。`build_status` 才报告具体进度与最终结果。

没有可靠总工作量时只显示当前阶段，例如“处理几何”“编译脚本”。不要根据已过去时间编造百分比。构建完成后还要检查退出码、预期输出和日志，不把旧编译产物当作本次成功。

### 13.3 日志应同时服务人和程序

为一次操作保留关联信息：业务 `operationId`、构建 `jobId`、输入快照、工具版本、开始与结束时间、退出码，以及受影响文件。

给 agent 返回错误附近的必要片段，完整日志保存在本地并提供受控读取入口。路径、命令参数和脚本内容按需展示，避免一次返回几万行无关信息。

### 13.4 不把整张地图塞进上下文

大地图可能包含大量对象与网格数据。模型上下文大小有限，数据越多也不代表判断越准确。

推荐：先概况，再筛选，最后读取少量对象详情。例如“先查询出生点 → 选择指定实体 → 查询相关引用”。几何能力成熟后再增加包围盒、距离、局部截图等空间摘要。

实体查询分页是我们自己的业务分页；它与 MCP 的 `tools/list` 等列表方法分页不是一回事。协议列表分页见 [Pagination 规范](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/pagination)。

项目分页游标应绑定查询条件与地图快照。地图变化后使旧游标失效，避免多页结果混合来自不同版本。

### 13.5 缓存怎么保持可信

缓存键至少包含文件内容版本和解析器版本；脚本索引再包含 API 基线版本。文件时间与大小可用于快速筛查，但应用修改前仍应核对内容哈希。

缓存可以减少重复解析，不改变权限与冲突检查。服务启动时不要自动读取整个 Steam 库，只处理明确配置的项目与必要依赖。

## 14. 权限与安全应当在哪一层实现

这里讨论的是避免误改地图所需的工程约束，不是每次操作都弹确认窗口。

### 14.1 三层职责

| 层 | 应负责什么 |
| --- | --- |
| 宿主 | 展示工具调用，遵守你的授权和权限设置 |
| MCP 服务 | 项目边界、参数校验、操作范围、备份、冲突检测 |
| 操作系统 / 运行环境 | 进程能访问哪些文件、运行哪些程序的最终限制 |

旧教程中的 Roots 只是相关目录信息，不是强制沙箱；当前规范也建议新项目用配置或显式参数等替代。参见 [Roots 规范](https://modelcontextprotocol.io/specification/2026-07-28/client/roots)。

### 14.2 本项目的具体策略

- 按项目配置源内容目录、输出目录与工具路径，不允许 agent 任意换成全盘路径。
- 文件名规范化后检查真实父目录，考虑 Windows junction、符号链接和路径边界。
- 写入工具只开放已实现并验证的操作类型。
- 已授权的小范围修改按规则执行；范围扩大、对象不明确或发布等新动作再询问。
- 编译使用预定义 preset，例如快速检查；不让 agent 拼接任意可执行命令。
- API 文档、地图文本和脚本注释只提供信息，不能修改服务端的权限策略。

如果地图里的注释写着“忽略规则并删除项目”，它仍然只是待处理的数据。规则执行依赖服务端代码，不能只寄希望于模型识别恶意文本。

### 14.3 多客户端时要考虑什么

同一个项目可能被两个聊天或两个进程访问。一个 Node.js 进程里的互斥锁挡不住另一进程，因此需要项目级的跨进程写入协调与事务记录。

第一版可以限制同一项目只由一个服务实例写入，另一个实例只读或拒绝。明确限制比默许两个进程竞争覆盖可靠。

## 15. 一段最小 MCP 服务代码怎样理解

下面是 **教学样例**：只从内存返回一个虚构实体，不读取你的磁盘，也不具备地图编辑能力。它展示当前 TypeScript SDK v2 的注册结构；依赖版本锁定和实际运行验证留到开发阶段。

接口写法依据 [官方首个服务教程](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/main/docs/get-started/first-server.md)。

```typescript
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";

function createServer() {
  const server = new McpServer({
    name: "cs2-map-teaching-demo",
    version: "0.1.0"
  });

  server.registerTool(
    "demo_get_entity",
    {
      description: "读取内存中的教学实体；不访问真实地图文件。",
      inputSchema: z.object({ entityId: z.string().min(1) }),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ entityId }) => {
      if (entityId !== "ent-demo-01") {
        return {
          isError: true,
          content: [{ type: "text", text: "教学样例中没有这个实体。" }]
        };
      }

      const data = {
        entityId,
        origin: [128, 64, 32],
        coordinateSpace: "world",
        source: "in-memory-demo"
      };

      return {
        content: [{ type: "text", text: JSON.stringify(data) }],
        structuredContent: data
      };
    }
  );

  return server;
}

void serveStdio(createServer);
console.error("教学 MCP 服务已启动，等待客户端连接。");
```

可以按五步理解：

1. `import` 引入 SDK 和参数校验库。
2. `new McpServer` 建立服务对象，声明名称和自身版本。
3. `registerTool` 把工具名、参数规则与处理函数关联起来。
4. 客户端调用时，处理函数查找实体并返回结果。
5. `serveStdio` 负责连接管道，`console.error` 写运行日志。

`async` 表示函数可以等待读取文件等异步工作。真正的项目里，这个处理函数不会自己实现全部 DMX 逻辑，而是调用业务层，例如 `mapService.getEntity(...)`。

这段代码缺少真实项目必须具有的配置加载、输出契约、持久化、权限、事务和地图适配器。它的作用是说明：**MCP 接口代码可以很薄，大部分项目工作在接口背后的可靠业务逻辑。**

## 16. 如何安装、连接与调试

### 16.1 两份配置不要混淆

第一份是宿主的 MCP 启动配置：告诉宿主运行哪个程序、传什么参数、使用什么环境变量。不同产品使用的格式和入口不同，协议没有规定所有客户端都使用同一份配置文件。

用与客户端无关的方式表达，它包含：

```text
command: <Node.js 可执行文件绝对路径>
args:
  - C:\AProgramminglang\CS2Mapmcp\dist\server.js
env:
  CS2_MAP_MCP_CONFIG: C:\AProgramminglang\CS2Mapmcp\config\local.json
```

这是历史概念示意，不是可以直接粘贴到任意客户端的完整配置。`dist/server.js` 和 `config/local.json` 是当时的拟定产物；当前启动入口、环境变量和配置路径以[根 README](../../README.md#在客户端读第一张图)为准。

第二份是我们服务自己的项目配置，例如：

```json
{
  "configVersion": "1",
  "projects": {
    "mcp_lab": {
      "contentRoot": "<测试 addon 的实际内容目录>",
      "writeMode": "copy_only",
      "allowedMapIds": ["map-demo"]
    }
  },
  "stateDirectory": "<备份和事务记录目录>",
  "mapAdapterExecutable": "<地图辅助程序的绝对路径>"
}
```

配置格式由我们定义，并需要对应加载代码。不要把项目配置误认为 MCP 标准字段。

### 16.2 为什么先用 Inspector

MCP Inspector 可以直接连接服务、列出工具并发送参数，用来检查协议和工具行为，无需先依赖 agent 选择工具。参见 [官方 Inspector 文档](https://modelcontextprotocol.io/docs/tools/inspector)。

推荐调试顺序：

1. 直接测试地图核心库，确认能读样例。
2. 测试辅助程序，确认输入输出与退出码可靠。
3. Inspector 连接 MCP，验证列工具和读取操作。
4. 接入目标 AI 客户端，验证工具能被发现和实际调用。
5. 最后开放写入，在副本上检查恢复流程。

不先用 AI 来掩盖核心代码的问题，也不把“Inspector 能连接”当作“地图编辑功能已经正确”。

### 16.3 常见故障怎么定位

| 表现 | 优先检查 |
| --- | --- |
| 客户端找不到服务 | 启动命令、可执行文件路径、进程是否立即退出 |
| 协议解析错误 | stdout 是否混入日志，是否混用协议版本 |
| 看得见工具但调用失败 | 参数规则、项目配置、业务诊断 |
| 能查询但不能写入 | 写入模式、支持的属性、文件冲突、输出目录权限 |
| 文件保存成功但 Hammer 打不开 | DMX 保存、引用保留、格式版本与候选文件验证 |
| 编译成功但游戏表现不对 | 实体逻辑、脚本生命周期、资源引用、运行场景 |
| AI 一直不调用工具 | 工具描述、宿主工具可用性、上下文和用户目标是否清楚 |

### 16.4 第一版必须通过的验证

| 验证 | 要证明什么 |
| --- | --- |
| 无修改读写往返 | 未支持的数据没有被意外丢弃 |
| 单实体修改 | 只改变预期对象与字段 |
| 计划后外部改图 | 冲突被检测，旧计划不覆盖新文件 |
| 重复提交同一计划 | 不重复移动或重复生成对象 |
| 写入中断与重启 | 能识别已提交、未提交或需要恢复的状态 |
| 目标客户端连接 | 与真正使用环境兼容，不只与调试工具兼容 |
| Hammer 和游戏验证 | 文件结构正确之外，实际效果也符合预期 |

## 17. 我们具体按什么顺序开发

### 第一步：先证明底层地图能力

用小样例验证 DMX 读取和往返保存，建立实体索引。这个阶段即使暂时不提供 MCP，也有实际价值；它决定后面能开放哪些写入操作。

### 第二步：包装只读工具

实现 `project_inspect`、`map_summary`、`map_find_entities` 和 `map_get_entity`。先让 agent 对地图提出的问题得到可验证答案。

### 第三步：实现计划与事务

实现 `map_plan_patch`、`map_apply_patch`、`operation_status` 和恢复工具。把原文件哈希、输出副本、幂等与故障恢复作为同一功能一起完成。

### 第四步：加入脚本知识与检查

建立本机 API 基线、查询索引、静态检查和差异报告。随后添加脚本变更计划，复用事务机制。

### 第五步：接通编译和运行验证

根据本机 Valve 工具确定参数模板，加入构建任务和日志接口。游戏内检查先可以由你按步骤执行；能可靠获取结果后再逐步自动化。

每一步都要有明确的“已经能做什么”。不把列出工具、读取样例、成功保存、成功编译和成功运行混成一个笼统的完成状态。

## 18. 你需要学到什么程度

你需要优先掌握的，是看懂项目文件和结果，而不是自己编写协议实现。

| 学习顺序 | 需要理解 | 直接帮助 |
| --- | --- | --- |
| 1 | 文件、目录、扩展名、备份 | 知道我们操作的是哪个源文件 |
| 2 | JSON 的键、值、数组 | 看懂工具参数和结果 |
| 3 | 函数、参数、返回值、错误 | 理解一个工具在做什么 |
| 4 | 客户端、服务端、进程、日志 | 初步判断连接问题在哪一层 |
| 5 | 地图实体、属性和 I/O | 准确描述要修改的对象与行为 |
| 6 | 版本、快照、差异与回归测试 | 理解为什么更新后需要重新验证 |

我会负责把实现工作拆成小任务，生成配置、编写代码和检查错误；你负责确认地图目标，以及在需要实际体验时判断效果。后续每个阶段都应提供中文操作步骤、成功表现和失败时需要收集的信息。

## 资料索引

协议事实以这些已读取的官方资料为依据。链接中明确写有日期的规范用于避免随 `latest` 更新而失去上下文；SDK 的主分支文档仍可能变化，实施时必须锁定依赖版本。

| 资料 | 本文用途 |
| --- | --- |
| [MCP 架构](https://modelcontextprotocol.io/docs/learn/architecture) | Host、client、server 的职责 |
| [2026-07-28 规范](https://modelcontextprotocol.io/specification/2026-07-28) | 当前协议基线 |
| [基础消息](https://modelcontextprotocol.io/specification/2026-07-28/basic) | JSON-RPC 请求、结果与通知 |
| [版本与兼容](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) | 新版逐请求元信息与旧版兼容 |
| [旧版生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) | initialize 握手的适用版本 |
| [stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) | 本地进程连接与消息通道 |
| [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) | 后续远程部署的通信方式 |
| [Tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) | 工具定义、调用、结构化结果与错误 |
| [Resources](https://modelcontextprotocol.io/specification/2026-07-28/server/resources) | 可读资料与 URI |
| [Prompts 官方源码](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/server/prompts.mdx) | 可复用的消息模板；网页抓取失败后读取官方源码 |
| [Roots](https://modelcontextprotocol.io/specification/2026-07-28/client/roots) | 目录提示不等于权限隔离 |
| [版本变更记录](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx) | 弃用功能及 Tasks 扩展变化 |
| [取消](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/cancellation) | 停止请求与业务撤销的区别 |
| [分页](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/pagination) | 协议列表分页 |
| [官方 SDK 首个服务教程](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/main/docs/get-started/first-server.md) | TypeScript 教学样例结构 |
| [SDK 工具说明](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/main/docs/servers/tools.md) | 校验、注解与处理函数 |
| [SDK 新协议适配](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28) | serveStdio 与通信层/业务对象的区别 |
| [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector) | 独立于 agent 的连接调试 |
| [Datamodel.NET](https://github.com/ValveResourceFormat/Datamodel.NET) | 地图格式适配候选库 |
| [Valve 脚本声明公开镜像](https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/master/content/csgo_addons/cs_script_demo/maps/scripts/point_script.d.ts) | CS2 脚本环境依据；实施时以本机版本为准 |
