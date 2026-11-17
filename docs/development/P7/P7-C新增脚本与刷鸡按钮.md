# P7-C 新增脚本与刷鸡按钮

## 灯光展厅验收

在挂载 `mcp_lab` 的 Workshop Tools 会话执行 `map mcp_created/p7b_light_hall/p7b_light_hall`。从 CT 出生点进入前方灯光展厅，找到两个油桶展台之间、地面标有 `[E]   SPAWN CHICKEN` 的方形按钮。靠近并瞄准按钮按交互键（默认 E）。预期每次按下，在按钮后方 `(512,1248,12)` 生成一只鸡。按钮位于 `(512,1152,32)`，复位等待 0.5 秒。原图自带一只鸡；验收观察按键前后的增量。

地图连接为 `p7c_button.OnPressed → p7c_script.RunScriptInput("SpawnChicken")`。新脚本从本机模块 `cs_script/point_script` 导入 `Entities`、`Instance` 和 `Console`，激活时请求预缓存 chicken，在回调中调用 `Entities.Spawn` 并输出返回数组的长度。控制台可搜索 `[p7c] SpawnChicken returned`。若输出 0，表示回调执行但本次没有返回新实体。本机 Valve 声明将 Spawn 和 Precache 列为实验接口。[脚本样例](../../../tests/fixtures/p7c/p7c_chicken.js)

## 工程新增能力

- 工程配置可通过 `mapScriptEntries` 登记一个 JS 入口。每项提供 `name`、`mapId`、`scriptEntityName`、`tsconfigPath` 和可选的 `gameAddonRoot`。系统从 name 推导 `maps/scripts/<name>.js`、`.vjs` 逻辑资源、文本 fileId、检查工程和分析 profile。本次入口名为 `p7c_chicken`，复用 `maps/scripts/tsconfig.lab.json`。工具仍只操作登记路径，父目录须存在。[配置](../../../src/mcp-server/config.ts)
- `text_create_candidate` 新增参数组合 `snapshotId="absent"` 与 `content`；已有文件沿用真实快照和 `edits`。新增候选可经 `text_check_candidates` 作为虚拟入口检查，并可叠加到登记的构建输入。实际写回采用排他创建。恢复前核对提交后的内容，恢复新增文件的结果是路径消失。[文本候选](../../../src/mcp-server/text-candidates.ts) · [单文件事务](../../../src/MapAdapter/SourceTransactions.cs)
- `text_create_batch` 可组合新增与修改。批次预检所有成员，分别保存原字节或缺失状态；恢复时保留后来被修改的成员并报告冲突。隔离测试覆盖同名文件冲突、批次提交、后续修改时拒绝恢复、恢复原有内容及单文件新增往返。[批次事务](../../../src/MapAdapter/TextBatchTransactions.cs) · [定向回归](../../../tests/p7c-text.mjs)

## 实测与交付

项目构建通过。文本计划 `8df05b6b-c470-413e-b753-5d4b3d1ba00e` 从不存在的文件生成候选，虚拟检查无诊断，通过 MCP 写入 `content/csgo_addons/mcp_lab/maps/scripts/p7c_chicken.js`。Valve 独立编译脚本 1 成功、0 失败，产物复制到 `game/csgo_addons/mcp_lab/maps/scripts/p7c_chicken.vjs_c`。

地图编辑计划 `63c2b0c4-b01d-4814-916f-4f408bba2f51` 在 P7-B 展厅创建按钮、文字、脚本实体并连接回调。静态关联记录 `.local/p7c-bindings.json` 中本条连接为 resolved。展厅 VPK 编译 27 成功、0 失败。构建日志与产物位于 `.local/p7/chicken-build/`；新 VPK 已替换游戏 addon 下的 `maps/mcp_created/p7b_light_hall/p7b_light_hall.vpk`，同名构建产物旁的 `previous-p7b.vpk` 是替换前游戏包。编辑前源图备份在地图计划目录的 `commit-backup.vmap`。实际按键和鸡的可见性待用户验收。
