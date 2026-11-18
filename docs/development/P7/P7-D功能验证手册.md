# P7-D 功能验证手册（供接手 agent 执行）

## 任务与完成标准

你负责验证已实现的环境编辑工具，不重新开发整套功能。先读本文件、项目 `AGENTS.md` 和 [实现记录](P7-D实现与验证记录.md)，无需通读全部 P0–P9。默认项目/地图为 `mcp_lab/mcp_lab`。记录分为自动回归、候选结构、Hammer 另存、Valve 编译、游戏观察五层；只完成前两层时不能写“环境效果验收完成”。

代码与首轮回归已经完成。你的重点是独立复测及补齐 Hammer/游戏证据。当前仓库还包含用户的 P9 修改，不回退、不打包提交这些修改。测试报告新建在本目录，日志、候选和截图放 `.local/p7d/`，保留原始证据。

## 1. 最短自动回归

在 `C:\AProgramminglang\CS2Mapmcp` 运行：

```powershell
npm.cmd run build
node tests/tool-schema-smoke.mjs
node tests/p7d-environment.mjs
```

前两条必须退出 0；第三条应输出含 `root`、`planId`、`candidatePath`、哈希的 JSON，并在该 root 下写出 `test-report.json`。不带参数不会实际提交副本；脚本中的资源变更反例会调用 commit 并预期其被拒绝。需要完整写回恢复覆盖时，确认用户已保存并关闭 CS2/Hammer，再运行：

```powershell
node tests/p7d-environment.mjs --transactions
```

该脚本复制默认源图到 `.local/p7d/test-*`，以临时 `projectId=p7d`、`mapId=environment` 启动独立 MCP 进程；写回与恢复仅作用于副本。默认原图应存在于 `C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\content\csgo_addons\mcp_lab\maps\mcp_lab.vmap`。本机配置解析结果为准。不要把临时测试的 planId 用于正式 `mcp_lab`。

这些候选含伪资源身份测试文件，**不要拿来编译或进游戏**。成功报告只证明编辑、校验及事务流程。

失败时保存首个错误码、调用参数和日志路径；不要无变化反复运行。若构建产物写入权限不足，按执行环境要求请求针对该构建命令的权限，不改变工具检查或删除测试断言。

## 2. 确认实际 MCP 已更新

构建不会替换已经运行中的 MCP server。重新连接/重启 cs2-map MCP 后调用一次 `map_entity_catalog`，确认目录出现 `env_gradient_fog.settings.farz` 和 `post_processing_volume.settings`。若缺失，先解决旧进程问题，不能用旧工具返回否定新功能。

调用 `project_inspect({"projectId":"mcp_lab"})` 和 `map_summary({"projectId":"mcp_lab","mapId":"mcp_lab"})`，保存当前 snapshotId。随后按下表每类调用一次 `map_find_entities`，`limit=20`，只对选中对象 `map_get_entity`，并绑定当前 snapshotId。超过一页时按 cursor 继续。不要读取全地图大对象。

| 类 | 首轮核对 |
| --- | --- |
| `env_sky` | ID、名称、skyname、brightnessscale |
| `light_environment` | ID、angles、brightness、skytexture |
| `env_gradient_fog` | 存在性、距离、高度、farz、StartDisabled |
| `env_cubemap_fog` | 来源模式、skyentity/skymaterial、启用状态 |
| `post_processing_volume` | master、曝光区间、资源、体积 |
| `env_combined_light_probe_volume` | origin、box_mins/maxs、密度、优先级 |
| `light_omni2` | 如存在则记录流明、范围、颜色 |

名称和实体数量不得沿用旧报告硬编码。更新已有对象按 UUID 选择；多个同类对象需先明确选哪个。已存在的环境优先修改，避免重复创建全局控制器。

## 3. 真实项目候选：可复制的调用

以下 `<...>` 必须替换为本轮结果，不能原样调用。字段拼写区分大小写。更新太阳亮度的 `map_plan_edit` 参数：

```json
{
  "projectId": "mcp_lab", "mapId": "mcp_lab", "snapshotId": "<当前快照>",
  "operation": {
    "type": "update_entity", "className": "light_environment",
    "entityId": "<太阳UUID>", "coordinateSpace": "local",
    "angles": [45, 60, 0], "settings": {"brightness": 2.125}
  }
}
```

若原值恰好相同，选择另一个目录范围内的小幅变化，避免 `NO_CHANGE`。`angles` 为顶层参数，不放入 settings。

