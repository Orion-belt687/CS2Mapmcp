# Manbo 音效移植与真实部署验收

2026-11-30。用户要求从 MG_HACHIMI 移植 manbo 短音效到 mcp_lab，用于额外产物部署的真实验收。当前状态：部署功能已提交，真实编译、四项安装和字节级恢复通过；手动 Full Recompile 与 Reload 后四路有声，冷启动仍缺事件。v5 预加载被 API 明确拒绝，实验已清除，试听脚本恢复四路 v4；MCP 已补充声音库手动刷新与试听步骤，自动加载暂无可用实现。此前音乐类型的缺失 convar 警告已有记录，最新人工反馈未确认警告状态。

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

## 功能提交与 v4 数值类型对照

用户确认将额外产物部署功能与声音问题分开验收，功能提交为 `9e64ec9 feat:支持额外编译产物部署与恢复`。真实编译、四项安装和字节级恢复，以及 v2 曾播放成功，已作为部署功能证据；当前声音配置仍待排查。提交保留用户其他文档改动。

再次检查 v3 游戏目录，地图、脚本、声音库与录音四项哈希全部匹配成功部署记录，证据 `.local/manbo-acceptance/loading-inspect.json`。反编译的声音库 DATA 含两个自定义事件；归档日志明确挂载 mcp_lab，但这些证据仍不能证明运行时注册成功。

发现 v3 的“完整复制”存在偏差：`.local/manbo-diagnostic-v3.mjs` 用 `JSON.stringify` 输出参数，使官方 `pitch=1.0`、`instance_limit=1.0` 与曲线中的浮点整值变成 KV3 整数。已部署 DATA 也体现这个区别。因此 v3 不能视为与官方事件具有完全相同的 KV3 类型；是否导致无声尚未验证。

v4 保留原整数参数事件，另从官方 DATA 原文复制两个新事件，保留数值字面量与类型，只为第二个新事件替换录音路径。脚本每四次跳跃依次触发：

1. `mcp_lab.manbo.stock_probe`：v3 整数版自定义按钮。
2. `mcp_lab.manbo.float_probe`：保留官方浮点类型的自定义按钮。
3. `mcp_lab.manbo.float_manbo`：保留官方浮点类型的 manbo。
4. `Buttons.snd8`：内置按钮对照。

未加入预加载或修改其他声音参数，避免干扰数值类型对照。声音库与脚本均经候选、备份写回；脚本 API 检查通过。声音库构建 `f5344a84-05eb-4752-bdd1-4d7271c32a6c`、脚本构建 `20859074-09c7-45e0-8000-f098a809542b` 成功；复读编译 DATA 确认新事件保留浮点类型且 manbo 时长约 0.683 秒。部署 `6fd636c0-0bfd-4210-9b17-89db8c29e3aa` 复用原地图和录音、备份替换声音库和脚本；四项安装哈希复核通过。当前未启动新调试会话、未试听，不能宣称已修复。

用户随后反馈 v4 仍仅内置按钮发声，三项自定义事件均无声。保留官方数值类型没有改善现象，暂停参数微调。按用户要求核对教程：Valve Developer Community 当前请求返回 403，未核实到 Valve 编写的 CS2 专用完整音效导入教程；不将社区文章标为 Valve 官方教程。本机声音库模板注释第 4 行要求保留固定库名，第 22 行介绍 VConsole Sounds debugger 可观察实际播放的录音和历史声音事件。

