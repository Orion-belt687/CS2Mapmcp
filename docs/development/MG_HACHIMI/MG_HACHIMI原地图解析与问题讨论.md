# MG_HACHIMI 原地图解析与问题讨论

日期：2026-10-29。原图已成功解析：`binary 9 / vmap 40`，823,911 字节，1,118 个 DMX 元素，其中 144 个地图实体、32 个 `CMapMesh`、3 个分组、27 条保存的 I/O 连接，未出现 stub 元素。解析成功只证明现有读写库能读取数据，不代表游戏运行正常。

源图：`C:\AProgramminglang\Sourse\MG_HACHIMI\mg_hachimi\maps\mg_hachimi.vmap`。

本轮复用现有 `MapDocument.Read`、KeyValues2 和 `SemanticSnapshot.CanonicalValue`，通过 `.local/` 临时只读导出器取得完整属性与引用。现有 MCP 查询接口不能一次返回全部连接，因此没有逐实体反复调用查询工具。原图只读取解析一次，保留读取函数自带的一次快照哈希，后续统计都基于导出 JSON；未修改原图、未保存候选、未运行脚本检查、地图编译或游戏测试。为了准备导出器做了一次本地辅助工程构建，无新增包下载。

## 1. 地图组成

| 系统 | 解析到的对象 | 讨论意义 |
| --- | --- | --- |
| 脚本主入口 | `point_script`：`scriptent`，挂载 `maps/scripts/main.vjs` | 已有打包脚本文件存在；是否编译并被实际游戏版本加载仍需运行日志 |
| Pulse 逻辑 | `point_pulse`：`pulseent`，引用 `scripts/vscripts/maodie_animgraph_control.vpulse` | 引用的源文件存在；源码把它用于谱面指令、选曲表现和音符控制 |
| 界面显示 | 65 个 `point_worldtext` | 包括分数、判定、选项和曲目文字；多个显示同时失效可能共享初始化问题 |
| 交互 | 12 个 `func_button`；12 个命名为 `song_item_0` 至 `song_item_11` 的 `prop_dynamic` | 普通按钮走保存的 I/O，选曲还依赖运行时脚本绑定 |
| 出生点 | CT 2 个、T 2 个、`info_player_start` 1 个 | 只能确认数量和位置，未检查多人出生有效性或碰撞 |
| 场景与效果 | 9 个 `prop_static`、16 个 `prop_dynamic`、8 个物理实体、2 个粒子实体 | 动态模型总数包含上述 12 个选曲项；不能把这些数字相加当作独立对象 |
| 局部机关 | `shelf_maodie_trigger`、`trigger_hurt`、`shelf_maodie_sound` | 进出触发区域切换模型，受伤事件播放声音 |
| 环境配置 | `auto_server_config` → `server_cmd` | 地图初始化会请求执行六条服务器命令 |

99 个实体有非空 `targetname`，共有 92 个不同名称。唯一重复名称组为 8 个 `maodie_ball`，均为 `prop_physics_multiplayer`；重名本身不证明错误。144 个实体的 `force_hidden` 和 `editorOnly` 均为 false。

## 2. 主要执行关系

以下关系结合本次地图数据与现有源码阅读；不代表已观察到实际执行。

```text
scriptent → maps/scripts/main.vjs → Instance.OnActivate(main)
  → 查找 pulseent，连接其 Instruction 输出
  → 读取存档、安排每帧调度、请求 exec _m_0
  → cfg 指令经 pulseent 传递谱面数据
  → OnRoundStart：绑定按钮和选曲事件、初始化 HachimiGame、恢复设置

普通按钮 → scriptent.RunScriptInput → 开始/停止/选项/速度/判定偏移
song_item_0…11 → 脚本 ConnectOutput → 选曲
Pulse + 脚本 → 选曲进度、音符及其他表现
```

`cfg/` 下有 71 个 `_m_*.cfg` 文件；读取到 `_m_0.cfg` 开头使用 `ent_fire pulseent ScrIns` 发送 `Begin`、`SetName` 等指令。文件数量不等于已成功加载的曲目数。本轮没有验证整个 cfg 链或解析 Pulse 图内部逻辑。

启动配置保存的六条命令为 `sv_cheats 1`、`sv_infinite_ammo 1`、`mp_freezetime 1`、`mp_roundtime 60`、`mp_team_intro_time 0`、`bot_kick`，均从 `OnMapSpawn` 发往 `server_cmd.Command`，延迟为 0。这只是地图记录的请求，不能据此认定当前服务器允许且已经执行。

## 3. 已确认的结构异常及待验证线索