没有渐变雾时，可独立创建下列候选；已有渐变雾则改为 update_entity，指定 entityId 并移除 origin/targetName（更新 origin 可按需保留）。不要同时激活两类雾做第一次视觉比较。

```json
{
  "projectId": "mcp_lab", "mapId": "mcp_lab", "snapshotId": "<当前快照>",
  "operation": {
    "type": "create_entity", "className": "env_gradient_fog",
    "coordinateSpace": "local", "origin": [0, 0, 64], "targetName": "p7d_gradient_test",
    "settings": {
      "fogcolor": [128, 160, 192], "fogstrength": 1, "fogmaxopacity": 0.7,
      "fogstart": 256, "fogend": 2048, "heightfog": false,
      "farz": -1, "StartDisabled": false
    }
  }
}
```

用返回的 planId 调 `map_apply_edit({"projectId":"mcp_lab","mapId":"mcp_lab","planId":"<计划>"})`。保存候选路径、candidateSnapshotId 和语义差异。确认原图 hash 未变，只出现本轮预期字段和新增元素。

`map_get_entity` 读取登记源图，不能用候选哈希去读源图。候选复读可用项目现有 adapter 包装器，参数形式参照 `tests/p7d-environment.mjs` 的 `readEntity`；不另写 VMAP 二进制修改器。若只通过 MCP 工具操作，则依赖 apply 的差异报告，并在 Hammer 中检查候选，不为复读擅自覆盖源图。

不同计划默认基于同一源图，第二个候选不会自动继承第一个候选。需要天空、太阳和雾一起修改时，用一个 `compose.steps`，每步为 `{ "operation": <操作>, "alias": "可选名称" }`，最多 32 步；只批量查询互不依赖的对象，计划与应用顺序执行。

创建其他对象的最小 operation（外层 projectId/mapId/snapshotId 同上）：

```json
{"type":"create_entity","className":"post_processing_volume","coordinateSpace":"local","origin":[0,0,64],"size":[256,256,128],"settings":{"master":false,"minexposure":0.5,"maxexposure":2}}
```

```json
{"type":"create_entity","className":"env_combined_light_probe_volume","coordinateSpace":"local","origin":[0,0,64],"settings":{"box_mins":[-128,-128,-64],"box_maxs":[128,128,64],"voxel_size":48}}
```

曝光优先更新已有 master，不能新增第二个 master。探针边界是相对 origin 的局部坐标。点灯创建仍用顶层 `lumens`，更新使用 `settings.brightness_lumens`，不要混用。

天空资源先 `asset_search`：`kind="material"`，query 用原图天空路径片段，limit=5；后处理为 `kind="postprocessing"`。只选真实可定位资源。创建天空显式传真实 `settings.skyname`，不要假定默认材质已安装。新天空名称应唯一，随后在太阳 `skytexture` 或天空雾 `cubemapfogskyentity` 中引用名称，不是 UUID 或 `@alias`。天空雾 source=1 使用实体名称，source=2 使用 `cubemapfogskymaterial`。

## 4. 必须记录的拒绝用例

自动回归已覆盖下表，无需在真实项目全部重复；复用本轮测试报告即可。单项失败不可通过删除断言来变成成功。

| 输入/场景 | 预期 |
| --- | --- |
| fogstart ≥ fogend；部分更新后区间倒置 | `INVALID_ARGUMENT` |
| farz=0；曝光 min>max；探针边界倒置 | `INVALID_ARGUMENT` |
| 新选用的天空名称缺失或不唯一 | `ENVIRONMENT_REFERENCE_INVALID` |
| 新增第二个 master | `ENVIRONMENT_MASTER_CONFLICT` |
| 显式选择不存在的天空资源 | `ASSET_NOT_FOUND` |
| 计划后资源身份变化，apply/commit | `RESOURCE_CHANGED` |

无关字段更新应保留原图已有的同名天空引用、历史高度区间；不要求接手 agent 自动改名或修正原图。本轮新写的区间仍遵守目录与校验规则。

## 5. Hammer、编译和游戏验收

先生成上节真实资源候选，再做下面各项。操作 GUI 时遵循可用的 computer-use skill；若没有可靠 GUI 工具，请用户参与打开、另存和观察，不声称自己看见了画面。

