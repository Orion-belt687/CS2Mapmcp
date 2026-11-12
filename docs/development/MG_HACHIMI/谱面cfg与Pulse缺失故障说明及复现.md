# 谱面 cfg 与 Pulse 缺失故障说明及复现

更新：2026-11-06。**本次恢复是补齐运行目录的 71 个谱面 cfg 和 1 个 Pulse 编译文件，没有修改玩法源码。** 只补 cfg 的一轮仍失败；两者同时补齐后，两轮均由用户确认歌曲播放、monitor 和主要按钮正常。最新一轮补入的 72 个文件目前保留在 `mg_hachimi_debug`。

下文优先给可打开的文件路径、代码行和日志行。哈希校验的详细数据保留在验收 JSON 中，不用哈希代替文件位置。本机路径中的 `Sourse` 是现有目录名，不是拼写修正后的 `Source`。

## 先找到这几个目录

| 目录 | 完整位置与用途 |
| --- | --- |
| 地图作者的源码仓库 | [打开 mg_hachimi 源码目录](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/)；这是原始 cfg、Pulse 图和 TS 脚本的来源 |
| Hammer 编辑资源目录 | [打开 debug addon 的 content](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo_addons/mg_hachimi_debug/>)；包含待编辑/编译资源，不等同于运行产物目录 |
| 游戏运行资源目录 | [打开 debug addon 的 game](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo_addons/mg_hachimi_debug/>)；本次实际补文件的位置 |
| MCP 项目 | [打开 CS2Mapmcp](C:/AProgramminglang/CS2Mapmcp/)；构建产物、归档日志和部署记录保存在这里的 `.local` 中 |

**有 `content` 下的源文件，不代表 `game` 下已有可用运行文件。** 本次核查确认 cfg 和 Pulse 源文件在 content 中存在，运行目录最初却缺少谱面 cfg 和编译后的 `.vpulse_c`。下面列的是这次实际使用的位置，不将源码仓库、编辑目录和运行目录混为一份工程。

## 原来缺什么，从哪里补到哪里

### 1. 71 个谱面 cfg

文件名为 `_m_0.cfg` 到 `_m_70.cfg`，连续编号 0–70，共 71 个文件。它们是分段的数据/命令文件，**不是一文件一首歌曲**。

| 环节 | 可直接打开的位置 |
| --- | --- |
| 原始来源 | [仓库 cfg 目录](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/cfg/)；例如 [第一段 _m_0.cfg](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/cfg/_m_0.cfg)、[最后一段 _m_70.cfg](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/cfg/_m_70.cfg) |
| Hammer 侧已有副本 | [content 中的 cfg 目录](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo_addons/mg_hachimi_debug/cfg/>)；[content/_m_0.cfg](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo_addons/mg_hachimi_debug/cfg/_m_0.cfg>) |
| 本次部署使用的独立副本 | [MCP 保存的 candidate 目录](C:/AProgramminglang/CS2Mapmcp/.local/closeout/cfg-deployment/candidate/)，保留本次实际复制的 71 个文件 |
| 应放置且现在已补齐的位置 | [game 中的 cfg 目录](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo_addons/mg_hachimi_debug/cfg/>)；[运行用 _m_0.cfg](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo_addons/mg_hachimi_debug/cfg/_m_0.cfg>)、[运行用 _m_70.cfg](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo_addons/mg_hachimi_debug/cfg/_m_70.cfg>) |

以第一段为例，完整来源与目标分别是：

```text
来源：C:\AProgramminglang\Sourse\MG_HACHIMI\mg_hachimi\cfg\_m_0.cfg
目标：C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo_addons\mg_hachimi_debug\cfg\_m_0.cfg
```

不是将 cfg 放进 `maps/scripts` 或 `scripts/vscripts`。其余 70 个文件与第一段使用相同的目录对应规则。

### 2. Pulse 的源文件和编译文件

文件共同名称是 `maodie_animgraph_control`，但三种扩展名用途不同：

