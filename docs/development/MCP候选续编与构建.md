# MCP 候选续编与构建

后续更新：2026-11-29 新增 [候选链整体提升与恢复](候选链整体提升与恢复.md)。本文保留候选续编首次验收过程；下文“衍生候选仅支持查询与构建”的边界属于当时的旧直写入口，新入口可先预览整条链再授权写回。

2026-11-27，`dev`。在已登记模板和固定构建任务的隔离工程里，使用 MCP 从模板创建 `closure_demo`，第一轮在图中生成墙盒 A，第二轮读取 A 的面和拓扑后开窗生成 B。Valve 编译器使用的入口与 B 字节一致，生成了 `closure_demo.vpk`。这是[审阅第 1 项](../../CLAUDE_REVIEW.md#收尾进度)在固定配置下的交付。[当时的开发规划](planning/MCP候选接续与编辑闭环开发规划.md)

## 一次 MCP 工作流

| 顺序 | 调用 | 上一步要留下什么 |
| --- | --- | --- |
| 1 | `project_inspect` | 选定模板 ID，以及绑定目标地图 ID 的已启用 `valve_map` 任务。目标 ID 此时还没有地图。 |
| 2 | `map_plan_create` → `map_create_from_template` | 预览并发布目标地图。`mapId=closure_demo` 对应 `maps/mcp_created/closure_demo/closure_demo.vmap`，发布时写入登记。建图需要工程明确允许源写入。 |
| 3 | `map_summary` → `map_plan_edit` → `map_apply_edit` | 用源图快照规划 `create_world_box`，应用后得到候选 A 的 `planId` 和 `candidateSnapshotId`。 |
| 4 | `map_geometry_catalog` → `map_inspect_mesh` | 都传 A 的 `candidatePlanId`，拿到墙盒 UUID、`topologyHash` 和待开窗的 `faceId`。跨调用使用同一份候选快照。 |
| 5 | `map_plan_edit` → `map_apply_edit` | 仍用原来的工程和地图 ID。传 `baseCandidatePlanId=A.planId`、`snapshotId=A.candidateSnapshotId`，在 `compose` 内执行 `cut_rectangular_opening`，得到 B。 |
| 6 | `map_inspect_mesh` → `build_start` → `build_status` | 用 B 的候选身份复读开窗网格。把 B 的地图 ID 和计划 ID 传入 `mapCandidate`，用 `buildId` 查执行状态和 VPK。 |

测试里的墙盒中心为 `[1100,0,72]`，尺寸为 `[192,16,144]`。网格查询给出法线朝负 Y 的面，墙盒在该方向的世界坐标为 `y=-8`。开窗计划把该面 ID、查询给出的拓扑摘要，以及世界坐标 `[1068,-8,40]` 到 `[1132,-8,104]` 的矩形一起传给适配器。这样可以看出续编的价值。墙在首轮候选中才出现，开窗需要实际读到首轮产物才能选面。同一套链路也可用于从一次铺设、摆放或连线的候选上继续处理下一批操作。

```json
{
  "projectId": "<在 project_inspect 中选定的工程>",
  "taskId": "valve_map",
  "mapCandidate": {
    "mapId": "closure_demo",
    "planId": "<候选 B 的计划 UUID>"
  }
}
```

构建阶段只接收任务 ID 和候选身份。配置确定编译器、输入和产物，MCP 工作目录内的产物可以接着走现有部署流程。部署和开图需要各自的配置及授权。

## 构建任务怎么配，什么时候需要脚本

**同一种 Valve 地图构建只需要维护一份 `compile-valve-staged.mjs`。** 项目里已有这份脚本，P8 展厅验收就在用。固定任务会把项目输入复制到隔离目录。之前直接从该目录调用本机 ResourceCompiler 时遇到内容路径识别问题，因此这份适配脚本负责把隔离输入暂存到 Steam SDK 可识别的独立 addon，再将产物收回 `{output}`。同一 SDK、同类地图和相同产物规则可以一直用这份脚本。[P4 的路径实验](P4/P4-B受控构建实现与验证记录.md) · [P8 展厅的真实任务](P8/P8-A1展厅候选构建验收.md)

“每次换地图都新写脚本”的形态有两个来源。某些试验的目标、依赖或交付格式不同，临时加了脚本；另一些场景只是把同一份脚本放到另一个工程能登记的输入位置。对固定构建来说，前者应先检查现有入口和参数能否表达需求，后者只涉及复用同一个文件。服务只在受控工作区执行已登记的程序和参数。若工程根在 Steam addon，配置中的 `inputs` 必须在该根之内，将这一份脚本作为共享文件分发到工程内固定位置即可，由任务引用它。

本轮给既有脚本的 `--entry` 增加了一个参数形式。它继续接受相对 `--source` 的路径，也能接收位于 `--source` 下的绝对入口。这样 MCP 用 `{work}/…/closure_demo.vmap` 同时完成登记地图的参数匹配和编译入口定位，固定任务只写一次入口路径。[共享 Valve 脚本](../../scripts/compile-valve-staged.mjs)

下面是放在工程根已含同名共享脚本时的 `buildTasks` 条目。按本机配置将 `--game-root` 后面的示例换成 CS2 安装的 `game` 目录。换一张地图时，由管理员更新 `mapId`、入口、预期 VPK 和必要的资产输入，再审查并启用任务。重复构建同一地图时继续用同一个 `taskId`，只换候选计划 ID。

```json
{
  "taskId": "valve_map",
  "mapId": "closure_demo",
  "kind": "valve_map",
  "enabled": true,
  "executable": "node",
  "versionArgs": ["compile-valve-staged.mjs", "--version"],
  "args": [
    "{work}/compile-valve-staged.mjs", "--allow-sdk-stage",
    "--game-root", "C:/Your Steam Library/steamapps/common/Counter-Strike Global Offensive/game",
    "--source", "{work}",
    "--entry", "{work}/maps/mcp_created/closure_demo/closure_demo.vmap",
    "--output", "{output}"
  ],
  "inputs": ["maps", "compile-valve-staged.mjs"],
  "workingDirectory": ".",
  "outputDirectory": "valve-out",
  "artifacts": ["maps/mcp_created/closure_demo/closure_demo.vpk"],
  "timeoutMs": 600000
}
```

如果地图依赖 addon 自制的材质、模型、声音或脚本，把相应资源目录列进 `inputs`。示例选择隔离工程根作为 `--source`，其中只有登记输入。`--allow-sdk-stage` 允许共用脚本创建一个归本次构建所有的 SDK 暂存 addon，供编译器识别内容路径。完成后脚本核对所有权与文件集合再清理。临时验收中的 `proof` 任务直接用 Node 复制输入，只验证 MCP 给 worker 的候选字节，对日常使用没有额外配置要求。

## 实现时怎么把候选接进来

### 同一张图，有三个可以区分的版本

旧调用里，`snapshotId` 同时指正式源图和本轮输入。接续后，地图归属仍由登记源图决定，实际输入则可能是 A。协议保留 `projectId/mapId`，以一个可选的候选计划 UUID 选择读取哪份 VMAP。只有候选查询多返回 `candidatePlanId`，旧查询继续用既有响应。实际读到的 `snapshotId` 始终对应读取的 VMAP。

把 B 交给构建时需要区分三份内容。登记源图根快照证明把候选叠到哪个原始版本上，父候选 A 的快照证明开窗使用了哪一版墙体，B 的快照证明编译器应接收哪份输出。子计划和回执保存直接父候选和根快照。构建沿用原有 `build_start` 参数，并将父候选信息随回执保存；旧回执没有这项时，从原计划快照得到根快照。

### 服务端按计划身份找文件

查询、续编和构建共用候选回执解析。服务端从受控目录和 UUID 推导文件路径，读取已保存的计划与已发布报告，核对工程、地图、登记源路径、计划和报告的一致性。候选只写了一半、只有计划或计划属于别的地图时，工具会返回具体问题。

查询和续编会验证候选字节。规划时，TS 把确定的输入路径交给 C#，C# 沿用原来的基准副本和语义复读流程；应用子计划前再次读取父候选，防止规划之后有人换掉 A。成功的 `map_apply_edit` 发布独立的 B 和回执。重复应用检查并返回已发布结果，也可以从 A 另外分出候选 C。子候选只支持查询、续编和隔离构建，直接写回和恢复入口都会拦截。这样在几何候选上继续做可写回的普通操作时，前面的候选限制依然有效。[候选记录](../../src/mcp-server/map-edit-records.ts) · [输入解析](../../src/mcp-server/map-edit-input.ts) · [编辑编排](../../src/mcp-server/connection-edits.ts)

### 构建只在工作副本中换入 B

构建先复制登记输入，找到固定参数引用的 VMAP，再与 B 所记录的根源图快照比较。登记源图变化时，旧候选还能查询，但这次构建需要刷新基准。检查通过后，worker 的隔离目录才在同一个地图相对路径下收到 B。执行命令仍用配置中的固定参数，正式地图及其资源继续留在原位置。构建过程中会核对实际输入与产物，并通过 `build_status` 返回隔离构建结果。[构建准备](../../src/mcp-server/build-tools.ts) · [构建执行](../../src/mcp-server/build-worker.ts)

## 验收过程与结果

验收改成两条独立证据。通过 MCP stdio 客户端在独立配置中走完整流程，随后用真实 Valve 任务编译同一份候选。已有仓库读图夹具是文本 DMX，写入验收要求 binary 9 / vmap 40，因此本次从现有 `mcp_lab.vmap` 读取模板并复制到本地隔离工程。测试调用只向这个工程发布新图，Valve 暂存目录对本次构建独有。另有一条待验收的产品问题是首次使用的 agent 能否仅从 MCP 的目录和描述发现参数，留到第 6、7 项调整之后。

1. 首轮创建墙盒后，A 复读为 6 面。使用 A 的拓扑与面 ID 生成 B，回执记录 1 个贯穿孔，复读到 16 面。重复应用返回同一份回执，A 的另一条分支保留自己的候选，登记源图和 A 均保留初始字节。
2. 用离线任务复制构建工作目录实际收到的 VMAP，结果字节与 B 一致。另验证了错项目及错地图、未发布计划、父候选改写、过期快照、跨候选游标、衍生候选写回及恢复，以及源图漂移后的构建拒绝。
3. 用已有 Valve 脚本暂存同一 B，编译日志写明入口摘要与 B 一致。ResourceCompiler 汇总 26 项成功、0 项失败，生成约 15.7 MB 的未签名 VPK。本次证据止于结构和编译，Hammer 观察、部署、游戏内碰撞和通行仍各自独立。

本地实测可以从 `.local/closure/test-W0I85K/transcript.json` 看出完整调用顺序。Valve 构建 ID 为 `b3244a9b-df71-4805-ba98-fc5751e8aa40`，报告在 `.local/p4/builds/<buildId>/record.json`，产物位于其 `work/valve-out/maps/mcp_created/closure_demo/`。复现时可只传可写模板做快速验收，也可以附上 SDK 路径加做 Valve 编译。[验收客户端](../../tests/map-candidate-chain-smoke.mjs)

```powershell
npm.cmd run build
$cs2Install = 'C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive'
$template = "$cs2Install/content/csgo_addons/mcp_lab/maps/mcp_lab.vmap"
node tests/map-candidate-chain-smoke.mjs "$template"
node tests/map-candidate-chain-smoke.mjs "$template" "$cs2Install/game"
```

候选接续的离线用例默认使用仓库自编的 `tests/fixtures/editable.vmap`，其文本来源是同目录的 `editable.kv2`。传入实际模板与 SDK 路径可以额外复验 Valve 编译。[离线入口](../../tests/offline-smoke.mjs)