1. **Hammer 另存**：从 Steam Workshop Tools 打开本轮候选，查看目标属性和体积，再另存为独立验收副本。记录输入/另存路径与哈希；复读关键字段、引用和网格，记录编辑器规范化变化。不要另存覆盖候选证据或原图。
2. **Valve 编译**：读取 `project_inspect` 的构建任务，只有 task.mapId 与目标图相符的 `valve_map` 任务可用。调用 `build_start` 时传 `mapCandidate:{mapId,planId}`。不要将 `p7b_light_hall` 的任务当成 `mcp_lab` 的任务。若缺少匹配任务，记录配置缺口并停止编译分支，不临时猜参数、改可执行命令或直接覆盖真实地图。具体任务登记交由有权限且熟悉 P8 的执行者补齐。
3. **轮询与产物**：按返回 buildId 查 `build_status`，建议间隔 10–30 秒，每次只读新增诊断；终态后记录日志、产物路径和哈希。成功构建不等于游戏加载成功。
4. **部署与试玩**：用户要求实际试玩时按 [P8 流程](../P8/README.md) 预览、部署并提供精确加载名，记录 deployId 和恢复参数。需要改真实源图时使用正式 commit/restore，遵守其授权、editorClosed 和哈希条件；候选验证不依赖写真实源图。用户此前关闭编辑器不代表后续仍关闭，每次写回都核对状态。
5. **同点对比**：基准和测试版使用相同位置、朝向与观察对象；保存截图或用户明确反馈。地图版本须对应本轮 build/deploy，不能沿用旧截图。先单变量，再组合；每个候选最多编译一次，只有改动或失败定位才重跑。

| 对照项 | 只改变 | 通过判据 |
| --- | --- | --- |
| 天空 | skyname 或 brightnessscale | 可见天空改变，资源不缺失；不能仅凭室内亮度判断 |
| 太阳 | angles，再单独 brightness | 同物体阴影方向/照明发生可解释变化 |
| 曝光 | 现有 master 的区间/适应速度 | 同一路线室内外明暗适应与设置一致，无多 master 干扰 |
| 渐变距离雾 | 关闭其他雾，heightfog=false，farz=-1；调距离/不透明度 | 同一近、中、远地标的雾遮挡变化，不能把裁剪消失当雾 |
| 高度雾 | 固定距离参数，启用并调高度区间 | 同水平距离的高低地标出现可复现差异 |
| 远裁剪 | 固定雾参数，farz=-1 与正值对照 | 选在边界两侧的已知地标，记录几何是否消失；不要用整张小图都在范围内的样本 |
| 天空雾 | 关闭渐变雾，切换真实天空来源 | 远景雾颜色/模糊符合所选来源，无资源错误 |
| 探针 | 范围/密度，重新构建所需光照 | 动态物体或反射在指定范围内正常；只看静态墙面不足以证明探针有效 |
| 点灯 | 颜色/流明/范围 | 同点物体照明符合变化，无旧烘焙结果干扰 |

如地图没有足够远近或高低地标，先记测试条件不足，提出最小测试布局，不能把未观察到差异直接判为代码失败。没有完成某项观察就写“待验证”。不做创意工坊发布。

## 6. 停止条件与交付模板

遇到源图快照变化、引用歧义、未知资源来源、编辑器未保存、任务 mapId 不符、首次可复现报错时，停止受影响分支，继续无依赖的只读检查。不要循环重试、自动改地图以迎合测试、关闭校验或扩大支持白名单。一次报告给出错误码和最小复现，交回开发者。

把结果写为 `P7-D功能验收-YYYY-MM-DD.md`：

```text
执行日期 / 工具构建版本或工作区状态：
项目 / 地图 / 基准路径及 SHA-256：
自动回归：命令、退出码、test-report.json 路径
候选：planId、路径、哈希、预期/实际字段差异
Hammer：输入、另存路径与哈希、属性和结构结果 / 待验证
编译：taskId、buildId、输入 planId、日志与产物 / 缺口
部署：deployId、实际加载名与版本依据 / 未执行
观察表：每项通过 / 失败 / 待验证，附截图或明确用户反馈
恢复：未写真实源图 / 恢复记录及原图哈希 / 保留版本说明
缺陷：最小参数、错误码、日志位置、复现次数
结论：哪些层已通过，哪些仍缺证据
```

节省调用：目录读取一次，查询按类筛选；相同资源搜索结果复用；保存 ID 与快照，不反复读取完整报告。不要为本任务扩展玩法、几何或编写新的测试框架。