可复现的作者教程：[J.K 自定义声音导入](https://steamcommunity.com/sharedfiles/filedetails/?id=3349978011)（2024-10-19 更新），明确要求在当前 addon 的 Asset Browser 分别 Full Recompile 录音与事件库，并在 Hammer 地图打开时 Reload 事件库以刷新 Sound Picker；这是作者的操作记录，不能直接认定 Reload 能修复本例。[Eagle One 音效教程](https://www.youtube.com/watch?v=63TY0qGY8Kc) 包含导入、事件定义与控制台诊断。下一步应按资源浏览器试听录音、Sound Picker 列出并试听事件、纯实体触发的顺序定位加载阶段，停止仅靠 JS 请求日志推断声音已加载。

## Asset Browser 刷新后的播放验收与自动化边界

用户实测 Asset Browser 可播放录音，但 Sound Event Picker 搜索 manbo 为空。随后在当前 addon 执行 `Recompile / Full` 和 `Reload`，Picker 中出现四个自定义事件。继续进图测试，v4 的四路声音全部可听，包括原整数版按钮、浮点版按钮、浮点版 manbo 与内置按钮。未收到新的警告结论，不把本次反馈补写成“无警告”。这已证明该组普通声音类型可播放；参数微调不是本次恢复播放所需的新增改动。

事后只读捕获当前声音库，SHA-256 `033960E6B9D564A98E79F1FC86BFDF20E8BA6E2E0FCE4681C2F3602D8962D961`、4,254 bytes，完整副本保存为 `.local/manbo-acceptance/working-browser-bank.vsndevts_c`。与 MCP 隔离构建比较，DATA 文本仅为已有 birds/background/vent 三项补入 `vsnd_duration`，四项实验事件定义无差异；RED2 元数据及整个文件哈希也已变化。证据为 `.local/manbo-acceptance/after-browser.json` 与 `after-browser-DATA.txt`。本次实际试听的银行文件已由 Asset Browser 重编译，不能继续声称它与 MCP 原部署哈希相同。

用户明确两步均执行，无法从本轮单独归因于 Recompile 或 Reload。运行中声音库注册/缓存刷新是优先排查方向，尚未证实唯一根因。现有固定构建任务已可通过 resourcecompiler 自动编译 WAV 和事件库，并由额外产物清单安装；缺少的是编辑器内驻留事件的可验证刷新。下一步先在不覆盖当前可播放产物的前提下验证全新启动工具后是否直接加载。通过后可将“关闭工具时构建部署、随后启动”作为可复现自动流程；运行期间的热重载需另行核实受支持的命令或接口，不以文件复制成功冒充 Reload 成功，也不以 GUI 模拟点击作为已实现能力。

## 冷启动失败与 v5 显式预加载实验

用户关闭后重新启动 Workshop Tools，不执行 Recompile/Reload，Picker 无自定义事件且前三路无声，只有内置按钮有声。会话 `b6ef23c3-5d32-4a9b-91e5-0833c7c5ab01` 已在进程结束后归档，日志 93,349 bytes，SHA-256 `AD54016A4D6E3E020CA3172B9647BE631EB689E0E617284C6FBD3861B54CC1B1`。729 行为 v4 初始化，780–800 行为 20 次四路请求；未观察到明确声音库错误。自动编译部署后仅重新启动工具不足以解决加载，本轮不能宣称冷启动路径已通过。

连接的 MCP 服务返回 `Transport closed`，本次通过项目调试 CLI 调用同一套 preview/launch/archive 实现，不使用 GUI 自动化。当前未找到经过验证的通用声音库 Reload 命令。

v5 仅增加地图脚本中的显式 `Instance.Precache({ resources: ["soundevents/soundevents_addon.vsndevts"] })` 请求，保留句柄，打印激活和首次跳跃时的 server/all loaded 状态，首次跳跃额外请求 `snd_print_soundevent mcp_lab.manbo.float_manbo` 作为注册诊断。该方法在本机 API 中标为 experimental，支持扩展名说明未列 `.vsndevts`；因此这是兼容性实验，不能当作已支持的产品功能或编辑器 Picker 的刷新接口。异常与空句柄会输出日志，不循环等待，也不改变摄像机或模型。

本机 `manbo_bank` 固定任务 inputs 补入完整 `sounds` 目录，覆盖模板原有鸟叫、背景与通风录音。隔离构建 `49bd37cc-2f9d-4fd6-bd4d-20e1a024eba1` 成功，复读 DATA 与 Asset Browser 认可版本逐字一致。脚本 API 检查通过，构建 `eb097c12-6083-4c9f-aebd-4e91893f21b3` 成功。部署 `29aba0e5-958d-4c0e-8e7a-78df2f963681` 复用原地图、备份替换脚本/库/录音，四项安装哈希通过；录音此前被工具重编译过，除事务备份外还留有 `.local/manbo-acceptance/pre-v5-browser-sound.vsnd_c`。当前仍待游戏实测，不要求运行前手动 Reload；脚本请求在地图激活后发生，编辑器 Picker 在 Run 前是否列出事件不作为 v5 预加载是否成功的判断。

用户实测 v5 仍仅第 4 项有声。会话 `e9955f3d-272a-41f4-bb65-41f601c35d88` 在进程停止后归档，日志 93,074 bytes、SHA-256 `B0C7F0D8EC894CB756F0F48F0F4CC2983CC6B520FFEB3D16AC24862AB7E94889`。736 行明确报告 `Instance.Precache invoked with bad resource "soundevents/soundevents_addon.vsndevts"`，738、787 行均为 `bank_handle=undefined`。该实验已证实当前 API 拒绝这个声音库资源，不能将它作为自动加载方案。788 行另报 `WORKSHOP COMMAND: snd_print_soundevent does not exist, ignoring`，说明二进制中存在命令名不代表能通过脚本命令入口使用；未取得事件内容诊断。暂无可用的自动 Reload 实现，继续保留手工 Reload 作为已验证恢复路径。

## 收束为手动刷新流程

用户要求有边界地寻找自动化方法，若不可行则交给 MCP 用户手动编译/Reload。最后核查现有命令资料与本机资源系统信息，未取得可验证的持久声音库加载/Reload 入口；`resource_repeated_reload` 的本机描述是加载与卸载资源，不作为已确认的注册方案。未继续安装引擎插件、猜测脚本扩展名或做 GUI 自动化。

部署回执现按 `.vsndevts_c` 清单附加 `runtime.soundEventBanks`、`manualSteps`，`runtime.status` 明确为 `not_verified`；不改变文件安装事务与旧记录。用户须在当前 addon 的 Asset Browser 对库执行 Full Recompile、Reload，在 Picker 确认并试听，再进游戏核实；新开工具后重新检查。具体约定见[额外产物部署](额外产物部署.md#声音库加载的手动步骤)。

已通过文本候选、备份写回将试听 JS 恢复为四路 v4，移除 v5 的不支持预加载调用和无效脚本命令。本机 API 检查通过；复用已登记的成功构建，部署 `b5446a33-dad5-4515-8f6d-7534b35a45ea` 成功，保留当前地图和声音库。回执实际返回当前库 `soundevents/soundevents_addon.vsndevts` 及四步人工提示；此后未再启动游戏，本次只验证回执与文件安装。所有本机配置、声音资产及实验文件继续留在本地，不纳入项目代码提交。
