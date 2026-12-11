# P8 隔离构建、部署与试玩

灯光展厅走通了候选构建、地图和脚本成套安装、恢复及人工复测。试玩可以验证编译器和文件系统以外的实际表现。[构建与部署接口](../../../src/mcp-server/tools/project-tools.ts)

## 从候选到可加载文件

1. 调用 `build_start`，使用已登记的固定任务。如果在试地图候选，传 `mapCandidate: { mapId, planId }`。若独立脚本还在文本候选中，可按对应任务叠加该候选。用 `build_status` 确认状态和产物哈希。
2. 调用 `deploy_preview`，传 `projectId`、`mapId`、`mapBuildId` 及适用的 `scriptBuildId`。额外编译资源按登记任务传 `extraBuilds: [{ taskId, buildId }]`，整份部署最多 32 项。逐项看目标和 `create`、`replace`、`reuse`。
3. Steam addon 目标已登记、用户授权且 CS2 和 Hammer 已关闭后，用 `deploymentId` 调用 `deploy_apply`。返回 `readyToLoad` 时文件已到位。中途出错看逐项状态及恢复信息，同一部署 ID 可按回执重试或恢复。
4. 用 `deploy_restore` 传部署 ID 回退。它核对并恢复原文件，移除本次创建且仍匹配的文件，保留后来修改并报告冲突。当前固定试玩位仅保留一次回退。最新成功待安装包会取代旧待安装包，安装后移除构建中的 VPK 副本。[部署事务](../../../src/mcp-server/deployment.ts)

安装和回退会在替换或删除每个游戏文件前再次检查 CS2/Hammer。如果文件操作仍然失败，提示会区分检测到编辑器运行、目标被占用和需要排查权限的情况，并给出目标路径及系统错误码。解决原因后可用同一个部署 ID 重试。[占用提示与重试测试](../../../tests/playtest-retention.mjs)

## 试玩看什么

玩家用登记的地图名加载。若从 Hammer 启动时重新编译，按实际产物重新确认版本。最好给地图和脚本各设短码，用本轮加载证据、按键和可见现象对应结果。声音库需要按回执的 `runtime.manualSteps` 在 Asset Browser 手动 Recompile 或 Reload 并试听。

展厅曾将候选 VPK 与外置 `.vjs_c` 成套安装，独立复读安装和恢复哈希均匹配。隔离测试还覆盖第二项安装失败、重试、冲突及过期预览。玩家在按钮修订版确认新外形、约一秒后复位和重复按 E 生成鸡。日志确认带版本标识的脚本执行过，但逐次按键和回调日志没有一一对应。晴日检修站另验证新版安装后可退一版。[部署测试](../../../tests/p8-deploy-smoke.ts) · [试玩日志测试](../../../tests/p8-playtest-log.ts)
