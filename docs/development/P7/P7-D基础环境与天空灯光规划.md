# P7-D 基础环境与天空灯光设置

状态：D1a/D1b 首批编辑工具已实现，构建、候选与隔离写回恢复通过；Hammer、Valve 编译和游戏视觉验收待完成。实际范围与限制见 [实现记录](P7-D实现与验证记录.md)，接手验证见 [功能验证手册](P7-D功能验证手册.md)。作为 P7 模板建图的增量能力，允许 agent 在新图和已有地图中查询、创建和调整基础环境。游戏效果复用 P8 构建和试玩流程。P9-A 负责几何，本专题负责天空与照明设置。

## 实施前缺口

现有创建目录包含有限的 `light_omni2` 字段，更新目录包含模型、按钮、出生点和世界文字。尚未提供 `env_sky` 及全局环境照明的正式创建和更新路径。模板可继承既有环境，但后续调整需要有类型的编辑操作。[实体定义](../../../src/mcp-server/point-entities.ts) · [扩展实体](../../../src/mcp-server/extended-points.ts)

## D0　查询模板与本机定义

### 本机调查与建图检查清单（2026-11-18）

已读取当前安装的 Valve FGD。入口 `game/csgo/csgo.fgd` 包含 core 基类和 CS2 覆盖，须合并 include、继承、exclude、重定义及 remove_key 后确定可编辑字段。字段在定义中出现属于静态证据，保存和运行效果仍待样本验收。对 `mcp_lab.vmap` 的字符串检查发现 `env_sky`、`light_environment`、`env_cubemap_fog`、`post_processing_volume` 和 `env_combined_light_probe_volume`，后续 D0 需结构解析确认对象数及有效值。

建图时先检查已有设置，按目标环境调整。下列优先级是本项目的开发安排。

| 时机 | 节点 | agent 应查询和调整的内容 | 代表验收 |
| --- | --- | --- | --- |
| 首次环境配置 | `env_sky` | 天空材质 `skyname`、朝向、`tint_color`、`brightnessscale`、启用状态和名称引用 | 天空可见，材质依赖可构建，旋转和亮度与候选一致 |
| 首次环境配置 | `light_environment` | 太阳方向、`color`、`brightness`、直射模式，以及天空照明 `skytexture`、`skytexturescale`；未引用 IBL 时检查 `skycolor`、`skyintensity` | 阴影方向、室内外亮度和天空照明来源可解释 |
| 首次环境配置 | `post_processing_volume` | 全局 `master`、`postprocessing` 资源、`enableexposure`、`minexposure`、`maxexposure`、适应速度和过渡时间 | 同一路线室内外移动时曝光可复现，全局与局部体积来源明确 |
| 首次检查，按视距需求编辑 | `env_gradient_fog` | 颜色、强度、最大不透明度、起止距离、衰减、高度雾及 `farz` | 近远目标和高低位置的可见度；远裁剪单独记录 |
| 首次检查，按天空雾需求编辑 | `env_cubemap_fog` | 来源模式、引用 `env_sky` 或材质、距离、高度、不透明度及模糊参数 | 天空引用正确，远景雾颜色和遮挡符合预期 |
| 空间轮廓确定后，随布局更新 | `env_combined_light_probe_volume` | 体积边界、优先级、探针密度与反射采样位置；烘焙资源由构建管理 | 玩家或动态物体亮度、金属反射、室内外交界 |
| 按覆盖划分需要 | `env_light_probe_volume`、`env_cubemap_box` | 独立照明探针或反射体积的范围、优先级和边缘过渡 | 多体积交界及指定区域的动态物体或反射表现 |
| 第一轮室内试玩 | `light_omni2`、`light_rect`、`light_barn` | 位置朝向、色强、光源形状、尺寸与适用阴影/直射模式；按 CS2 覆盖固定字段 | 门口、按钮和通路可辨认，阴影及构建结果可查 |
| 雾和曝光基线确定后 | `env_player_visibility` | 玩家可见度强度、玩家雾距离和最大密度倍率 | 同一距离下玩家与背景的辨识度，记录实际测试条件 |
| 存在局部雾时 | `fog_volume` | 体积与 `FogName` 目标引用、启用状态 | 跨越边界后的雾效果及目标解析 |
| 使用 3D 天空时 | `sky_camera`、`skybox_reference` | 摄像机位置、缩放及天空地图引用；按 CS2 有效字段编辑 | 远景位置、比例与主图衔接 |

`env_wind`、环境声音及特效在素材和氛围需要时扩展。出生点、购买区与玩法规则继续由已有实体和玩法规划负责。D0 可一并报告它们的存在及缺失，但环境预设只修改计划中明确选中的设置。

