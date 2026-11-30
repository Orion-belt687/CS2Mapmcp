# Manbo 音效移植与真实部署验收

2026-11-30。用户要求从 MG_HACHIMI 移植 manbo 短音效到 mcp_lab，用于额外产物部署的真实验收。当前状态：真实编译、四项安装和字节级恢复通过；v2 配合原音乐类型时用户确认两种声音均可播放，但音乐类型刷缺失 convar 警告。改为 csgo_mega 后 manbo 无声；v3 三路对照仅内置按钮事件有声，自定义按钮事件也无声。声音库运行时加载仍待定位，尚未完成无警告且有声的最终验收。

## 来源与固定试听图

- 来源 WAV：`C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/sounds/manbo.wav`，120,604 bytes，SHA-256 `9B49E4314338EF60423A0A0E9F2486B96D3A98848F113C64F80ADB56FBED9D39`；来源未修改。
- 来源事件：仓库 `soundevents/soundevents_addon.vsndevts:440` 的 `effect.manbo`，使用 `type=csgo_music`、`use_hrtf=0`。
- 目标 WAV：mcp_lab content 的 `sounds/mcp_lab_manbo/manbo.wav`，字节与来源相同。目标事件改名为 `mcp_lab.manbo.acceptance`，在原 mcp_lab 事件库末尾追加，音量设 0.7，其余旧定义保留。旧库备份在 `.local/p2/text/386f1113-7d38-442a-88a4-93ec08ce6877/commit-backup.vsndevts`。
- 正式试听源图：`C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo_addons/mcp_lab/maps/mcp_created/mcp_manbo_audio/mcp_manbo_audio.vmap`。固定游戏名 `mcp_created/mcp_manbo_audio/mcp_manbo_audio`，原 `mcp_outdoor_day` 保留。
- 新图采用 `outdoor_manbo` 本机预设，挂载 `maps/scripts/mcp_manbo_audio.vjs`；`manbo_emitter` 为 `point_soundevent`，startOnSpawn=false，stopOnNew=true。v1 脚本在跳跃时输出版本标记并用 EntFireAtName 请求 StartSound。
- 本机配置备份在 `.local/manbo-acceptance/projects-before.json`，完整阶段证据在 `.local/manbo-acceptance/record.json`；资源、配置与产物不提交 Git。

## 真实构建与事务证据

| 产物 | 构建 ID | 字节 |
| --- | --- | --- |
| `maps/mcp_created/mcp_manbo_audio/mcp_manbo_audio.vpk` | `acda367d-f800-46bd-9aa1-a790e9eece77` | 4,716,761 |
| `maps/scripts/mcp_manbo_audio.vjs_c` | `1c37ee05-136f-4256-a3be-394a265a3135` | 1,210 |
| `soundevents/soundevents_addon.vsndevts_c` | `4bad0617-d561-44f7-a08a-b1e5a67db00c` | 3,875 |
| `sounds/mcp_lab_manbo/manbo.vsnd_c` | `4c0a0880-93bc-4edd-8789-6c399337319c` | 121,859 |

四项均为实际 Valve 编译。脚本用本机 point_script 声明检查通过。首次部署 `41693915-4c3d-4a2d-afee-967b68e69d21` 安装后执行恢复，确认旧文件原哈希还原、新增文件消失。随后新建清单 `80aa45e9-91e6-4c44-bde1-5b4e03ca021e` 再安装供用户试玩。未覆盖已有作品 VMAP；只替换共享的编译声音库，替换前已备份。

用户随后在 Hammer 构建过试听图，game VPK 哈希变为 `DB9AF012D0B99B3FBEAF4A39A73E0B65915FAEA2A30F1CFE4DCF2682B48B606A`；当时脚本、事件库与声音文件仍匹配部署哈希。这个后续地图构建不能记为 MCP 原部署 VPK 的运行证明。

## 有日志的无声复现

按用户要求，用 MCP `debug_launch` 启动 `manbo_playtest`，参数 `-tools -addon mcp_lab -condebug`，会话 `e9b159ec-1591-4cc0-81eb-079b05c7c3de`。用户通过 Hammer Run 进图、跳跃多次、仍无声，随后 quit。进程检查为空后用 `debug_archive` 归档，未终止用户进程。

