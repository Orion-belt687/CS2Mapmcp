# P9-A7b 网格挤出、分割、桥接与开洞

## 开窗归属

在 Hammer 已有墙体或 VMAP 网格中开窗归 A7b。矩形通孔要同时分割墙的两侧、移除洞口区域并生成四个内壁。用原有可编辑几何继续施工时留存墙体 UUID。修改已引用的 `.vmdl` 资产，按 P9-B2 的可编辑模型源文件与资源变体流程办理。

## 操作范围

使用 `map_inspect_mesh` 获取当前源快照、网格 ID、拓扑哈希以及面 ID，把操作放入 `map_plan_edit` 的 `compose.steps`。下列单对象操作传 `coordinateSpace: "world"` 及 `objectId`、`topologyHash`、`faceId`。使用 `map_apply_edit` 生成独立候选，改动后重新查询面 ID。

| 操作 | 输入和支持边界 |
| --- | --- |
| `extrude_mesh_face` | 给已支持凸盒体或楔体的一整个面沿外法线挤出。指定 `distance`（1–512），可选 `material`。共面侧面默认沿用相邻原面的材质和 UV，合并成一个面。其余侧面默认延续封顶材质和 UV。显式指定不同侧材质时保留材质边界。 |
| `split_mesh_face` | 从既有轴对齐矩形面沿选定世界 `axis`（`x`、`y`、`z`）在 `position` 切成两面。切线须距原边至少 1 单位，并同步切分相邻边以焊接接缝。 |
| `bridge_mesh_boundaries` | 输入两个 `objectIds`、对应顺序的 `topologyHashes` 及新侧面的 `material`。两者为相距 1–2048、轴向投影重合、相背朝外的独立矩形端面，桥接成一个封闭实体。成品保留第一块 UUID。 |
| `cut_rectangular_opening` | 在现有轴对齐墙盒的一个侧面给矩形洞口的世界 `min`、`max`，两点的固定轴值等于所选平面的坐标。洞口每边与墙的原边须间隔至少 1 单位。四个洞口内壁默认继承所选墙面的材质，沿选面侧洞口边缘延续 UV。可用 `material` 给内壁换材质。 |

开洞与挤出沿用原材质时直接继承已有投影。若显式换新材质并建立新投影，材质需要已知纹理尺寸，受支持的实景材质通过 `selectedMaterials` 验证版本。桥接使用纹理尺寸已知的开发材质。开洞和切分保留原外表面的 UV，挤出移动封顶时保留面角 UV。首版借用 A7a 的 world 直属静态网格和引用保护。开洞目标为一个未变形盒体，桥接目标为两个独立开放端面。复杂网格布尔、贴边门洞、重复开孔和有实例依赖的结构分别需要进一步样本。

半边写入须通过反向边配对、顶点面环和整壳连通检查。普通实体的欧拉特征为 2；单通孔闭合壳为 0。每种操作再校验预期体积，开洞减少矩形面积乘墙厚，分割前后体积相等。输出含新旧拓扑哈希和边界。

## 验收场景

在 A6 车库南墙直接开贯通矩形窗，保留墙体对象及灰泥外表面。分别验证窗中心向内外通透、窗旁墙体遮挡和内壁连续。北墙分为两个共面面，另做入口挑檐和由两独立开放端面连接的过渡板。经 VMAP 复读、Valve 隔离编译和 Hammer 碰撞/外观检查。调用轨迹随本机样例报告存档。[复测脚本](../../../scripts/experiments/garage/p9-garage-a7b.mjs)

## 2026-11-19 车库实测

基准为 `.local/p9/garage-a6-Up5BBs/mcp_garage_a6.vmap`。第一个计划 `f838884f-2aa0-4c86-964a-1965d6be63a8` 生成挑檐基座与两个开放端面。第二个计划 `2a485c93-ae00-46ae-a83d-d049a7fff288` 在同一快照执行下列四项操作。