| 文件 | 完整位置 | 用途 |
| --- | --- | --- |
| `.ron` | [仓库节点图工程](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/vscripts/maodie_animgraph_control.ron) | 作者保存的节点和连线编辑状态，用来继续编辑图，不是此次部署给游戏读取的文件 |
| `.vpulse` | [仓库 Pulse 导出源文件](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/vscripts/maodie_animgraph_control.vpulse) | KV3 格式的图资源，含入口、指令块、参数和公开输出，是本次编译的源逻辑 |
| `.vpulse` 的 Hammer 副本 | [content 中的 Pulse 源文件](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo_addons/mg_hachimi_debug/scripts/vscripts/maodie_animgraph_control.vpulse>) | 编辑目录内的源资源；存在它不代表已生成游戏产物 |
| `.vpulse_c` 构建产物 | [本次实际使用的 Pulse 编译文件](C:/AProgramminglang/CS2Mapmcp/.local/p4/builds/9f775321-1730-46ac-9b0e-2d7965eef754/work/game/csgo_addons/mcp_closeout/scripts/vscripts/maodie_animgraph_control.vpulse_c) | 上次成功编译得到的 3,156-byte 文件，本次直接复用 |
| `.vpulse_c` 运行副本 | [已补齐到 game 的 Pulse 文件](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo_addons/mg_hachimi_debug/scripts/vscripts/maodie_animgraph_control.vpulse_c>) | 最初缺失的运行文件；本次游戏实际需要的目标位置 |

如果只想知道“你修理时用的 Pulse 文件在哪”，打开上表最后两项：前者是复制来源，后者是部署目标。完整目标是：

```text
C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo_addons\mg_hachimi_debug\scripts\vscripts\maodie_animgraph_control.vpulse_c
```

该文件来自作者已有 Pulse 图，没有为此次验收临时编造另一套玩法脚本。

## 故障如何沿着 cfg → Pulse → JS 发生

```mermaid
flowchart LR
    A["main.ts：exec _m_0"] --> B["cfg：ent_fire pulseent ScrIns 字符串"]
    B --> C["Pulse：ScrIns → Instruction 输出"]
    C --> D["main.ts：处理 Begin / AddNote / End"]
    D --> E["charts 曲库 → 游戏实例、文字与选曲"]
```

[仓库第一段 cfg](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/cfg/_m_0.cfg:1) 的实际命令包括：

```text
ent_fire pulseent ScrIns "Begin"
ent_fire pulseent ScrIns "SetName|Manbo, Manbo, Sometimes Hachimi"
...
ent_fire pulseent ScrIns "AddNote|[3,150.30]"
ent_fire pulseent ScrIns "End"
ent_fire pulseent ScrIns "Next"
```

`pulseent` 是地图中的实体名称，`ScrIns` 是 Pulse 的公开方法，`Instruction` 是该 Pulse 对外发出的字符串输出。**它们不是需要另外寻找的三个文件。** JS 订阅输出后，把字符串按 `|` 拆成命令与参数，再填充曲库。

按下面的顺序打开代码即可追踪，不需要通过哈希找文件：

| 步骤 | 代码位置 | 在这里看什么 |
| --- | --- | --- |
| 准备曲目并加入曲库 | [main.ts 的 Begin](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/main.ts:20)、[End](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/main.ts:43) | Begin 初始化当前谱面；End 将已填入数据的曲目加入 charts，并输出 Add Music |
| 加载下一段 cfg | [main.ts:61](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/main.ts:61) | Next 等待下一 tick 后递增编号，执行下一份 _m_ 文件 |
| 填入音符数据 | [main.ts:87](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/main.ts:87) | AddNote 解析来自 cfg 的数据 |
| 寻找 Pulse 实体、订阅输出 | [main.ts:124](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/main.ts:124)、[回调 main.ts:129](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/main.ts:129) | 找到 pulseent，连接 Instruction，分派字符串命令 |
| 开始加载第一段 | [main.ts:152](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/main.ts:152) | exec _m_0 |
| 回合开始时创建游戏实例 | [main.ts:154](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/main.ts:154) | 初始化按钮和 HachimiGame |
| 初始化时更新文本 | [hachimi.ts:429](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/hachimi.ts:429) | 构造器调用 updateText |
| 空曲库触发异常的位置 | [hachimi.ts:865](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/hachimi.ts:865) | 读取 this.music.chart；没有有效当前曲目时会抛错 |

