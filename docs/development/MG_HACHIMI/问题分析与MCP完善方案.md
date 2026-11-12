# MG_HACHIMI 问题分析与 MCP 完善方案

日期：2026-10-29。本轮只读比较代码、读取上轮地图导出和检查特定资源路径；不修 bug、不改地图/脚本/Pulse/模型、不安装依赖、不运行测试或编译。用户报告的故障作为真实使用反馈记录；下文的根因尚待现场证据确认。

同日规划融合：本文保留地图问题与证据；通用 MCP 能力、当前阶段编号和实施顺序统一归入 [总体规划 v0.2](../planning/CS2地图编辑MCP总体规划.md) 与 [P3 剩余实施计划](../P3/P3剩余能力与实施计划.md)。本次融合仅调整文档，未实施地图修复。

## 1. 本地源码与 GitHub fork 的差异

| 比较项 | 本次结果 |
| --- | --- |
| 本地仓库 | `C:\AProgramminglang\Sourse\MG_HACHIMI\mg_hachimi` |
| 当前分支 | `main` |
| origin | `git@github.com:Orion-belt687/mg_hachimi.git` |
| upstream 配置 | `git@github.com:GEEKiDoS/mg_hachimi.git` |
| 本地 HEAD | `e149702d1ccb99c4b6caac1b3de384eca807a87d` |
| 在线 fork 默认分支 HEAD | 同一提交，提交说明 `add data saving` |
| 本地提交时间 | 2026-03-14 16:02:52 +0800（Git 原始时间） |
| 已跟踪文件 | 368 个 |
| `git diff --name-status HEAD` | 无输出，即未报告已跟踪内容修改 |
| 工作区状态 | `status --short` 及包含 untracked/ignored 的状态查询均无条目 |