归档：`.local/p4/logs/e9b159ec-1591-4cc0-81eb-079b05c7c3de/archive/console.log`，95,123 bytes，SHA-256 `20FCE14334E9BB89B258834E80EA19049A48FDE627C0B60B509B170919AB83E3`。`log_analyze` 识别 925 行，第 72 行解码被显式省略；以下定位均在可解码范围。

- 587–589 行：Workshop 请求 mcp_lab 中的试听图；665、709 行分别确认服务端和客户端地图名。
- 746 行：`[manbo:acceptance-v1] ready; jump to play`。
- 791–827 行范围：共 31 条 `[manbo:acceptance-v1] jump -> StartSound mcp_lab.manbo.acceptance`。
- 日志中没有明确的 manbo 事件未知或音频文件加载失败信息。脚本在发送请求前打印日志，未查询运行时实体，故这些行只能证明回调触发，不能证明输入送达或声音已发出。
- 无关的雷达图标、光照探针缓存和 UI 资源提示不作为无声根因。不能从日志未报错推断音频链路正常。

离线用本机 `resourceinfo.exe` 读取已部署声音库 DATA，确认含该事件，引用 `sounds/mcp_lab_manbo/manbo.vsnd`，编译器记录时长约 0.683 秒；这证明文件内容存在，不能证明游戏已注册该事件。

## 下一轮诊断

诊断 v2 仅调整试听脚本：跳跃时先 FindEntityByName 并记录缺失或实际类名，再直接 FireInput；奇数跳请求 manbo，偶数跳请求原版 `Buttons.snd8`。输入带跳跃玩家作为 activator，用于区分实体缺失、通用输入链路和自定义声音事件问题，不宣称根因已确定。脚本候选、备份写回和静态检查通过；脚本构建 `8567f866-dff4-4e20-ac37-89baccaf1cde` 与地图构建 `fe28c8c0-b31f-4fe4-b0c7-95eb8a336122` 均成功。部署 `d9a86c3b-efe5-4ca6-bace-3a59a5ab6cd5` 备份替换地图和脚本、复用原声音库及音频，readyToLoad=true；下一轮人工反馈待补。

## v2 播放确认与音乐类型警告

用户随后确认 manbo 与原版按钮声均正确播放，并贴出 `jump=40 emitter=point_soundevent requested=Buttons.snd8`。v2 的直接实体输入链路已实测可用；由于同时改变了实体查找、输入调用方式和 activator，不能将 v1 无声归因于其中某一个差异。

manbo 播放期间反复出现 CSosOperatorConvar 无法读取 `snd_musicvolume_deathmatch` / `snd_musicvolume_rush`，按钮声未报告同类错误。原移植事件沿用 `csgo_music`。本机官方 `soundevents/game_sounds_world.vsndevts_c` 中 `Buttons.snd8` 的类型为 `csgo_mega`，使用 `vsnd_files_track_01`，而非音乐类型的 `vsnd_files`。

用户保存并关闭后，仅修改独立测试事件：改为 `base="Buttons.snd8"`，将 track_01 指向原 manbo 录音，音量 0.7、音调 1，关闭距离音量曲线；保留原版基类的短音效路由。WAV 与 MG_HACHIMI 来源未改。候选 `642adf74-a16f-4ba9-9268-b54c063bc771` 已备份写回，声音库构建 `b6071eea-b811-4767-9011-0c642074f353` 成功，产物 3,860 bytes、SHA-256 `376E95DEF79895AE3EC68821ECF35AB5C0B5A8D661D016030D231F9CD64D10FC`。整套部署会对 Hammer/AssetSystem 重编译过的文件先备份再对齐；该音乐类型警告是否消失仍须下一轮运行确认，不能仅以编译成功判定。

## 继承版本回归与资料核对

用户再次反馈：警告已消失，跳跃日志 1–20 均正常，但 manbo 无声。因而继承版本不能记为修复成功。按用户要求上网核查，未检索到两个缺失 convar 的确切同款故障报告，不能认定为已知 CS2 bug。