**缺 cfg** 时，第一步 exec 读不到谱面命令。**缺编译后的 Pulse** 时，即使 cfg 已执行，预期的 Instruction 输出仍不可用，JS 的曲库填充链断开。随后游戏初始化继续访问当前曲目的 chart，便可能在共同初始化路径上异常，影响文字、选曲与按钮等多个功能。Pulse 自身还参与动画参数传递，故障不只影响曲库导入。

实际经历是：先补 cfg，日志已有 `execing _m_0`，但 Pulse 缺失和连接输出错误仍在，用户仍复现故障；再补 Pulse 编译文件，主要功能恢复。因此这次确认的是 **debug addon 的运行部署不完整**。TS 检查和 Rollup 成功不能证明这些运行文件已齐全；Hammer 的 compiled/0 failed 也不能代替 cfg 的部署和未登记类型资源的编译。

### Pulse 中对应的入口在哪里

以下均指向同一份可读的 `.vpulse` 源文件，而不是二进制 `.vpulse_c`：

| 入口/输出 | 文件位置 | 作用 |
| --- | --- | --- |
| SetProgressBar | [Pulse 源文件第 119 行](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/vscripts/maodie_animgraph_control.vpulse:119) | 进度条动画参数桥接 |
| SetSongItemProgress | [第 174 行](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/vscripts/maodie_animgraph_control.vpulse:174) | 选曲项动画参数桥接 |
| ScrIns | [第 204 行](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/vscripts/maodie_animgraph_control.vpulse:204) | 接收字符串参数的公开方法 |
| Instruction | [第 1176 行](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/vscripts/maodie_animgraph_control.vpulse:1176) | 向 JS 输出字符串 |

Pulse 在这里既是谱面命令桥梁，也包含动画控制桥接逻辑；音乐、谱面的实际内容不存放在这份 3 KB 的编译文件里。本次没有逐一修理完整音符动画链。

## 编译文件是怎样得到的

