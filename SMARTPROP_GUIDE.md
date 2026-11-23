# 通用 SmartProp 实施指导

本文写给接手实现的 agent（Codex），定于 2026-11-22，起点为 `dev` 分支提交 `c37b006`。

目标是把现在按资产写死的两种直段 SmartProp（檐沟、通用栏杆）改造为三部分：**通用实例读写**、**数据化的资产档案**、**按几何形态区分的拟合方式**。这样新增资产只需要添加数据。

动手前先阅读：

- 仓库协作约定：[AGENTS.md](AGENTS.md)
- 现状与收尾路线：[CLAUDE_REVIEW.md](CLAUDE_REVIEW.md)
- 已有 SmartProp 记录：[P9-A扩展SmartProp镜像与曲线布线](docs/development/P9/P9-A扩展SmartProp镜像与曲线布线.md)、[P9-A5直檐沟SmartProp实施与验收](docs/development/P9/P9-A5直檐沟SmartProp实施与验收.md)
- 选材清单：[Valve-SmartProp选材清单](docs/development/planning/Valve-SmartProp选材清单.md)

## 1. 设计依据

各类资产的铺装逻辑（扶手转角、管道弯头、檐沟排布）由各自的 `.vsmart` 定义，Hammer 负责求值。MCP 不需要重新实现铺装算法，只需要写对实例的输入字段。

本节结论来自对 `.local/p9/a5-zoo-d4dfa46b/smartprop_zoo.kv2` 的统计（2026-11-22 实测，共 835 个实例、138 种资产）。所有实例的可调输入都落在以下几类：

| 输入通道 | VMAP 字段（`CMapSmartProp`） | zoo 中的例子 |
| --- | --- | --- |
| 变换 | `origin`、`angles`、`scales` | 全部实例 |
| 暴露参数 | `nodeData.parameters.values[]`，每项含 `parameterID`、`parameterName`、`value` | `Enable_Glass = false` |
| 尺寸手柄（Sizer） | `nodeData.configuration[].value.m_LocatorConfig[].value` 中的 `m_LocatorName`、`m_vDeltaMin`、`m_vDeltaMax` | `sizer_width`、`Length`、`Height`、`sizer_depth` |
| 旋转手柄、定位器 | 同一位置的 `m_flDeltaValue`、`m_DeltaTransform` | `Wheel_Rotator`、`loc_01`、`Piston_Base` |
| 变体与随机 | `configuration[].value` 中的 `elementPath`、`choiceValue`、`randomSeed` | 共 4806 个配置项 |
| 外部路径 | `shapeReferences` 指向 `CMapPath`，路径的子节点为 `CMapPathNode` | `models/generic/bird_spikes_01/bird_spikes_01.vsmart` 绑定一条 4 节点路径 |

另外两点：

- 实例中缓存的求值结果（`m_Parts`、`m_ResourceNames`、`m_Deformers` 等）可以不写。现有檐沟和栏杆写入时没有这部分，已通过编译，见 A5 记录。
- `.vsmart_c` 可用 VRF 反编译查看。例如 `.local/p9/a5-assets-qTOe9y/ladder_01.vsmart_c.vrf.txt` 中包含 `m_Variables`、变量 `_class` 和 `m_bExposeAsParameter`，所以资产的参数和手柄可以自动提取。

## 2. 目标结构

### 2.1 第 1 层：通用实例读写（C#）

从 [LinearSmartProp.cs](src/MapAdapter/LinearSmartProp.cs) 中抽出与资产无关的部分，新建 `src/MapAdapter/SmartPropInstance.cs`：

- `Write(doc, node, spec, id, reference)`：按规格写入变换、参数、配置、手柄和 shapeReferences。现有 `Initialize` 中的固定字段（`lightingGroup` 到 `renderWithDynamic`）照搬，不改默认值。
- `Read(doc, objectId)`：把实例解析为同一份规格。未知字段原样保留；遇到共享引用、锁定求值或无法识别的配置时拒绝修改，现有 `RequireSingleOwner` 直接复用。
- `Inspect`：任意 SmartProp 实例都返回资产、变换、参数、配置和手柄的原始值，以及该资产在档案中的支持等级。

### 2.2 第 2 层：资产档案（数据）

档案放在 `src/MapAdapter/SmartPropProfiles.json`，构建时随适配器复制。TS 端和 C# 端读取同一份文件，不再各自维护常量。目前写死在 [smart-props.ts](src/mcp-server/smart-props.ts) 中的 `profiles` 和在 `LinearSmartProp.cs` 中的 `Profile` 都迁到这里。

档案示例（数值取自现有栏杆实现）：

