# P8-C 按钮修订与复测

本轮把第一次试玩的方形刷体按钮改为手工急停按钮样式，并复测脚本版本识别。玩家确认外形符合样本，按钮头运动、停留约一秒后回弹，完全复位后再次按 E，两次各新增一只鸡。日志确认这次运行带短码的脚本，但两次按键的单独边界缺失，不能将日志中的多次回调逐一归属于按键。

| 项目 | 第一次试玩 | 本轮候选复读 |
| --- | --- | --- |
| 按钮 | `703f2223-68dc-471a-bb1c-b18ca97a7aeb`，`p7c_button`，刷体包围盒 48×32×64 | `5ea540e8-56c2-4ad5-abdc-1a2d8090d408`，同名同原点 `(512,1152,32)`，刷体 32×16×32 |
| 外形 | 方形刷体 | 复制样本的独立按钮头及底座，位置 `(512,1160,32)`，角度 `(0,270,0)`，缩放 3；刷体使用样本的 `toolsinvisible` 材质 |
| 运动 | `wait=0.5`；日志称 `non-moveable` | `wait=1`、`movedir=0 90 0`、`speed=12`、`lip=12`，沿运动方向的 16 单位尺寸减去 lip 为 4；玩家观察到运动和回弹 |
| 按键和连接 | `spawnflags=17408`，输出到 `p7c_script.SpawnChicken` | 同样标志（Use Activates 和 Non-solid），仅一个同名按钮及一条刷鸡输出；按钮头 `solid=6`、父级为新按钮，底座 `solid=6`、无父级 |
| 人工观察 | 按 E 后看到新鸡；未确认脚本短码 | 外形符合样本；按钮头运动并停留约 1 秒后回弹；复位后再按，两次各新增一只鸡 |

用户确认参考的是 `(448,440,50)` 附近带独立头和底座的急停按钮。候选保留样本的原实体、父级和 `LabA` 连接。新刷鸡按钮替换旧实体，但保留其位置、名称和唯一刷鸡连接。工具无法读取模型包围盒；玩家确认外形与交互正常，但碰撞范围没有单独测量。

## 来源、候选与构建

- 原源 VMAP SHA-256：`D0BB57877EEDA058A870243E453F47083952F2F74E342B59330DB7E6ADF0AE8B`；计划 `11ddcf47-087d-4928-a666-158ef4b1acc0`；候选 SHA-256：`4A05013EBD682A051FA068048E907029F10AC85C118FA32D077446BBACE38ACC`。候选复读为 binary 9 / vmap 40。
- 地图构建 `6cb85ae1-bfc4-4b62-a707-fed554c9ad30`；VPK SHA-256 `D8F1470233BE7C22C560ECF1DA3A4F4BD8AB999371753B4E7443A2B7591B1BA9`。编译器报告 27 compiled、0 failed，同时第 5 行报告 `scripts/detail_prop_types.vdata_c` 无法打开；第一次试玩的构建也有相同日志。地图可进入并完成本次功能观察，不证明该缺失没有其他影响。
- Workshop 可见的 `content/csgo_addons/mcp_lab/maps/scripts/p7c_chicken.js` 已从旧 SHA-256 `3C3B5ADBC63E9E1FD9AAA22496AEEFA25633CE34FEF26F5F0CA440EF139AA655` 替换为已静态检查候选 `01F04B8D0FE116E3C750E528DF2CCD51CC8CC4979FF760662E500944FC1AF959`，旧文件备份于 `.local/p8/p8c-script-source-backup.js`。新源码带 `[p8b:mwkchtfl]` 激活和回调标识。脚本构建 `9e372882-6b7a-4a62-af44-8d34b18ab3a5` 使用该源码；脚本产物 SHA-256 `54659FFFB79399DA41ACF4A095598987876717E89AC8A56E2A1A945A9CCEADE7`。源码对齐可避免自动重编译回旧逻辑，运行身份仍须查日志。
- 部署 `f679ff43-f971-4169-93c8-6013c1f4558f` 已安装两项并复读匹配；调试会话 `0d141fd1-9839-4ae9-b99d-aa876bad0702` 已归档。试玩后 VPK 哈希仍匹配部署；游戏脚本已由 Workshop 重编译，磁盘哈希变为 `C73FAD363040392735FAD948C147B77139417B6487835480C7E5155AA560D679`。保留当前部署与新版源码供后续操作；部署恢复遇到脚本后续修改时应先核对冲突，不能强行覆盖。