[Source 2 Viewer 维护者的声音资源文档](https://s2v.app/ValveResourceFormat/guides/exporting-sounds) 展示 CS2 实际声音事件使用显式 `type="csgo_mega"`、`vsnd_files_track_01` 和混音组。它不是 Valve 官方文档；示例支持独立事件写法，不证明本例无声的根因。Steam 社区的自定义声音教程作者也采用显式 csgo_mega 定义，但较旧教程中的“可见性”建议不足以直接解释本例运行时无声。

据此去掉额外的按钮事件继承变量：保留 track_01 的 manbo 路径、volume=0.7、pitch=1、关闭距离曲线，显式设 type=csgo_mega、mixgroup=World。候选 `2f73af95-cedd-423d-af19-ac1740b8695c` 已备份写回，构建 `de511d32-f99b-438c-9e5c-f0ed6ed72ea2` 成功，部署 `7f5979b9-01e5-4116-82d5-a3fdac990a1e` 完成。复读已部署 DATA 确认无 base 字段、无 csgo_music，录音时长约 0.683 秒；试听脚本保持 v2。资料核对和编译不代替运行结果，该版本是否有声且无警告仍待用户验证。

## v3 三路对照

用户反馈独立最小 csgo_mega 定义依然无 manbo 声音、无警告，要求继续修改并通过 MCP 启动带日志的环境。故以上版本同样不能记为成功修复。

v3 不再猜测音效栈的默认值，而是完整复制本机官方 `Buttons.snd8` 的已知参数，仅将 manbo 事件的 track_01 换成移植录音；额外定义 `mcp_lab.manbo.stock_probe`，保留同一组参数和原版按钮录音。JS 每三次跳跃循环触发 manbo、自定义按钮事件、原版 Buttons.snd8；继续用同一声音实体的直接 FireInput，并传玩家 activator。这区分自定义库注册/缓存与特定录音配置问题，仍不预判引擎 bug。

v3 脚本通过本机 API 检查；声音库构建 `37722e98-d0d4-4136-bbaf-e6504ceeb3e3`、脚本构建 `896e8f2c-f44c-46bc-8fb7-c0fc01764785`、地图构建 `b2c8a92e-c981-4f3a-9896-6299893b3dbd`。编译、部署和下一次会话状态以 `.local/manbo-acceptance/record.json` 的 diagnosticV3 为准。按用户要求，确认带日志的启动请求成功后结束回复，等待用户复现；不重复拉起或终止慢启动进程。

用户实测反馈：三路循环只有第 3 项内置 `Buttons.snd8` 有声音，manbo 与自定义按钮事件均无声。会话 `fe6e24d6-e6cb-45bc-9f27-7f8ae263c6ef` 结束后归档日志至 `.local/p4/logs/fe6e24d6-e6cb-45bc-9f27-7f8ae263c6ef/archive/console.log`，93,683 bytes，SHA-256 `53A122DAFCC44D1973AA41DC3CEEAF061DBFD82CEBF9603EA578532D7B1B5F87`。736 行为 v3 初始化标记，787–817 行包含 31 次三路请求及实际实体类名。它们证明回调与实体查找正常，不能证明自定义事件已注册。下一步优先检查自定义库加载及资源预加载，而非继续猜测录音参数；这仍是排查方向，不能认定为根因。

同轮用户截图出现第一视角头部/头发穿模；用户称首次出现且未使用模组，之后再次进图未复现。当前脚本不调用摄像机或玩家模型 API，暂不修改这些设置，也不能据此确定穿模原因。

隔离编译实验将当前地图、v3 脚本、声音库与 WAV 一并提供给编译器，产物留在 `.local/manbo-map-input-KFFtdf/output/`，未写回源图或安装目录。编译日志报告 17 项成功、0 项失败；新 VPK 仍为 4,716,761 bytes，目录中仍无声音库或声音条目。仅把额外声音源文件放入地图编译输入，没有得到自动打包声音资源的结果；此实验未运行，不能判断单独部署的库在游戏中是否加载，也未证实“地图输入缺少声音库”是无声根因。本机 Valve `point_script.d.ts:230` 起明确说明 `Instance.Precache` 支持 `.vsnd`，但未列 `.vsndevts`，后者不能当作已支持的接口使用。