```json
{
  "asset": "models/generic/trimkit_01/trimkit_01_railing_generic.vsmart",
  "sha256": "8C7277CB3A7BBDD2FF96453245D0A3EC3CC4A6EC65366544458898C117F301DA",
  "level": "compiled",
  "fits": ["line"],
  "frame": { "lengthAxis": "+Y", "slope": { "maxRisePerUnit": 0, "via": "roll" } },
  "classNames": ["CSmartPropElement_FitOnLine", "…与现有 RailingProfile.Classes 一致…"],
  "controls": {
    "length": { "elementPath": [586], "locator": "sizer_width", "field": "m_vDeltaMax", "component": 1,
                "default": 32, "min": 64, "max": 320 }
  },
  "parameters": {},
  "variants": null,
  "notes": "带额外嵌套控件的实例不支持改长。"
}
```

字段说明：

- `level` 取值为 `default_only`、`fit_verified`、`compiled`、`playtested`，含义见第 3 节。
- `fits` 列出该资产允许的拟合方式。
- `controls` 把语义输入映射到原始字段。
- `parameters` 只收录 `m_bExposeAsParameter = true` 的变量，写明类型、默认值和允许范围。
- 檐沟档案照样迁移，`maxRisePerUnit` 设为 0.125，路径为 `[409]`，`locator` 为空字符串，长度 64–640。

### 2.3 第 3 层：拟合方式（TS 规划，C# 写入）

拟合方式负责把 agent 给出的几何输入换算成第 1 层的规格。

| `fit.kind` | agent 输入 | 换算方式 | 首个样本资产 |
| --- | --- | --- | --- |
| `point` | `origin`、`angles?` | 直接写变换；手柄保持默认 | 选材清单中任一无手柄资产，例如 `italy_windowkit01a_decals.vsmart`，需先确认 |
| `line` | `start`、`end` | 按现有 `LinearSmartProp.Placement` 计算 yaw/roll，写入长度手柄 | 檐沟、通用栏杆（迁移） |
| `rect` | `surface`（meshId、topologyHash、faceId）、`center`、`width`、`height` | 由面法线得到朝向，写两个手柄 | Italy 窗套或 `roof_shingles_generic_01.vsmart` |
| `path` | `points`（折线或三次 Bézier，复用 [path-geometry.ts](src/mcp-server/path-geometry.ts) 的采样） | 新建 `CMapPath` 和 `CMapPathNode`，写入 `shapeReferences` | `bird_spikes_01.vsmart`（zoo 已有样本） |
| `kit_route` | 套件名、`points` | 拆成直段和转角件，在 compose 中展开为多个 `line` / `point` 实例 | `gutter_kit_pipes_generic_01.vsmart`，或 Inferno 直段加转角 |

`kit_route` 只是 TS 端的展开，不新增适配器操作。每个套件在档案中登记一组 `joints`，包括转角件资产、可用角度、两侧接口偏移和朝向。路由算法所有套件共用。

## 3. 支持等级与对外说明

| 等级 | 含义 | 可写回 |
| --- | --- | --- |
| `default_only` | 档案只由自动提取生成。允许 `point` 放置、改暴露参数和随机种子，手柄保持默认。 | 否，返回 `CANDIDATE_ONLY` |
| `fit_verified` | 人工核实坐标轴、手柄方向和范围，所列拟合方式的候选可以复读。 | 否 |
| `compiled` | 同一候选经过 Hammer 另存复读和 Valve 编译。 | 按现有写回规则逐项开放 |
| `playtested` | 有游戏内外观、碰撞或交互的确认记录。 | 是 |

新增或修改的工具要求：

- `smartprop_describe { projectId, asset }`：只读。返回档案；没有档案时返回自动提取结果，等级为 `default_only`，并给出可用的拟合方式。
- 编辑操作 `place_smartprop { asset, coordinateSpace: 'local', fit, parameters?, variant?, seed? }`。
- 编辑操作 `edit_smartprop { objectId, length? | size? | parameters? | variant? | start/end? }`。
- `map_inspect_smartprop` 改为接受任意 SmartProp 实例。
- `place_linear_smartprop` 和 `resize_linear_smartprop` 保留，内部转换为新操作。旧调用的输出字段保持不变。
- `map_edit_catalog` 查到 `place_smartprop` 时，附带已登记资产及其等级。
- 资产不在档案中且未通过自动提取的，返回带 hint 的错误。在 [guidance.ts](src/mcp-server/guidance.ts) 的 `hints` 中补充新错误码的提示。

## 4. 实施步骤

每一步单独提交，提交前按 AGENTS.md 说明范围、验证结果和拟用提交信息，并请求批准。

### 步骤 0：对照实验（先做，决定 L0 能否成立）

需要回答三个问题：

1. **`m_ClassNames` 能否推导。** 用同一个无手柄资产生成三份 `point` 候选，`evaluationVersion.m_ClassNames` 分别取：
   - a：zoo 中同资产实例的原值；
   - b：从反编译结果收集的全部 `_class`；
   - c：空数组。
