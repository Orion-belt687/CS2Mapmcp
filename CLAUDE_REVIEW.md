# Claude 审阅：现存问题与收尾路线

原始审阅日期为 2026-11-22，基于提交 `c37b006`，来自 `claude/review` 分支。原始结论和路线保留在正文，后续状态更新在[文末进度表](#收尾进度)。当前能力见 [docs/README.md](docs/README.md)。

依据分三类：**实测**指本次实际运行过；**源码**指读代码得出；**推断**指尚未验证。本次没有启动 Hammer，没有编译地图，也没有进游戏。

## 一句话结论

单项能力已经很全，有 51 个工具和 45 种编辑操作。但 agent 只靠 MCP、从零做出一张可玩地图的闭环还没打通，主要卡在两处：

- **编辑无法逐轮接续**：每次编辑都从登记源图开始，不能在上一份候选上继续改。
- **新图要人工配置**：新图的构建、部署和脚本映射都要人去配。

现有车库样图靠 `scripts/experiments/garage/p9-garage-*.mjs` 串起整个流程，不是 agent 只用 MCP 完成的。

## 已在 c37b006 处理的引导问题

| 问题 | 处理 |
| --- | --- |
| MCP 层没有任何工作流说明，规则只写在 `.agents/skills/cs2-map-edit/SKILL.md` 里，其他客户端看不到 | 新增 [guidance.ts](src/mcp-server/guidance.ts)，服务 `instructions` 约 820 字，讲清快照、候选、`CANDIDATE_ONLY`、写回授权和验收层级 |
| 没有可直接套用的任务入口 | 注册了 `start_map_from_template` 和 `continue_map_edit` 两个 prompt |
| 错误只返回 `code` 和 `message`，agent 不知道下一步做什么 | 常见错误码附带 `hint`。实测 `MAP_CHANGED` 和 `MAP_NOT_FOUND` 都已带上 hint |
| `map_plan_patch` / `map_apply_patch` 名字太通用，容易被当成通用编辑入口 | 描述开头注明“仅用于移动单个 CT 出生点”。工具没有改名，以免破坏兼容 |
| agent 倾向按 `map_plan_edit` 的总 schema 猜参数 | `map_plan_edit` 和 `map_edit_catalog` 的描述都改为提示先查目录 |

验证结果（实测）：

- `npm.cmd run build:ts` 通过。
- `tests/tool-schema-smoke.mjs` 通过，仍是 51 个工具。
- `npm.cmd test` 通过。
- 通过 stdio 能读到 instructions、两个 prompt 和错误 hint。

还有一处没解决：参数没通过 SDK 层的 zod 校验时，请求不会进入 `register` 包装，所以这类错误不带 hint。

## 待解决的大问题

按对“agent 从零建图”的阻碍程度排序。

### A. 闭环缺口

1. **编辑不能在候选上接续**（源码）
   - 现状：[editInput](src/mcp-server/connection-edits.ts) 只接受 `snapshotId + operation`，计划总是读登记源图。几何、材质、地形、街景这些操作又只生成候选，不能写回（会返回 `CANDIDATE_ONLY`，见 `connection-edits.ts` 约 290–300 行）。
   - 后果：多轮制图只有两条路，要么把所有内容塞进一个最多 32 步的 compose，要么由人修改配置、把候选登记为工作输入。
   - 建议：给 `map_plan_edit` 加 `baseCandidatePlanId`，查询工具加 `candidatePlanId`。这是收尾前唯一值得新增的功能。
2. **新图需要人工补配置**（源码）
   - 现状：[map-creation.ts](src/mcp-server/map-creation.ts) 只复制模板并登记地图，不生成构建任务、部署目标和脚本映射。
   - 后果：agent 无法独立把新图推进到试玩。
3. **部署只能带两项产物**（已有审查记录）
   - 现状：只支持地图 VPK 和一份外置脚本，声音库等额外依赖要人工处理。
4. **缺少可玩性检查**（推断）
   - 现状：没有统一检查出生点、封闭性、可达性、悬空和穿插的工具。
   - 后果：agent 无法判断“这张图能不能玩”。
5. **agent 看不到地图**（源码）
   - 现状：没有俯视布局、截图或碰撞报告。
   - 后果：摆放只能靠坐标推算。

### B. 引导与发现

6. **`map_plan_edit` 的 schema 太大**
   - 实测：用 `.local/dist` 产物测得 inputSchema 为 88,790 字节。2026-11-20 的审查记录是修复后 55,600 字节，说明又涨回去了。
   - 建议：顶层只保留 `compose` 和少数常用操作，其余只能通过目录查询。或者给 schema 大小加回归上限。
7. **`map_edit_catalog` 查 `compose` 只返回一个占位壳**（源码）
   - 后果：哪些操作只能放在 compose 里用（水池、喷泉、窗套、梯子等），agent 要读长描述才知道。
8. **资源白名单很窄，而且只能撞错才发现**（源码）
   - 圆柱和拱形只能用 2 种 dev 材质，混合材质 2 种。直段 SmartProp 的目录已列出档案与支持等级，放置仍校验资源哈希。
   - 建议：目录直接返回每个操作允许的资源列表。
9. **坐标空间混用**（源码）
   - 创建操作用 `local`，变换和复制用 `world`，混合涂刷用 `mesh_local`。
   - 建议：在 instructions 或目录里加一张对照表。

### C. SmartProp（收尾前的最后一块）

10. **SmartProp 共享档案、资源取证与三维路由**
    - 檐沟与栏杆沿用旧调用。防撞柱只添加 JSON 档案，就能通过通用接口放置、复读和改长。[共享档案](src/MapAdapter/SmartPropProfiles.json) · [实现和验收](docs/development/P9/P9-A9通用SmartProp实现记录.md)
    - `smartprop_extract` 从编译资源生成草稿，`smartprop_infer_ports` 从模型提取三维接口。已登记样例支持参数覆盖和随机种子。`kit_route` 保留 Inferno 栏杆既有摆放，同一入口已生成竖向落水管和 4 英寸管件候选。用户确认渲染、拖动方向和碰撞，Hammer 保存件用于类数组与原位编辑回归。[第二阶段验收](docs/development/P9/P9-A9通用SmartProp实现记录.md#第二阶段验收)

### D. 工程管理

11. **代码过密，难以维护**（源码）
    - `server.ts` 单行最长约 2000 字符，51 个工具在同一文件里注册。
    - 建议按领域拆分注册文件。
12. **`npm test` 只覆盖 P1 链路**
    - `test:p9`、`sound-tools-smoke`、`static-overlay-smoke`、`basic-tools-regression` 等需要逐个手动运行。
    - 建议：用一条命令跑完所有不依赖游戏的 smoke。
13. **文档以阶段为主，难以看出现状**
    - `docs/` 约 100 篇，P0–P9 的实现记录、规划和验收混在一起。审查文档里已经点名了误导性的标题。
14. **`.local` 有 4.4G，而且混着必需文件**（实测）
    - 不能整个删，下面这些要保留：
      - `config/projects.local.json` 引用的 `.local/closeout/hachimi-*` 和 `.local/closeout/valve`
      - MCP 启动入口 `.local/dist`
      - 按约定保留的 `.local/p3/api/`
      - 部署恢复可能用到的 `.local/p8` 备份（推断）
      - `.local/地图归档`（需要用户确认）
15. **`scripts/` 里实验脚本和必需脚本混在一起**
    - 必需：`build.ps1`、`debug-session.ps1`、`compile-valve-staged.mjs`，以及配置引用的 `lab_io*.js`、`main.*`、`p7c_chicken.*` 等。
    - 可归档：`p9-garage-*.mjs`、`streetscape-demo.mjs`、`p0.ps1`、`network-diagnostic.ps1`。

## 收尾路线

1. **冻结功能**：SmartProp 第二阶段已交付，剩余能力登记在 [已知限制](docs/known-limitations.md)。
2. **先提交当前工作树**：按主题分批提交，每批核对暂存差异。
3. **补闭环**：时间只够一项的话，做问题 1（从候选接续）。然后把问题 6 的 schema 体积降下来，并补问题 7 的 compose 目录。
4. **干净 agent 验收**：只给 MCP，不给 `scripts/` 和 `docs/`，让它从模板做一张小图并修改一轮。记录每个卡点，这是对引导最直接的检验。
5. **收拢测试**：`npm test` 覆盖全部离线 smoke。
6. **收拢文档**：
   - 保留：README（安装）、`docs/README.md` 能力表（唯一的现状入口）、已知限制、一篇架构说明、几篇教程。
   - 归档：P0–P9、planning、MG_HACHIMI 移到 `docs/archive/`，开头注明“历史记录，不代表现状”，并更新链接。
7. **清理目录**：
   - `scripts/`：可归档的脚本移走或删除，git 历史里仍有。
   - `.local/`：先列出被引用和需保留的路径，再按清单经用户确认后删除。`dist`、`obj`、`npm-cache` 都能重新生成。
8. **发版**：打 `v1.0` tag，写 CHANGELOG 和已知限制，附上 KeyValues2 的 MIT 许可声明。

## 后续工作

- 发布前继续核对许可证、变更日志和公开配置。使用已建立的离线测试入口验证发布用源代码与依赖锁文件。
- agent 效率、工具提示和第 8、9 项留待后续。届时优先观察完成同一制图任务所需的 schema 体积、查询和重试次数，再改资源提示和坐标说明。
- 第 2–5 项按实际发布需求安排，涉及任意新图自动配置、更多部署产物或整图验收。

## 收尾进度

更新于 2026-11-28，覆盖 `dev` 上的候选闭环、工具注册拆分、目录与 schema 改动及离线测试。历史地图与 SmartProp 结论沿用已有验收记录。

| 审阅项 | 状态 | 已完成的部分或剩余验收 |
| --- | --- | --- |
| 1 候选接续 | 已完成固定配置范围 | `e078f1b` 支持从候选查询、续编和构建。已用 stdio 建图、建墙、开窗并通过 Valve 编译。[实现与验收](docs/development/MCP候选续编与构建.md) |
| 2 新图配置 | 部分完成 | 已能预先绑定固定模板和目标地图的构建任务。任意新地图的构建、部署和脚本映射仍需管理员配置。[配置示例](docs/development/MCP候选续编与构建.md#构建任务怎么配什么时候需要脚本) |
| 3 多产物部署 | 待做 | 现有部署接收地图 VPK 与一份外置脚本。声音库等附加产物需要单独处理。[已知限制](docs/known-limitations.md#地图编辑与试玩) |
| 4 整图可玩性 | 待做 | 已有按操作的结构复读和个案实测。统一的出生点、封闭性与可达性检查尚缺。[已知限制](docs/known-limitations.md#地图编辑与试玩) |
| 5 地图可视化 | 待做 | 已能查对象和空间位置。尚缺统一的布局图、截图或碰撞视图。 |
| 6 编辑工具 schema | 已完成 | `map_plan_edit.inputSchema` 从 71,024 缩到 1,267 UTF-8 字节。公开通用字段和步骤外形，规划前执行原有完整校验。回归上限为 4,096 字节。[验收](tests/tool-schema-smoke.mjs) |
| 7 `compose` 目录 | 已完成 | 列出通用批量的 42 种子操作、调用层级、1–32 步限制和别名规则，保留固定三步接线变体。[操作目录](src/mcp-server/edit-catalog.ts) |
| 8 资源提示 | 部分完成 | SmartProp 目录已展示资产与套件，一些操作 schema 列出固定材质。其余优先补调用前可查的资源范围。[操作目录](src/mcp-server/edit-catalog.ts) |
| 9 坐标说明 | 待补引导 | 各操作已有自己的 `coordinateSpace` 约束。仍需说明怎样从查询结果选择 `local`、`world` 或 `mesh_local`。 |
| 10 SmartProp | 已完成当前交付 | 旧调用、通用档案、资源取证和已登记三维路由已有验收。未覆盖能力继续列在已知限制。[第二阶段验收](docs/development/P9/P9-A9通用SmartProp实现记录.md#第二阶段验收) · [已知限制](docs/known-limitations.md#smartprop) |
| 11 工具注册拆分 | 已完成审阅建议 | `9ca435b` 把 54 个工具拆为六组。前后逐项比对名称、描述、schema 和注解一致。编辑编排内部仍可按需继续拆。[源码入口](README.md#修改-mcp-工具) |
| 12 离线测试入口 | 已完成 | `npm test` 使用临时配置和自编 VMAP。全新源码快照从锁文件还原依赖并构建，19 项离线用例通过。原本机地图检查由 `npm run test:cs2` 保留。[离线入口](tests/offline-smoke.mjs) |
| 13 文档入口 | 部分完成 | 已有安装、按任务查能力、已知限制和开发索引。阶段文档继续提供历史证据。[能力索引](docs/README.md) · [开发索引](docs/development/README.md) |
| 14 `.local` 盘点 | 已完成 | 清理 95 份旧测试和重复 VMAP，目录从 6.98 GiB 降到 4.02 GiB。保留实际配置引用、API 历史、部署备份和验收地图。已核对文件哈希及 MCP 查询。[盘点与清理](docs/development/本机产物保留与清理.md) |
| 15 脚本目录 | 已完成 | 16 个实验入口移到 `scripts/experiments/`。街景生成、回放、场景和复读按职责拆分，车库门控参数单独维护。P0 自测、街景完整回放和泳池独立生成通过。[脚本清单](scripts/README.md) |
| agent 效率和引导 | 暂缓 | 已有固定参数的 stdio 闭环证据。后续围绕查参数、重试和续编效率做对照。 |
| 发布准备 | 部分完成 | 已用全新源码快照走过依赖还原、构建与离线测试。仍需核对许可证、变更日志及发布内容。 |