**结论：本地仓库与本次在线读取到的 fork 默认分支处于同一提交，Git 没有报告本地内容差异。** 在线证据为 [fork 的对应提交](https://github.com/Orion-belt687/mg_hachimi/commit/e149702d1ccb99c4b6caac1b3de384eca807a87d)。没有比较 fork 的其他分支或 upstream 最新提交；也没有把这次提交差异误当成“当前仓库差异”。

Git 只使用单命令 `safe.directory` 指定该仓库，未修改全局设置；环境无法读取用户级 Git ignore 文件，故不声称忽略规则与用户正常终端完全一致。没有 fetch/pull、重置文件或反复计算 SHA-256。

### 必须区分：仓库源码、Steam 工作目录和实际游玩产物

本次额外发现，Steam 安装下的 `content/csgo_addons/mg_hachimi` 已存在，但顶层仅有 `maps`、`postprocess`、`soundevents`、`sounds`。检查的 `maps/scripts/main.vjs`、两份关键模型源码及 Pulse 源文件均不在相应位置，而仓库中这些文件存在。

对应 `game/csgo_addons/mg_hachimi` 中，本次定点检查的 `main.vjs_c`、电视/选曲/音符模型 `.vmdl_c`、Pulse `.vpulse_c` 和 `cfg/_m_0.cfg` 都没有找到松散文件。没有扫描或解包 VPK，因此不能断言游戏完全没有这些资源，也不能认定该目录就是用户实际游玩的 Workshop 版本。

**这比“本地 Git 落后于 fork”更值得先确认：当前游玩的 addon/Workshop 包、准备编辑的源码副本，可能不是同一套内容。** 若它们不同，修改仓库不会自动改变游戏效果。建议新建 `mg_hachimi_debug` 导入完整源码，作为本轮编辑与后续验证目标；导入步骤见 [Workshop Tools 手动导入指南](WorkshopTools手动导入与素材浏览.md)。

## 2. 用户问题清单及共同依赖

| 编号 | 用户反馈 | 源码中对应的主要链路 |
| --- | --- | --- |
| P1 | 选曲滑动栏失效 | `SongList.onTick` → `pulseent.SetSongItem/SetSongItemProgress` → 选曲模型动画参数 `Progress` |
| P2 | 电视封面显示失效 | 当前谱面 `monitorMaterialGroup` → `HachimiGame.updateMusic` → `hachimi_monitor.SetMaterialGroup` → 模型材质组 |
| P3 | 音乐开始后六轨音符无法正常初始化、移动 | 调度/谱面帧 → `spawnMaodie` → `NotePool.rent/Note.init` → 动态实体、父子挂点 → Pulse 的 `Position/IsUp` |
| P4 | 很多按钮失效，包括出生点前台面小按钮 | 交互/伤害过滤 → `OnPressed` 或 `OnIn` → `scriptent.RunScriptInput` → 已注册回调及游戏状态 |

地图内保存的共享控制对象为 `scriptent` 和 `pulseent`。Pulse 文件确有 `SetTarget`、`SetPosition`、`SetIsUp`、`SetSongItem`、`SetSongItemProgress` 等入口及 `CPulseCell_Step_SetAnimGraphParam` 节点；模型源码也存在对应动画图和参数。因此，选曲位移与音符运动共同失效时，Pulse/动画图加载及执行链是高优先级假设。电视封面使用另一条材质组链路，不能直接归到同一节点。

用户已观察到音乐能开始，这意味着实际运行版本的部分脚本/音频链路可工作，应避免笼统判断“全部脚本根本没加载”。还需区分开始的是完整歌曲还是选曲预览，以及是否每次都能开始。

## 3. 每类问题的证据、判别方法和拟议修复

### P1：选曲滑动栏

源码 `scripts/src/song_list.ts` 将 12 个 `song_item_*` 的显示位置转换为进度，依次向 Pulse 发送目标名及进度。地图记录中 `song_item_0/3/6` 的局部 origin 相同，为 `[767.4845,355.125,398.375]`；它们依赖模型表现来展开，不能仅按原点重合判定摆放错误。`song_selection_panel.vmdl` 引用 `.vanmgrph`，其中存在 `Progress` 参数。

先区分两种表现：曲名/选中项变了但面板不动，优先查 Pulse 和动画参数；曲名与选中项也不变，优先查交互绑定、谱面列表是否为空、调度是否仍执行。

拟议方案：先在编辑器预览一个选曲模型的 `Progress`；再对一项验证脚本到 Pulse 的目标及参数传递。若发现旧动画/Pulse 不兼容，按当前工具实际报错修复对应资源。只有确认旧链路难以维护，才考虑改为脚本直接控制位置，且必须保留模型运动路径与文字布局，不直接批量替换整套动画。

上轮发现的 `song_item_3/6 → s2ts-script.OnSongItemHit` 是缺失目标的旧连接，但当前 TS 还动态绑定全部选曲项的 `Use`、`OnTakeDamage`。这两条旧连接不能解释全部滑动失效；清理它们也不能作为整个问题已解决的证据。

### P2：电视封面

地图实体 `hachimi_monitor` 引用 `models/song_monitor_01.vmdl`，源码 `hachimi.ts:942` 附近使用 `SetMaterialGroup`，参数来自当前曲目的 `monitorMaterialGroup`。

本次读取 cfg 中的 `SetCover` 值，与电视模型的材质组声明核对：没有发现找不到的组名。模型 `to` 材质引用共 56 个不同路径，其中 55 个封面材质在工程中存在；另一个 `models/generic/retro_monitor_01/retro_monitor_01_clean.vmat` 不在仓库，可能依赖游戏挂载资源，尚未确认缺失。这里只检查源码存在性，没有核对纹理内容或编译产物。

拟议方案按表现分支：

- 电视模型本身不显示、呈 ERROR 或材质错误：先查实际加载的模型、材质/纹理和编译日志。
- 电视正常但封面固定不变：先手动切换模型材质组，再确认运行时 `updateMusic` 是否调用、组名和目标是否正确。
- 同时没有曲名或 BV 信息：先查 `charts` 和当前索引，再处理材质，避免把初始化失败当成资源缺失。

`updateMusic()` 直接读取 `this.music.monitorMaterialGroup`，当前代码没有在这里处理未就绪曲目；源码中 cfg 加载和回合初始化之间也没有明确的完成屏障。这是可检查的初始化顺序风险，尚未证明实际发生。若确认，增加谱面就绪状态及明确错误输出，而不是只用可选链吞掉异常。

### P3：六条轨道的音符初始化与移动

`note.ts` 为每个音符创建本体、头部、阻挡物三个动态实体，随后设置父子关系和 `target` attachment。对象池按轨道设置目标位置；移动/翻起通过 Pulse 写入模型动画参数 `Position`、`IsUp`。对应模型源码及参数声明存在。

应分成三个故障层：

| 观察 | 优先检查 | 确认后拟议修复 |
| --- | --- | --- |
| 三个对象未生成，或只生成一部分 | `ent_create` 命令结果、模型加载、对象查找；`createEntity` 当前无限等待 `nextTick` | 给创建过程加有限等待、失败阶段和目标名；核对当前可用创建方式，清理部分创建对象 |
| 对象生成但头部/阻挡物错位 | 父级设置、`target` 挂点、模型实际版本 | 修正模型挂点或绑定顺序，以一个完整音符确认 |
| 对象能显示但不沿轨道移动 | 调度、帧进度、Pulse 参数、动画图加载 | 修复具体中断层；先验证一个音符，再观察同一实现覆盖六轨 |

`utils/entity.ts` 使用 `ent_create` 后循环等待实体，确实没有超时；`HachimiGame` 在异步声音创建完成前已设置 `postInited/canStart`，也缺少明确失败分支。因此“已播放音乐”不能证明所有音符和效果都已准备好。当前没有运行时创建计数或 Pulse 日志，不能将该风险写成已确认根因。

### P4：台面小按钮与其他按钮

“出生点前方台子上的小按钮”尚未通过 Hammer 选择定位。原图中以下四个按钮位于相近位置，是优先对应对象，坐标为局部 origin：

| targetname | 位置 | 保存的输出 → 脚本输入 | wait / speed |
| --- | --- | --- | --- |
| `green_num_minus` | `[910,390.5,353]` | `OnIn → HachimiGreenNumSub` | `0.001 / 999999` |
| `green_num_plus` | `[923,390.5,353]` | `OnIn → HachimiGreenNumPlus` | `0.001 / 5` |
| `judge_offset_minus` | `[968,390.5,353]` | `OnIn → HachimiJudgeOffsetSub` | `0.001 / 999999` |
| `judge_offset_plus` | `[981,390.5,353]` | `OnIn → HachimiJudgeOffsetPlus` | `0.001 / 5` |

四者均为 `func_button`，spawnflags=`1537`，damagefilter=`dmg_filter_fire`。这些原始值本身不证明配置错误；本轮没有按记忆解释当前版本的 flag 位。与之相比，开始按钮和多个选项按钮主要使用 `OnPressed`。

拟议方案：先在 Hammer 点选具体按钮，确认 targetname；观察一次使用键/射击能否产生输出，再看 `RunScriptInput` 是否进入回调，最后检查 `HachimiGame.instance/postInited` 等状态。若 `OnIn` 与预期行为不符，再按当前实体定义决定事件替换；不能预先把所有 `OnIn` 改为 `OnPressed`。若输出已产生而数值不变，应修脚本状态或显示更新，不改实体几何。

## 4. 共享初始化、调度与重载风险

`main.ts` 在 `OnRoundStart` 才执行 `initButtonActions()` 和 `HachimiGame.init()`；在此之前，主入口还要找到 `pulseent`、读取存档并建立调度。建议后续用一次简短日志标出这些阶段是否完成，而非给每个按钮单独尝试大量补丁。

`utils/scheduler.ts` 对注册的回调直接逐个调用，没有隔离同步异常，也不收集返回的 Promise 错误；`SetThink` 的后续调度在 `tickCallback()` 之后设置。同步异常可能中断本次后续调度；异步异常则需单独捕获，不能把两者混为一谈。待运行日志确认后，补充明确错误处理和重载清理。另有选曲 `onTick` 在构造时注册、又在 `HachimiGame.onTick` 调用的重复路径，应在重构调度时一起核对，但不把它直接当作当前全部故障的原因。

前两份文档提到的 `findIndex > 0` 与空 classname 实体保留为独立问题记录；目前不应抢在用户报告的四类核心故障之前修复它们。

## 5. MCP 项目需要补齐什么

2026-10-31 状态补注：下文保留 10 月 29 日规划口径。P3-C 轻量快照和 P3-D 首版 I/O、输入注册、有限 Pulse/材质组及资源声明查询现已交付；动态数据流、完整动画链和运行验证仍未实现。当前能力见 [P3-D 实现记录](../P3/P3-D实现与能力示例.md)，新增逻辑问题见 [补充审阅](补充问题审阅-2026-10-31.md)。

现有 P1 能查询实体，P2 只能改直接 CT 出生点位置；P3-B 已补齐入口依赖闭包的 TS/JS 静态检查。字符串式 I/O、Pulse 和模型资源链仍缺关联与运行验证。

通用接口与验收不再在本地图文档重复定义。下表将本图需求映射到融合后的模块；P3-B 已实现，其余能力待补齐。

| 本图需求 | 归属模块 | 对本图的交付要求 |
| --- | --- | --- |
| 确认编辑与运行内容对应 | 工程身份配置 | 区分仓库、debug addon、构建输出和实际游玩版本；未知映射不推定相同 |
| 原 TS 多模块源码诊断 | P3-B 工程级检查，已实现 | 首次检查覆盖 15 文件；因 musics.ts:1:28 缺 sha1-uint8array 声明返回 incomplete；[实测记录](../P3/P3-B实现与验证记录.md) |
| 按钮、脚本、Pulse 和模型的关系 | 只读 I/O/资源查询；P3-D 关联规则 | 正式化一次性导出能力；保留静态/动态来源、重名候选、基础资源挂载未知 |
| 初始化、调度与动态创建观察 | P4-A 定向日志 | 取得一次实际运行的阶段证据，保留最早观察到的错误及上下文，不预判根因 |
| 针对已确认断点的小修改 | P2-C 文本候选；P4-B 受控构建 | 源码差异、候选和产物分开；隔离构建，只做受影响行为验证 |
| Valve 声明更新后的维护 | P3-C 快照与差异 | 有真实旧基线才比较；定位受影响使用处，不能据此推定 Pulse 或模型运行正常 |
| 已确认需要调整的按钮事件/目标 | 后续受限 I/O 写入 | 增加白名单前先由 Hammer 手工修改并核对，不批量替换所有按钮 |

静态类型检查只能验证 `EntFireAtName` 的参数结构，无法单凭 TypeScript 判断字符串 `SetPosition`、`SetMaterialGroup`、`OnIn` 是否在实际目标资源上有效。因此只增加 `script_api_diff` 不足以解决这些故障，还需要实体和资源关联、当前工具定义及运行证据。

先将本地图作为小样例驱动这些能力，不直接建设通用 Pulse 编辑器、完整场景重建或自动玩法测试平台。三维素材本身的预览和编辑继续用 Workshop Tools。

## 6. 建议执行顺序与最小观察

1. 用户完成独立 addon 导入，确认当前编辑/运行的地图身份；现有 Steam 工作目录不直接覆盖。
2. 在 Asset Browser 观察一个选曲模型动画参数和一个电视材质组是否正常，再查看一个音符模型的挂点/动画图。只记录失败对象的首条报错。
3. 获得一次实际游戏错误日志，确认脚本初始化、谱面就绪、回合回调；如果音乐已经正常播放，把注意力转向创建与动画链。
4. 按证据先修一个共享断点，再分别验证一个选曲项、一个封面、一个音符和一个确认名称的小按钮。成功路径不重复跑全套测试。
5. 对六轨问题先验证一个完整音符，再在一次正常开曲中观察六轨；只有某一轨独有问题时追加定点检查。

本轮不要求额外哈希巡检、反复地图往返或完整编译。后续保留工具内置版本保护，但不把保护机制变成重复测试。等待用户确认实施方向后才生成代码/地图修改候选。

## 7. 证据入口

- [原地图解析与问题讨论](MG_HACHIMI原地图解析与问题讨论.md)：144 个实体、27 条连接与完整按钮连接表。
- [原实践计划](MG_HACHIMI调试与小修改实践计划.md)：历史尝试方案；当前故障优先级以本文为准。
- [P3-A 实现记录](../P3/P3-A实现与验证记录.md)：现有脚本检查器边界。
- 相关源码：原仓库 `scripts/src/song_list.ts`、`note.ts`、`hachimi.ts`、`main.ts`、`button_actions.ts`、`utils/entity.ts`、`utils/scheduler.ts`。
- 相关资源：`scripts/vscripts/maodie_animgraph_control.vpulse`、`models/song_monitor_01.vmdl`、`models/song_selection_panel.vmdl/.vanmgrph`、`models/maodie_target.vmdl/.vanmgrph`。

证据等级：Git/文件内容为本次读取确认；四类游戏故障为用户报告；修复方案为待实施建议。没有依据断言 Valve 某次具体更新删除了相关节点或改变按钮行为。