为重现样本的隐形刷体，`func_button` 创建操作新增可选的 `materials/tools/toolsinvisible.vmat`，只接受地图中已有的该材质。`npm.cmd run build` 和 `node .local/dist/tests/p8c-button-material.js` 通过；该测试还检查不受支持材质被拒绝、候选包含隐形材质且源图未改变。

## 试玩记录

用户通过 Hammer Run 进入后，确认外形符合样本、按钮头运动、停留约一秒并回弹；完全复位后再次按 E，两次均各新增一只鸡。`wait=1` 是候选字段实值，约一秒是玩家观察，不是精确计时。

归档 [console.log](../../../.local/p4/logs/0d141fd1-9839-4ae9-b99d-aa876bad0702/archive/console.log) 共 91,105 字节，SHA-256 `ED28E18FC8B4A8FF19F8D6C8806AC56EA111896BF6136F681005FE43A6B1982F`。它可能包含先前运行内容；本次加载和退出时间可由第 608、835–836 行定位。

| 归档行 | 本轮证据 |
| --- | --- |
| 608–610、684–696、728 | Workshop、服务端和客户端记录加载展厅；退出后 VPK 磁盘哈希仍与本轮部署一致。它们共同支持使用第二版，但磁盘哈希本身不是内存取证。 |
| 679–683 | 独立构建留下的临时 addon 依赖路径失效，Workshop 触发按需重编译，实际来源为 `mcp_lab/maps/scripts/p7c_chicken.js`。试玩前后该源码均为本轮候选哈希。 |
| 763 | 脚本输出 `[p8b:mwkchtfl] activated`，确认运行带短码的逻辑；解决了上次只观察到旧 `[p7c]` 的版本识别问题。重编译仍发生，解决的是重编译回旧逻辑。 |
| 819、821–828、831、833、835 | 日志共记录 12 次回调，每次输出 `[p8b:mwkchtfl] SpawnChicken returned 1`。用户确认试玩中曾连续多次按 E 触发按钮。按键总数未计数，归档无法逐次配对。 |
| 820 | 引擎仍记录 `non-moveable func_button 'p7c_button' is pushed`，与玩家看到按钮头运动并回弹的观察并存；该行的确切含义未查明，不能据此证明或否定运动。 |

两次 `log_analyze` 的边界 `P8B_RUN_P8C_FIRST`、`P8B_RUN_P8C_SECOND` 均返回 `boundary_missing`；日志没有可用的逐次边界，无法把特定回调严格归属玩家确认的两次按键。玩家反馈证明可见效果，日志证明新版脚本确实运行并有返回 1 的回调；两者的证据范围不同。

## 正式源图替换

用户授权后，在 CS2 和 Hammer 关闭时，将上述已试玩候选原样替换到 `content/csgo_addons/mcp_lab/maps/mcp_created/p7b_light_hall/p7b_light_hall.vmap`。替换后复读源图 SHA-256 与候选一致，`p7c_button.wait=1` 且只有一条 `OnPressed → p7c_script.RunScriptInput("SpawnChicken")` 连接。原源图备份为 `.local/p2/edits/11ddcf47-087d-4928-a666-158ef4b1acc0/commit-backup.vmap`，哈希与替换前一致。

常规提交检查因 Workshop 已重编译脚本而返回 `RESOURCE_CHANGED`，没有写入。随后独立复核计划、报告、基准、候选及登记资源：唯一变化是编译脚本从计划时的 `4BA90DFC…` 变为本轮试玩后的 `C73FAD36…`，源码及其余资源证据不变。持同一源图锁调用源图事务，事务再次检查编辑器进程、源图和候选哈希，备份并原子替换。源图替换后未再次在 Hammer 打开或另存；游戏验证针对字节相同的候选构建。
