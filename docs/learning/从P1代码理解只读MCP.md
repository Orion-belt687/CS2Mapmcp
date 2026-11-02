# 从 P1 代码理解只读 MCP

本篇对应本仓库 P1 程序，按一次真实查询的执行顺序学习。P0 的完整 DMX 图、哈希和语义比较见 [P0 学习文档](从P0代码理解CS2地图MCP.md)；运行命令见 [README](../../README.md)。本阶段目标是让 agent 查询 CT 出生点的 ID、局部坐标和直接父级，并携带当前文件快照。

## 1. 先理解两种进程和三种语言的职责

```mermaid
sequenceDiagram
    participant A as MCP 客户端 / agent
    participant S as TypeScript MCP server
    participant D as .NET MapAdapter
    participant M as VMAP 文件
    A->>S: tools/call map_find_entities
    S->>S: 校验参数、解析配置路径
    S->>D: spawn(dotnet, 参数数组)
    D->>M: 只读读取字节
    D->>D: SHA-256、解析 DMX、筛选和分页
    D-->>S: stdout JSON + 退出码
    S->>S: 校验 JSON 结构
    S-->>A: structuredContent / isError
```

TypeScript 负责 MCP 协议和进程管理；C# 负责地图读取与查询；PowerShell 负责构建。TypeScript 被编译成 JavaScript 后由 Node.js 执行，这些文件不是 CS2 游戏脚本，不应放入地图的 `scripts` 目录。

服务进程持续运行，每次地图查询启动一个短生命周期的 .NET 子进程。进程退出后对象和 DMX 图随之释放；下一次调用重新读文件，所以不依赖全局“当前地图”。构建在调用之前完成，请求中没有 `dotnet run`。

## 2. 阅读顺序与必须掌握的语法

| 文件 | 重点 | 为什么需要掌握 |
| --- | --- | --- |
| [server.ts](../../src/mcp-server/server.ts) | `registerTool`、`async/await`、闭包、工具结果 | 看懂 agent 调用如何进入业务函数 |
| [schemas.ts](../../src/mcp-server/schemas.ts) | Zod、`infer`、`optional`、`default`、`strict` | 区分编译期类型和运行时外部输入 |
| [config.ts](../../src/mcp-server/config.ts) | `realpath`、`resolve`、`relative`、环境变量 | 理解 ID 怎样被映射为允许读取的文件 |
| [adapter.ts](../../src/mcp-server/adapter.ts) | `Promise`、`spawn`、事件、Buffer、退出码 | 理解异步进程和跨语言错误处理 |
| [Program.cs](../../src/MapAdapter/Program.cs) | 列表模式匹配、命令分派 | 识别 P0 命令与新增查询的入口 |
| [MapQueries.cs](../../src/MapAdapter/MapQueries.cs) | LINQ、record、局部函数、ID 引用 | 理解查询与快照规则 |
| [MapQueryResult.cs](../../src/MapAdapter/Contracts/MapQueryResult.cs) | DTO、可空类型、数组和字典 | 确认两种语言约定的字段 |
| [mcp-smoke.ts](../../tests/mcp-smoke.ts) | SDK Client、断言、`try/finally` | 学会证明完整调用链确实工作 |

不必先学完整 TypeScript 或 C#。第一轮只追踪 `map_summary`，第二轮读 `find` 的分页，第三轮读 `get` 的属性和错误分支。

## 3. 一次 CT 查询实际传了什么