| 编号 | 证据 | 当前判断与影响范围 |
| --- | --- | --- |
| A | `song_item_3` 和 `song_item_6` 各有一条 `OnTakeDamage → s2ts-script.OnSongItemHit`，参数分别为 `3`、`6`；144 个实体中没有该目标名称 | 两条静态连接目标缺失。所读 TS 源码也未检出该名称，但运行时实体仍需另行确认；不能直接认定整个选曲功能失效 |
| B | 一个 `CMapEntity` 的 `classname` 为空，既未标记隐藏也非 editorOnly，且无 children | 属于需要在 Hammer 核对的异常对象；不能仅凭空类型推断编译崩溃或擅自删除 |
| C | `main()` 找不到 `pulseent` 就直接 return；其后的存档加载、调度和回合事件注册都不会执行 | 当前地图中该实体存在，不能认定这条分支已经发生；若游戏加载失败导致实体不存在，可解释多个功能同时失效 |
| D | `utils/entity.ts` 用服务器命令 `ent_create` 创建对象，随后循环 `await nextTick()` 等待按名称找到它，没有超时退出 | 如果命令未生效或对象未出现，该调用可能一直等待；适合排查“开始后卡住、音符或声音不出现”，尚未运行复现 |
| E | `main.ts` 更新曲目时使用 `findIndex(...)` 后判断 `index > 0` | 匹配第一项时会走追加分支，属于明确的逻辑边界问题；是否对应当前用户症状待讨论 |

**A 的重要上下文：**`button_actions.ts` 的 `initButtonActions()` 对 12 个选曲项动态绑定 `Use` 和 `OnTakeDamage`，并在 `OnRoundStart` 回调中调用。即使残留旧连接没有命中，动态绑定仍可能完成选曲。若所有选曲项都失效，优先查看脚本初始化与回合事件；若只有 3、6 异常，再聚焦这两项。事件名称 `Use` 是否适用于当前对象也需要实际症状和接口/运行证据，当前没有判定其错误。

27 条保存的连接按目标名称精确查找，25 条在当前实体名称表中有匹配，2 条为上述 `s2ts-script`。这项统计没有验证目标输入是否有效，也不包括运行时新增的连接。

异常实体定位：`c7532fa6-a113-4d1f-baae-217ef39ae992`，局部 origin 约为 `[1096.655, 228.593, 356]`，没有 targetname。

脚本实体定位：`5a5493e7-6c61-44ea-ae0d-5d0affd0e8b0`，targetname=`scriptent`，局部 origin=`[784, 240, 359]`。

## 4. 按现象讨论，而不是立即批量修改

| 实际现象 | 优先讨论的环节 | 最有用的信息 |
| --- | --- | --- |
| 加载失败、进图退出 | 地图编译/资源加载、空 classname 对象 | 第一条编译或加载错误，发生在 Hammer 还是游戏 |
| 多数按钮、文字、曲目都没反应 | main.vjs 是否加载、pulseent、初始化和回合回调 | 第一条脚本异常；第一次进图与重开回合是否不同 |
| 只有选曲异常 | 动态事件绑定、选曲项状态、两条旧连接 | 哪几个编号异常；使用键和射击是否表现不同 |
| 曲目列表为空或缺曲 | cfg → Pulse → Instruction → charts | 所有曲目为空还是部分缺失；是否有 cfg/指令相关错误 |
| 开始后不生成音符或没有声音 | 动态创建等待、Pulse 输入、资源 | 是否已经出现计时/分数，音符与声音哪个先出问题 |
| 分数、节奏或判定偏移 | 调度、谱面时间、存档设置 | 固定偏移还是逐渐漂移，是否只影响某一首 |
| 回合重开或脚本热重载后才坏 | 回调注册、调度清理、reload 状态 | 首次加载正常与否，触发故障的最短操作顺序 |

接下来请先描述最影响使用的一至三个问题：**做了什么 → 预期结果 → 实际结果 → 首次进图/重开回合/热重载是否不同**。有控制台错误时提供最早出现的几行即可，再依据症状选择一个最小验证，不先跑全部测试。

## 5. 数据与范围

原始图导出：[map-graph.json](../../../.local/hachimi/initial-parse/map-graph.json)；实体及属性：[entities.json](../../../.local/hachimi/initial-parse/entities.json)。均留在 Git 忽略的 `.local/`，未复制原图资源。该目录也保留本次临时导出器源码。

本报告没有判定每个资源是否完整、脚本是否兼容当前 API、Pulse 是否能运行、各按钮能否触发，也没有验证几何、光照或碰撞。下表的坐标均为存储的局部 origin，不能当作已换算的世界坐标。后续修改计划见 [实践计划](MG_HACHIMI调试与小修改实践计划.md)。

## 附录 A：完整实体类别统计