2. **`elementPath` 指什么。** 对照栏杆的 `[586]`、檐沟的 `[409]` 与各自反编译结果，判断它是元素 ID（`m_nElementID`）还是子节点索引路径。再用第三个带手柄的资产确认。
3. **参数覆盖写法。** 以 zoo 中 `Enable_Glass` 的写法为准，写一个参数覆盖，复读确认。

完成标准：三份候选都由用户在 Hammer 中打开，记录是否正常显示、另存后 `m_ClassNames` 是否被改写；至少一份能通过 Valve 编译。不能调用 computer-use；需要打开 Hammer 时，请用户协助。

结论写入 `docs/development/P9/P9-A9通用SmartProp实现记录.md`。如果 a、b、c 都不能用，`default_only` 改为必须提供 zoo 样本才能放置，并在本文件中注明。

### 步骤 1：`smartprop_describe` 与档案草稿生成

1. 先确认本机 VRF 的来源和调用方式（已有 `.vrf.txt` 产物，但仓库中没有调用代码）。将 VRF 作为可选外部工具登记在 `config/*.local.json`，子进程按 AGENTS.md 校验参数、超时和退出码，以 UTF-8 读取输出。
2. 解析反编译出的 KV3，提取 `m_Variables`（只要暴露参数）、各 Sizer/Rotator/Locator 的名称、元素路径与默认值、PickOne 的选项数，以及是否含路径输入或 Trace 类操作。
3. 搜索前缀同时覆盖 `models/` 和 `smartprops/`。目前 [model-schemas.ts](src/mcp-server/model-schemas.ts) 中的 `smartPropPath` 只接受 `models/`。
4. 输出与第 2.2 节格式一致的档案草稿，未核实的字段标为 `null`。

完成标准：对檐沟、栏杆、`ladder_01` 和 `bird_spikes_01` 各生成一份草稿。前两份与现有常量逐项一致，即长度路径、定位器名、默认长度、类名列表都相同。

### 步骤 2：迁移现有两个资产（不改变行为）

1. 实现 `SmartPropInstance` 和 `SmartPropProfiles.json`，`LinearSmartProp` 改为通过档案调用。
2. 回归要求：对同一输入，迁移前后生成的候选在 `CMapSmartProp` 子树上字段完全一致（ID 和引用 ID 除外）。`tests/p9-extension-smoke.mjs` 以及现有檐沟、栏杆相关测试全部通过。
3. 调用点 `WorldGeometry.cs`（约 223 行）、`BatchEdits.cs`（约 66 行）、`MapQueries.cs`（约 36 行）、`batch-edits.ts`（约 174 行）随之修改。

### 步骤 3：`place_smartprop` 的 `point` 方式与参数覆盖

依据步骤 0 的结论实现 `default_only` 等级。正例：放置一个无手柄资产，并覆盖一个布尔参数。反例：未知资产、未暴露的参数名、类型不符的参数值、资源哈希变化。

### 步骤 4：`rect` 方式

用一个窗套或屋瓦资产，在两个不同尺寸的洞口或屋面上各生成一份候选。先在 Hammer 中确认两个手柄的轴向，再登记为 `fit_verified`。

### 步骤 5：`path` 方式

以 zoo 中 `bird_spikes_01` 和它的 `CMapPath` 为模板，确定路径对象的必填字段（`interpolationType`、`closedLoop`、节点结构等），复用 `path-geometry.ts` 的采样。正例为一条 3 点折线；反例为点数超限，或路径被其他对象共享。

### 步骤 6：`kit_route` 方式

选落水管弯头，或 Inferno 栏杆的直段加转角。在 Hammer 中量取接口偏移并写进 `joints`。正例为一条 L 形路线。用现有模型拼装的 `place_drainpipe_run` / `place_railing_run` 做外观对照。

### 步骤 7：目录、文档与收口

- 更新 `map_edit_catalog`、`docs/README.md` 能力表的 SmartProp 行，以及 `CLAUDE_REVIEW.md` 第 10 项的状态。
- 把 `docs/development/planning/Valve-SmartProp选材清单.md` 中已实现的资产标注等级。
- 之后停止新增 SmartProp 功能，进入 CLAUDE_REVIEW.md 的收尾路线。

## 5. 约束与注意事项

- 遵守 AGENTS.md：修改 VMAP 时保留完整 DMX 图、未知字段、引用与 ID；只对 binary 9 / vmap 40 生成候选；候选和日志放 `.local/`；保留 `.local/p3/api/`。
- 不要在 MCP 中模拟 SmartProp 求值，也不要声称能预测输出范围。带 Trace 吸附的资产在档案中标明 `usesTrace: true`，返回结果提示需要在 Hammer 或编译后检查。
- 档案中的 `sha256` 必须与本机资源一致，不一致时沿用 `SMARTPROP_RESOURCE_CHANGED`。
- 结构复读、Hammer 另存、Valve 编译、游戏验收分别记录，不要合并成"已完成"。
- `default_only` 的资产一律不开放写回。