### 已确认的 CS2 字段边界

- `light_environment` 的直射模式覆盖为 None、Baked、Stationary。部分阴影级联字段被移除，`baked_light_indexing` 的注释注明目前对此实体无效。目录应解释有效性，避免把这些字段当成可靠控制。
- `env_tonemap_controller`、`postprocess_controller`、`env_volumetric_fog_controller`、`env_volumetric_fog_volume`、普通 `env_cubemap` 在 CS2 排除表中。本轮优先使用表中 CS2 环境路径。遇旧图对象时保留并报告兼容性。
- `env_sky` 和 `fog_volume` 在排除后有 CS2 重定义，须按最终定义解析。`fog_volume` 的旧 `PostProcessName` 和 `ColorCorrectionName` 已失效，曝光由 `post_processing_volume` 独立处理。
- `sky_camera` 的一批旧雾字段被移除。`BaseLightProbeVolume` 的部分资源或运行时选项也被移除。查询应返回实际值和可编辑性，写入按最终白名单执行。

本机来源均为当前安装的 Valve 文件。

- [CS2 定义及覆盖](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo/csgo.fgd:54>)，雾约第 312 行、天空第 419 行、环境光第 847 行、探针第 1055 行起。
- [环境光与 IBL 字段](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/core/lights_base.fgd:24>)，含从 HDR 天空估算环境光的编辑器操作说明；是否可由 MCP 调用待验证。
- [光照探针和反射定义](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/core/lights.fgd:27>)。
- [CS2 后处理体积](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo/postprocessing.fgd:12>)。
- [局部灯光定义](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/core/lights2.fgd:38>)，结合 CS2 对这些类的覆盖使用。

读取目标地图的环境实体、地图级属性和相关资源引用，给出对象 ID、原始字段、继承来源及当前可编辑范围。天空显示、方向光、间接照明、曝光和反射分别说明作用及来源。“环境光”请求应先定位用户要改变的效果，再选择对应设置。实体名、字段、单位、默认值和支持范围以本机 FGD、资源声明和 Hammer 保存样本确定。

在同一基准副本分别更换天空、调整太阳方向、改变光强并另存，记录单项字段差异和所需构建任务。存在多个同类环境实体时列出影响范围并要求计划明确对象 ID，无法确定全局或局部作用范围时返回缺口。

## D1　首批编辑能力

首批分两轮交付。D1a 覆盖天空、环境光和全局曝光，D1b 覆盖两类雾及组合探针体积，按车库样例选用。已有点光源的更新同步补齐。每轮都先识别模板配置，再预览需要新增或修改的对象；多种雾、多个 master 体积和重叠探针的实际选择规则在样本中单独确认。简单雾和曝光纳入基础配置能力，体积形状及引用校验与数值字段一起实现。

- 支持已验证的 `env_sky` 天空资源引用及其必要可调字段。复用资源搜索和身份校验，确认资源可在目标 addon 构建与加载。具体字段和资源类型在 D0 后固定。
- 支持本机样本确定的全局光源方向、颜色与强度。补全现有点光源的对应更新能力，使 agent 可以调整已放置的灯。
- 创建和修改复用 `map_entity_catalog`、`map_plan_edit`、`map_apply_edit` 和组合计划。目录逐类列可创建及可更新字段，预览旧值、新值、单位、资源变化及构建要求。
- 所需地图级字段若位于 world 或设置元素，采用明确的字段白名单及专用操作接入同一候选流程。保留其他属性及未知字段。

首版以同一车库从默认环境改为一组明确的天空和光照配置为验收样例。检查天空实际变化、指定方向的阴影，以及室内外亮度。曝光相关设置在比较时保持可记录、可复现，必要时单独调整并说明原因。结构复读、Hammer 保存、地图编译和游戏观察分别记录，所有改动关联同一版本。

## D2　按实际问题扩展

D2 扩展局部曝光与雾切换、独立反射或照明探针、玩家可见度及 3D 天空配置。先核对当前 CS2 工具的实体、资源和构建要求，再开放参数。天空画面变化和场景照明变化各有独立验收。

玩法模式、出生与回合规则沿用现有实体及脚本能力按玩法补充。P9-C 验收本地玩法，分发包的基础信息列入[未来地图完善与交付调研](../planning/未来地图完善与交付调研.md)。每个新增设置明确其所属实体、world 属性、资源或运行配置。

## 最小验证

一个合法环境组合候选和一个资源缺失或字段不受支持的拒绝用例。成功候选检查原值、引用和语义差异，隔离写回恢复核对基准哈希。需要重新烘焙或编译的变化通过登记任务完成，再按 P8 核对实际加载版本和观察。参数上限与编辑器状态检查沿用项目约定。
