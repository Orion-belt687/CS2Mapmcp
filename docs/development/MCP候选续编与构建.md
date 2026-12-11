# 从候选到正式地图

地图的三个版本各有用途。Steam addon 的 `content` 存放正式源图，MCP 在 `.local` 中生成候选和隔离构建，Steam 的 `game` 存放已安装的试玩包。编译、安装和写回源图是独立操作。

## 新建或继续编辑

1. 用 `project_inspect` 核对工程、地图和可用任务。新图按 `map_plan_create` → `map_create_from_template` 预览并发布，已有目标会拒绝覆盖。
2. 用 `map_summary` 获取 `snapshotId`，再通过 `map_plan_edit` 和 `map_apply_edit` 生成候选。组合编辑使用 `operation.steps`。涉及网格面的操作先查询面和 `topologyHash`。
3. 读取候选传 `candidatePlanId`。在该候选上续编时用 `baseCandidatePlanId` 指向上一轮计划，`snapshotId` 填上一轮 `candidateSnapshotId`。工程和地图 ID 沿用。

`outdoor_day` 预设生成白天起步场景，可用 `fog: "off"` 关闭雾。内容预设新建场景，普通模板复制继承原图内容。启用脚本后会创建独立入口、绑定实体并登记编译任务。地图登记写在图目录的 `.mcp-map.json`，重启时从已登记预设推导任务。预设有变更时先检查 `registrationIssues`。[预设配置](../../config/map-presets.example.json) · [P7](P7/README.md)

## 编译和安装试玩

1. 用 `build_start` 指定已启用任务，`mapCandidate: {mapId, planId}` 指向选中的候选。用 `build_status` 查结果。
2. Valve 固定任务复制所需输入，按 `--entry` 编译地图。适配脚本将隔离输入暂存到 SDK 可识别的 addon，编译结束后收回产物并核对、清理本次暂存。自定义模型、材质、声音和脚本要列入输入范围。[任务配置](../../config/build-tasks.example.json) · [Valve 适配脚本](../../scripts/compile-valve-staged.mjs) · [P4](P4/README.md)
3. 用成功的 `mapBuildId` 调用 `deploy_preview`。有外置脚本时同时传 `scriptBuildId`。声音库等额外文件须事先在 `extraArtifacts` 中登记，预览时用 `extraBuilds` 提供对应构建 ID。同一额外任务的多个文件只传一个构建 ID。一次最多安装 32 个文件。[额外产物配置](../../config/deployment-extra.example.json)
4. 核对产物和目标后关闭 CS2/Hammer，再用 `deploymentId` 调用 `deploy_apply`。中断后可按原部署 ID 重试或执行 `deploy_restore`。`readyToLoad` 表示安装通过，游戏载入和试听还需实测。[P8](P8/README.md) · [试玩包保留与回退](相近地图版本存储问题交接.md)

## 写回源图

用最终候选的 `candidatePlanId` 调 `map_preview_commit`。核对正式路径、候选链、最终哈希及语义差异。取得用户授权并关闭 CS2/Hammer 后，把回执中的 `commitArguments` 补上 `editorClosed: true`，传给 `map_commit_candidate`。其中的 `planId` 是预览生成的写回事务 ID。

恢复源图用 `map_restore_backup`，传写回事务 ID、当前源图的 `expectedSourceSnapshotId` 及 `editorClosed: true`。源图有后续修改时会拒绝覆盖。恢复也会备份恢复前的源图。遇到 `RECOVERY_REQUIRED`，先核对事务记录再处理。

支持写回的格式是 DMX binary 9 / vmap 40。整链预览会核对各轮哈希、资源和引用，写回使用最终候选字节。结构复读、Hammer 另存、Valve 编译和游戏体验应分别记录。[提升事务实现](../../src/mcp-server/candidate-promotion.ts)
