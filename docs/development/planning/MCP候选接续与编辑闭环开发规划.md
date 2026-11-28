# MCP 候选接续与编辑闭环开发规划

以 `dev` 的 `39c7510` 为设计基线。首批解决收尾审阅第 1 项，让 agent 在同一张登记地图上生成候选、读取候选，再从该候选继续编辑。随后处理第 6、7 项，缩小 `map_plan_edit` 的公开 schema，并让操作目录清楚告诉 agent 参数和调用层级。[审阅与收尾路线](../../../CLAUDE_REVIEW.md#收尾路线)

首批范围和验收已经落地。固定任务的配置、调用过程和实测记录见 [MCP 候选续编与构建](../MCP候选续编与构建.md)。

## 设计基线的断点

`map_apply_edit` 已生成独立候选 VMAP，并用 `plan.json`、`report.json`、候选快照和语义差异记录结果。常用地图查询和下一轮 `map_plan_edit` 仍从登记源图读取。`build_start` 已可通过 `mapCandidate: { mapId, planId }` 构建某个候选，准备隔离输入时会比较登记源图的快照。将子计划的编辑基准与正式源图的构建基准混用，会导致第二轮候选无法通过这项校验。[地图编辑入口](../../../src/mcp-server/connection-edits.ts) · [构建准备](../../../src/mcp-server/build-tools.ts)

## 第一批交付

旧调用省略新增字段时沿用现有含义和返回字段。新字段只接受 MCP 已发布的 `map_apply_edit` 候选计划 UUID。`snapshotId` 继续标识操作实际读取的 VMAP 字节。

| 工具 | 协议变化 | 行为 |
| --- | --- | --- |
| `map_summary` | 可选 `candidatePlanId` | 返回指定候选的 `snapshotId`、统计和候选身份，供后续查询使用。 |
| `map_find_entities`、`map_get_entity`、`map_geometry_catalog` | 可选 `candidatePlanId` | 查询该候选中的 UUID、空间位置、几何与材质。分页沿用相同候选和筛选条件。 |
| `map_inspect_mesh`、`map_inspect_mesh_contact`、`map_inspect_smartprop`、`map_get_connections` | 可选 `candidatePlanId` | 按现有对象、快照和过滤参数复读该候选。 |
| `map_plan_edit` | 可选 `baseCandidatePlanId`，继续必传 `snapshotId` | 把父候选作为编辑基准，生成独立的子计划。使用从父候选查询得到的对象 UUID、拓扑哈希和面 ID。 |
| `map_apply_edit` | 调用参数沿用 `{ projectId, mapId, planId }` | 从已保存的计划确定实际基准，沿用锁、语义复读和幂等回执。返回子候选的快照及父候选身份。 |
| `build_start` | 沿用 `mapCandidate: { mapId, planId }` | 将最终子候选放入隔离构建目录的登记地图位置，构建记录可追到子候选、父候选及登记源图快照。 |

典型调用顺序如下。第 2 轮仍使用原 `projectId` 和 `mapId`，即使目标是仅限候选的几何操作也能继续。

1. `map_summary` 读取登记源图的快照。用 `map_plan_edit` 和 `map_apply_edit` 在图中建一面墙，得到候选 A。
2. 在 `map_geometry_catalog` 或 `map_inspect_mesh` 中传 A 的 `candidatePlanId`，取得新墙的 UUID、拓扑和面 ID。
3. 将 A 的 `candidateSnapshotId` 和 `baseCandidatePlanId` 传给下一次 `map_plan_edit`，计划开窗。应用得到候选 B，再从 B 复读窗洞。
4. 用 B 的 `planId` 调用已登记的 `build_start` 任务，核对构建输入哈希与 B 一致。

### 快照、回放和写回边界

- 在 TS 层共用已发布候选解析逻辑。解析时校验项目、地图、登记源图路径、计划摘要、回执和候选文件哈希。沿用本地受控目录与 `noLinks` 检查。缺少有效回执、内容变化或归属不符时返回明确错误，调用者可按提示重新查询或重做计划。
- 计划记录同时保存登记源图路径、根源图快照和直接父候选的计划及快照。`snapshotId` 表示本轮的实际输入。旧记录从原有 `sourcePath`、`snapshotId` 取登记源图身份。计划预览和回放把解析出的实际基准交给 C#，沿用 `baseline.vmap`、资源指纹和语义差异。每轮沿用同一 `projectId` 和 `mapId`，候选路径由服务端推导。
- 父候选在规划后被改写时，子计划应用报 `CANDIDATE_CHANGED`。只有预览、正在应用或应用中断的父计划不能用作基准。重新调用相同子计划时，沿用现有锁与已发布回执的校验。可以从 A 分别生成 B、C，两个分支各有自己的计划、快照和差异。
- 登记源图内容变化后，已发布候选仍可按其自身快照查询和接续。构建继续以根源图快照核对隔离输入，源图变化时报告 `BUILD_MAP_INPUT_MISMATCH`。构建回执分别记录根源图、本轮基准和实际构建的候选，避免把子计划基准当成登记源图。
- 首批所有衍生候选均保持 `CANDIDATE_ONLY`。在父计划后追加实体移动等操作也不能绕过写回限制。原有针对正式源图的提交与恢复流程沿用原语义。Hammer 人工另存的文件可按现有办法登记为新的工作输入。

## 第二批协议与工具发现

先让 `map_edit_catalog` 对 `operationType: "compose"` 返回包装结构、步数、别名用法和可用子操作清单。每项说明可直接调用、可置于 `compose`，或两个层级都支持。查询具体操作时继续返回精确参数 schema，可用 `className` 缩小范围。目录和运行时从同一批操作定义派生。[现有操作目录](../../../src/mcp-server/edit-catalog.ts)

再缩小 `tools/list` 中 `map_plan_edit` 的 schema 与长描述。公开层描述身份、快照、基准候选、直接操作与 `compose` 的外形。具体字段约束仍在现有 Zod 操作定义中执行，详细 schema 从目录获取。[地图工具注册入口](../../../src/mcp-server/tools/map-tools.ts)

2026-11-28 已完成：

- `map_edit_catalog({ "operationType": "compose" })` 返回两个变体。固定接线是三条扁平步骤，依次创建 `point_script`、挂载脚本并新增或改接连接。`entityAlias` 和 `targetAlias` 引用第一步的 `alias`。通用批量使用 `steps: [{operation, alias?}]`，目录从实际步骤定义列出 42 种操作。子操作的 `at` 区分顶层和批量位置，`aliasAllowed` 表示该类型是否存在支持定义别名的变体。具体参数再按 `operationType` 查询，涉及实体时用 `className` 确认。
- `map_plan_edit` 的公开 schema 保留原顶层字段和 `operation.type`，以及 `compose` 的可选 `steps` 外形。SDK 入参解析保留操作字段和步骤里的值，服务端用同一个完整 `editInput` 校验后才进入规划。请求通过 SDK 的外形检查后，操作参数不匹配会返回 `INVALID_ARGUMENT` 和目录提示。
- 通过 stdio 调用 `tools/list`，对 `inputSchema` 做 `JSON.stringify` 后测 UTF-8 字节数，从 71,024 缩到 1,267。回归上限定为 4,096 字节，覆盖目录和两种 `compose`、旧请求字段、越界步数、无效别名及多余字段。[协议回归](../../../tests/tool-schema-smoke.mjs)
- 集成回归通过目录复核建墙及开窗参数，从候选继续开窗；另实测旧连接参数编辑、固定三步接线和旧栏杆的放置与改长。验收层级为候选生成、结构复读和隔离构建输入。[候选接续](../../../tests/map-candidate-chain-smoke.mjs) · [接线](../../../tests/p5-a-smoke.ts) · [旧 SmartProp](../../../tests/p9-extension-smoke.mjs)

## 验收与执行顺序

| 顺序 | 工作 | 完成判据 |
| --- | --- | --- |
| 1 | 独立 MCP 会话从建图到构建 | 在隔离项目预登记模板、一个尚未发布的目标 `mapId` 的固定构建任务和目标路径。通过 stdio MCP 建图、A 建墙、读 A、B 开窗、读 B 并构建。源图和 A 保持字节一致，离线任务核对输入，Valve 任务另以编译日志和 VPK 验收。离线复现已纳入 `npm test`，以自编的 `tests/fixtures/editable.vmap` 为模板。 |
| 2 | 候选身份与旧调用 | 验证错项目或地图、未发布计划、候选改写、过期快照、游标换候选、分叉、重复应用、登记源图漂移及衍生候选写回。用旧格式记录和原 `build_start` 参数覆盖向后兼容。 |
| 3 | 目录与 schema | 从 `tools/list` 和 `map_edit_catalog` 获取入口即可发现 `compose` 子操作。用目录给出的参数完成两轮候选。记录 schema 字节数和兼容性验证。 |
| 4 | agent 效率评估（暂缓） | 后续在同一任务下比较工具发现、规划和续编所需的调用与重试次数。固定参数的 stdio 集成回归用于验证协议和构建链路。 |

验收以管理员预配置为前置条件。模板地图应登记在 `maps`，目标地图由 `map_create_from_template` 发布并登记。构建任务可提前绑定这张目标图，`inputs` 覆盖目标，固定参数引用 `maps/mcp_created/<mapId>/<mapId>.vmap` 对应的隔离路径。任务绑定和用户确认的写入范围只适用于隔离工程。自动生成构建或部署配置、扩展部署产物、整图可玩性检查和地图可视化沿用后续议题。Hammer 显示、碰撞和游戏观察各自记录。[其他已知限制](../../known-limitations.md)