| 项目 | 实测 |
| --- | --- |
| 南墙开窗 | 世界 X=272–424、Z=232–344，贯通 Y=−272 至 −256。墙体 UUID 为 `250d5a5a-8593-042e-a1fd-8aca725e808f`。移除体积 272,384，结果 16 顶点、16 面，外墙原材质与旧角点 UV 通过对照。 |
| 北墙共面分割 | 切线在 X=320，结果 10 顶点、7 面。体积仍为 3,276,800。 |
| 入口挑檐 | 沿外法线伸出 48 单位，最外 X=−72。结果 12 顶点、10 面。 |
| 北侧过渡板 | 两端在 X=−784 和 −624，桥接后形成 8 顶点、6 面的实体。候选复读确认第一端面 UUID 留存，第二端面由结果网格取代。 |

构建、`npm.cmd run test:p9`、A7a 回归通过。四块结果网格均为闭合、无复读诊断。过期拓扑、洞口贴外边、错误切分轴和不兼容桥接对象均被拒绝。正式 MCP 的 19 次调用和计划证据在 `.local/p9/garage-a7b-OOYxac/tool-trace.jsonl` 及 `report.json`。

### 编译后的窗洞验证

Valve 隔离编译 25 项成功、0 项失败。将 A6 和 A7b 包内的 `world_physics.vmdl_c` 分别交给只读碰撞探针，沿 Y=−273 到 −255 采样两条线。没有其他凸包的边界与这两条线重叠。

| 检测线 | A6 交点 Y | A7b 交点 Y |
| --- | --- | --- |
| 穿窗中心，X=348、Z=288 | −272、−256 | 无 |
| 穿窗旁实墙，X=180、Z=288 | −272、−256 | −272、−256 |

探针源码和结果为同目录的 `window-physics-probe/Program.cs` 及 `window-physics-evidence.jsonl`。编译日志在 `compile.log`，记录了既有的细节道具资源缺失和光照分辨率提示。VPK 为 `compile-output/maps/mcp_garage_a7b.vpk`，SHA-256 为 `7F2E4F5AEC47079406F7DB846E07B66B6DC3794C41C63A761A485B71E1492FB9`。Hammer 另存、实机外观及游玩碰撞待验。

从 `.local/p9/garage-a7b-OOYxac/mcp_garage_a7b.vmap` 复制至 CS2 的 `content/csgo_addons/mcp_lab/maps/mcp_created/mcp_garage_a7b/mcp_garage_a7b.vmap`。复制前后候选 SHA-256 相同，为 `0635C19F7485777BAAF070B4E14813D442E5FB0AC89DE90DC81E6AD2886DF71F`。

### 窗洞和挑檐材质修正

原演示计划为窗洞内壁显式指定灰色开发材质，为挑檐挤出的侧面显式指定橙色开发材质。新版省略这两处覆盖。窗洞四个内壁与墙体均为 `materials/de_dust/hr_dust/hr_dust_plaster_01.vmat`，复读确认所选外墙侧的洞口边缘 UV 与相邻内壁一致。挑檐四处共面接缝已经合并，整个挑檐由 10 面变为 6 面，均为 `materials/dev/reflectivity_30.vmat`。复测也覆盖了显式异色挤出保留 10 面、显式同色挤出合并为 6 面。

`npm.cmd run build`、`npm.cmd run test:p9` 和 A7b 的 22 次 MCP 调用通过。Valve 隔离编译 25 项成功、0 项失败。编译包的窗中心采样无交点，窗旁实墙仍在 Y=−272、−256 命中。Hammer 外观及实际游玩待验。

源候选位于 `.local/p9/garage-a7b-materials-Pyursi/mcp_garage_a7b_materials.vmap`，已复制至 CS2 的 `content/csgo_addons/mcp_lab/maps/mcp_created/mcp_garage_a7b_materials/mcp_garage_a7b_materials.vmap`。两者 SHA-256 为 `DD5BAD9936CABF728D41F72BB9D7AA6A54D0D1DD609FAA76359D9BF03F25B357`。候选目录中的 `report.json`、`tool-trace.jsonl`、`compile.log` 和 `window-physics-evidence.jsonl` 记录各项验证结果。