本机 SDK 当时未将 `.vpulse` 登记给资源编译器，直接编译报 `Failed to find compiler for file`。参考 [vpulse-editor 的项目说明](https://raw.githubusercontent.com/LionDoge/vpulse-editor/master/README.md)，经用户批准，临时将该类型登记给 CompileKV3，编译已有导出后立即恢复 SDK 原文件。

| 对象 | 具体位置与状态 |
| --- | --- |
| SDK 原类型表 | [assettypes_common.txt](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/bin/assettypes_common.txt>)；已恢复，不保留本次临时登记 |
| 原文件备份 | [before.txt](C:/AProgramminglang/CS2Mapmcp/.local/closeout/pulse-registration/before.txt) |
| 临时登记候选 | [candidate.txt 第 36 行](C:/AProgramminglang/CS2Mapmcp/.local/closeout/pulse-registration/candidate.txt:36)；可看到 vpulse → CompileKV3、DATA/KV3 的实际登记 |
| 送入该次构建的源文件副本 | [隔离构建的 .vpulse 输入](C:/AProgramminglang/CS2Mapmcp/.local/p4/builds/9f775321-1730-46ac-9b0e-2d7965eef754/work/content/csgo_addons/mcp_closeout/scripts/vscripts/maodie_animgraph_control.vpulse) |
| 编译器 | [resourcecompiler.exe](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/bin/win64/resourcecompiler.exe>) |
| 原始构建输出 | [build.log](C:/AProgramminglang/CS2Mapmcp/.local/p4/builds/9f775321-1730-46ac-9b0e-2d7965eef754/build.log)、[构建记录 record.json](C:/AProgramminglang/CS2Mapmcp/.local/p4/builds/9f775321-1730-46ac-9b0e-2d7965eef754/record.json) |

本轮复现复用了已经编译好的 `.vpulse_c`，无需再次改 SDK 类型表。文中的 `.vpulse_c` 路径指向实际文件，不需要拿哈希去反查。

### 其他引用到的脚本、地图和源码定位材料

| 对象 | 可打开的位置 | 与本次故障的关系 |
| --- | --- | --- |
| Hammer 实际打开的 debug 源图 | [mg_hachimi.vmap](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo_addons/mg_hachimi_debug/maps/mg_hachimi.vmap>) | 后续手动运行时选择的编辑地图 |
| 仓库原始源图 | [仓库 maps/mg_hachimi.vmap](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/maps/mg_hachimi.vmap) | 参考源工程；不能默认与用户编辑后的 debug 源图相同 |
| Rollup 合并后的 JS | [仓库 maps/scripts/main.vjs](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/maps/scripts/main.vjs) | TS 多模块合并后的脚本；与 cfg/Pulse 是不同的资源 |
| debug addon 的脚本编译产物 | [game/maps/scripts/main.vjs_c](<C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo_addons/mg_hachimi_debug/maps/scripts/main.vjs_c>) | 游戏运行资源目录中的脚本；本次没有替换它 |
| 日志位置映射使用的脚本材料副本 | [evidence/main.js](C:/AProgramminglang/CS2Mapmcp/.local/closeout/hachimi-2978539977544a10bb7cb2a20d1773f2/evidence/main.js) | 用于把压缩 JS 堆栈位置定位回 TS，不是另外部署的游戏入口 |
| 对应 source map | [evidence/main.vjs.map](C:/AProgramminglang/CS2Mapmcp/.local/closeout/hachimi-2978539977544a10bb7cb2a20d1773f2/evidence/main.vjs.map) | 日志中的 hachimi.ts:865 等位置候选由此关联；本地材料对应不等于已采集游戏内实际加载哈希 |

想阅读源码，优先打开前文的 `.ts` 或 `.vpulse` 链接；`.vjs_c`、`.vpulse_c` 是运行产物，不能当成普通文本源码阅读。

## 去哪里看故障日志、成功日志和部署记录

| 用途 | 可打开的位置 | 阅读重点 |
| --- | --- | --- |
| 只补 cfg 后仍失败的日志 | [console.log:701](C:/AProgramminglang/CS2Mapmcp/.local/p4/logs/36c4697b-8b44-48f4-80b2-dcb409e59ccc/archive/console.log:701) | 缺失 maodie_animgraph_control.vpulse_c；[第 788 行](C:/AProgramminglang/CS2Mapmcp/.local/p4/logs/36c4697b-8b44-48f4-80b2-dcb409e59ccc/archive/console.log:788) 为 Instruction 输出不存在 |
| 前次同时补齐后的成功日志 | [console.log:801](C:/AProgramminglang/CS2Mapmcp/.local/p4/logs/0776c96b-564c-4460-84c3-ddc07339d959/archive/console.log:801) | 开始观察到谱面创建和 Add Music；用户确认主要功能正常，之后按当时约定撤销部署 |
| 本轮复现成功的日志 | [console.log:789](C:/AProgramminglang/CS2Mapmcp/.local/p4/logs/37287b2c-f252-4b94-84a2-86bd9e917017/archive/console.log:789) | Clear currentMusic；[第 790 行](C:/AProgramminglang/CS2Mapmcp/.local/p4/logs/37287b2c-f252-4b94-84a2-86bd9e917017/archive/console.log:790) 已加入曲目及音符数 |
| 本轮 72 个文件逐项来源和目标 | [部署清单 manifest.json](C:/AProgramminglang/CS2Mapmcp/.local/reproduction/50e79329-952d-4450-905a-951fa7e76c40/manifest.json) | targetRoot 加各项 relativePath 得到目标路径；source 是实际复制来源；state 为 deployed |
| 本轮用户反馈与 MCP 分析 | [verification.json](C:/AProgramminglang/CS2Mapmcp/.local/reproduction/50e79329-952d-4450-905a-951fa7e76c40/verification.json) | 用户确认“主要功能正常，已关闭工具”；含归档位置、阶段统计与诊断 |
| 调试目标与启动配置 | [debug.local.json](C:/AProgramminglang/CS2Mapmcp/config/debug.local.json) | gameRoot、mg_hachimi_debug profile、Steam 启动方式、日志来源 |

本轮归档为 5,863,522 bytes；阶段标记 save_loaded 2 次、chart_begin/ chart_added 各 64 次。计数包含重复初始化，不是 64 首不同歌曲。第 72 行无法严格解码而跳过，事件列表有截断；另对完整归档定向核查，没有匹配到 `TypeError:` 或此前那条 Pulse 资源缺失报错。原日志保留，归档会话已释放。

## 仍然报缺失、但这次没有补的两个 cfg

这两项在本次核查的仓库 cfg 目录和 debug addon 运行目录中都不存在，不能从仓库找到同名文件直接复制。目前主要功能正常，仍需分别核对它们是否应该存在。

| 文件 | 日志期望的运行位置（当前不存在） | 命令来源与当前判断 |
| --- | --- | --- |
| `_m_71.cfg` | `C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo_addons\mg_hachimi_debug\cfg\_m_71.cfg` | [main.ts:61](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/main.ts:61) 递增后加载下一段；[最后一段 _m_70.cfg](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/cfg/_m_70.cfg) 末尾仍有 Next。据此推测是末段继续请求越过现有编号，不据此断言缺了一段真实谱面 |
| `music_list.cfg` | `C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo_addons\mg_hachimi_debug\cfg\music_list.cfg` | [hachimi.ts:428](C:/AProgramminglang/Sourse/MG_HACHIMI/mg_hachimi/scripts/src/hachimi.ts:428) 显式 exec；仓库也缺该文件，其预期内容和是否为遗留入口尚未确认 |

两项报错可在[本轮日志第 1270 行](C:/AProgramminglang/CS2Mapmcp/.local/p4/logs/37287b2c-f252-4b94-84a2-86bd9e917017/archive/console.log:1270)和[第 1333 行](C:/AProgramminglang/CS2Mapmcp/.local/p4/logs/37287b2c-f252-4b94-84a2-86bd9e917017/archive/console.log:1333)查看。本次没有创建空文件掩盖报错，也没有修改终止条件；音符动画等问题继续留待后续修理。

## 下次自己核对时的顺序

1. 在上面的 game/cfg 目录确认 `_m_0.cfg` 至 `_m_70.cfg`，在 game/scripts/vscripts 目录确认 `.vpulse_c`。目前文件已保留，不需要每次重新复制。
2. 若之后移除了这些文件，再从上表的实际来源补回；关闭 CS2/Workshop 后操作，目标有自己的后续修改时先保存副本，避免覆盖。编辑器使用的 `.ron` 或 `.vpulse` 不能靠改扩展名变成 `.vpulse_c`。
3. 按此前成功的方法通过 Steam 打开 mg_hachimi_debug 的 Hammer，再运行已有地图。不要仅用 content 目录的文件存在或编译成功数量判断运行目录齐全。
4. 对照上表的日志查 exec、Instruction、Add Music 和 TypeError，结合实际歌曲、显示与按钮表现判断恢复情况。

正文所列本机文件/目录已在本次文档修订时核对存在性；明确写“当前不存在”的两项除外。路径属于这台机器上的实例，通用 MCP 的安装路径仍来自配置。更换电脑或移动仓库后，需要按新的根目录调整。