客户端调用 `map_find_entities`，参数如下：

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "className": "info_player_counterterrorist",
  "limit": 20
}
```

`className` 对应 `entity_properties.classname`；`targetName` 对应 `entity_properties.targetname`，不是 DMX 元素自身的 `name`。筛选为区分大小写的精确匹配；未提供字段表示不限制，空字符串则匹配空字符串。

返回字段中，`total` 是全部匹配数，`entities` 只有当前页，`snapshotId` 是本次文件字节的 SHA-256。取其中一个 `entityId`，连同同一结果的 `snapshotId` 调用 `map_get_entity`。不能把实体名称当作 ID，也不能从模型记忆中补造 ID。

SDK 的 `registerTool` 把参数 schema 公开给客户端，负责协议层校验；handler 返回 `content` 供文本客户端读取，也返回 `structuredContent` 供程序读取。业务失败设置 `isError: true`，正常工具结果与错误工具结果都仍是有效 MCP 消息。[官方 SDK 文档](https://ts.sdk.modelcontextprotocol.io/server)说明了这几个接口。

## 4. TypeScript 类型为什么还不够

`type` 和 `interface` 在编译成 JavaScript 后不会校验 JSON。客户端、配置文件、C# 子进程都可能传来不符合预期的数据，因此本项目用 Zod 在边界上检查。

```typescript
limit: z.number().int().min(1).max(50).default(20)
```

这行约束要求整数且为 1–50，省略时用 20。`"20"` 是字符串，不会自动变成数字。`mapInput` 不接受额外路径字段，客户端只能提供已配置 ID。C# 输出在 `query()` 内经过 `schema.safeParse(value)`；即使子进程退出码是 0，缺少快照、字段类型错误等结果仍会变成 `ADAPTER_INVALID_OUTPUT`。

DTO 是输出投影。例如 `EntityView` 只暴露 ID、类别、名称、局部坐标、朝向和父级；它不是完整地图。未知属性仍在原始 DMX 图中，不能根据 DTO 重建并保存 VMAP。

## 5. 配置如何限制文件访问

[projects.example.json](../../config/projects.example.json) 描述 `projectId → rootPath → mapId → path`。本机配置保存为 `config/projects.local.json`，不提交 Git。`CS2_MCP_CONFIG` 由启动服务的人指定，不属于 MCP 工具参数。

`mapPath()` 先查找 ID，再对项目根和地图执行 `realpath`，最后用 `path.relative` 判断真实文件是否仍在项目根内。只做字符串 `startsWith(root)` 会把名字相似的邻接目录误判为子目录；只做 `resolve` 则不能识别链接指向项目外的情况。

这里的访问范围是受控本机项目，不是对恶意本机进程的隔离沙箱。路径检查到子进程打开文件之间仍有时间间隔；本阶段不处理本机进程同时替换目录链接的竞争。

## 6. 子进程最容易出错的四个点

`spawn('dotnet', [adapterPath, ...args], { shell: false })` 以参数数组传递路径和 JSON。含空格的 Steam 路径仍是一个参数，无需拼接 shell 命令。

| 检查 | 代码机制 | 避免的问题 |
| --- | --- | --- |
| 启动失败 | 监听 `error` | 找不到 dotnet 却误报成功 |
| 运行失败 | `close` 时检查退出码并解析业务错误 | 收到 JSON 就当查询成功 |
| 运行过久 | 15 秒定时器，终止直接子进程 | 地图解析卡住后请求一直悬挂 |
| 输出过大 | stdout 与 stderr 合计最多 4 MiB | 大量日志或属性耗尽内存 |

数据分块到达时先保留 Buffer，完整结束后统一 UTF-8 解码，防止中文字符恰好跨块被破坏。使用 `close` 而非仅 `exit`，是因为退出事件发生时管道仍可能有未读取数据。

两层 stdout 的作用不同：C# 子进程 stdout 是一个 JSON 文档，由 TypeScript 捕获；MCP 服务 stdout 是协议流，由 SDK 管理。调试日志用 `console.error`，不能在服务里随意 `console.log`。

## 7. 快照和游标如何保证查询一致

快照针对实际读取到的字节计算，不是文件名、修改时间或 P0 历史报告里的哈希。`get` 必须带快照；文件变化时返回 `MAP_CHANGED`，调用方应重新查询。

`find` 按实体 ID 的字符串序固定排序，默认一页 20 个，最多 50 个。游标是包含快照、地图路径、筛选条件、页大小和偏移量的 JSON，经 Base64 编码。下一页必须保留原 `className`、`targetName` 和 `limit`。条件不一致报 `INVALID_CURSOR`，快照不一致报 `MAP_CHANGED`。

Base64 是编码，不是加密或签名；该游标只承担一致性检查，不能用作权限凭证，也不隐藏本机路径。修改偏移量不能突破查询配置和每页上限。文件在两次调用之间被保存后，即便实体 ID 未变，旧快照也会失效。

## 8. 属性、坐标和父级分别是什么

`MapQueries.View()` 读取实体上的 `origin` 和 `angles`，分别输出 `[x,y,z]` 与 `[pitch,yaw,roll]`。`coordinateSpace` 固定为 `local`；父级变换和 prefab 世界位置尚未计算。

父级来自扫描所有元素的 `children` 引用：谁的子数组引用当前实体 ID，谁就进入 `parentIds`。返回数组是为了保留多个直接父引用，不根据名称猜测层级，也没有递归展开祖先。

详情的 `attributes` 是实体自身属性；`properties` 是 `entity_properties` 元素上的属性。每个属性包含 `type`、`value`、`overrideType`。元素引用只输出 ID，避免循环图导致 JSON 递归无穷展开。

为了复用 P0 的精确表示，`System.Single` 属性值输出 IEEE754 位模式，例如浮点数 `1.0` 对应 `3F800000`；整数属性也以字符串保存。不要把这些位模式当普通十进制读数。常用位置与朝向已经在 `entity.origin`、`entity.angles` 中提供普通 JSON 数字。将来若增加更友好的属性显示，应保留类型和原始精确表示。

## 9. 如何自己验证和练习

先执行 `npm.cmd run build`，再执行 `npm.cmd test`。测试客户端会发现工具、查询真实 CT 出生点、读取其中一个实体、遍历全部实体，并验证错误场景；报告和模拟修改都在 `.local/p1/`。测试前后比较源地图 SHA-256。

建议在读懂代码后完成以下练习，不需要修改真实地图：

1. 在 `mcp-smoke.ts` 找到 CT 查询，跟踪 `found.snapshotId` 如何传到详情请求。
2. 查看分页循环，解释为什么只累计数量不足以证明正确，还要检查唯一 ID 和顺序。
3. 查看小样例的 `back_reference`，解释为什么引用返回 ID 而不是完整对象。
4. 对照 `ENTITY_NOT_FOUND` 与 `MAP_CHANGED` 分支，解释为什么详情先检查快照再检查实体存在性。
5. 读 `finally { await client.close(); }`：断言失败后，也应释放客户端和服务进程。

程序测试验证协议与地图查询；目标 AI 客户端里的自然语言验收仍需单独完成。两者的状态见 [P1 实现与验证记录](../development/P1/P1实现与验证记录.md)。