| 类别 | 数量 |
| --- | ---: |
| point_worldtext | 65 |
| prop_dynamic | 16 |
| func_button | 12 |
| prop_static | 9 |
| prop_physics_multiplayer | 8 |
| func_brush | 4 |
| env_combined_light_probe_volume | 3 |
| info_player_terrorist | 2 |
| info_player_counterterrorist | 2 |
| info_particle_system | 2 |
| light_barn | 2 |
| env_sky | 1 |
| env_cubemap_fog | 1 |
| post_processing_volume | 1 |
| trigger_multiple | 1 |
| light_environment | 1 |
| func_buyzone | 1 |
| trigger_hurt | 1 |
| info_player_start | 1 |
| point_servercommand | 1 |
| logic_auto | 1 |
| （空 classname） | 1 |
| path_track | 1 |
| point_soundevent | 1 |
| team_select | 1 |
| filter_damage_type | 1 |
| point_pulse | 1 |
| env_hudhint | 1 |
| point_script | 1 |
| game_money | 1 |

## 附录 B：出生点

| 类别 | 局部 origin | 实体 ID |
| --- | --- | --- |
| info_player_terrorist | 1022, 209, 347 | 010b0255-6113-4737-b746-db2cac39c8ce |
| info_player_start | 1088, -320, 320 | 0e6c7881-f86a-4904-8074-61c310b0b0e3 |
| info_player_counterterrorist | 1168, 209, 347 | 15da95e0-f451-4fd4-96b6-9ea765a16222 |
| info_player_counterterrorist | 1168, 0, 347 | c70cca31-f470-4020-b056-ea66c6130ae5 |
| info_player_terrorist | 1022, 0, 347 | eb5f0f04-3669-475a-b8a0-0ea816897a50 |

## 附录 C：27 条保存的 I/O 连接

未命名的来源使用类别和 ID 前八位定位。所有 timesToFire 均为 -1；延迟按原 float32 数值显示。

| 来源 | 输出 | 目标 | 输入 | 参数 | 延迟（秒） |
| --- | --- | --- | --- | --- | ---: |
| shelf_maodie_trigger | OnStartTouch | shelf_maodie_ha | Enable | — | 0 |
| shelf_maodie_trigger | OnStartTouch | shelf_maodie_nml | Disable | — | 0.1 |
| shelf_maodie_trigger | OnEndTouch | shelf_maodie_nml | Enable | — | 0 |
| shelf_maodie_trigger | OnEndTouch | shelf_maodie_ha | Disable | — | 0.1 |
| trigger_hurt (2c4ce4f3) | OnHurtPlayer | shelf_maodie_sound | StartSound | — | 0 |
| auto_server_config | OnMapSpawn | server_cmd | Command | sv_cheats 1 | 0 |
| auto_server_config | OnMapSpawn | server_cmd | Command | sv_infinite_ammo 1 | 0 |
| auto_server_config | OnMapSpawn | server_cmd | Command | mp_freezetime 1 | 0 |
| auto_server_config | OnMapSpawn | server_cmd | Command | mp_roundtime 60 | 0 |
| auto_server_config | OnMapSpawn | server_cmd | Command | mp_team_intro_time 0 | 0 |
| auto_server_config | OnMapSpawn | server_cmd | Command | bot_kick | 0 |
| prop_dynamic (89f281f8) | OnUse | maodie_start_button | Press | — | 0 |
| prop_dynamic (6bb5e1f2) | OnUse | maodie_start_button | Press | — | 0 |
| maodie_start_button | OnPressed | scriptent | RunScriptInput | HachimiStart | 0 |
| green_num_minus | OnIn | scriptent | RunScriptInput | HachimiGreenNumSub | 0 |
| green_num_plus | OnIn | scriptent | RunScriptInput | HachimiGreenNumPlus | 0 |
| stop_button | OnPressed | scriptent | RunScriptInput | StopMusic | 0 |
| func_button (92cffe8d) | OnPressed | maodie_start_button | Press | — | 0 |
| mod_option_button | OnPressed | scriptent | RunScriptInput | ToggleOption | 0 |
| mod_judge_option_button | OnPressed | scriptent | RunScriptInput | ToggleJudgeOption | 0 |
| weapon_spread_button | OnPressed | scriptent | RunScriptInput | ToggleWeaponSpread | 0 |
| mod_autoplay_button | OnPressed | scriptent | RunScriptInput | ToggleAutoPlay | 0 |
| hitmarker_button | OnPressed | scriptent | RunScriptInput | ToggleHitmarker | 0 |
| judge_offset_plus | OnIn | scriptent | RunScriptInput | HachimiJudgeOffsetPlus | 0 |
| judge_offset_minus | OnIn | scriptent | RunScriptInput | HachimiJudgeOffsetSub | 0 |
| song_item_3 | OnTakeDamage | s2ts-script | OnSongItemHit | 3 | 0 |
| song_item_6 | OnTakeDamage | s2ts-script | OnSongItemHit | 6 | 0 |

