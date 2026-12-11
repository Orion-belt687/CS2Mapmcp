---
name: cs2-map-edit
description: 用 CS2 Map MCP 接续或创建 Hammer 地图，适用于候选编辑、隔离编译、试玩部署和玩家反馈后的修订。
---

# 编辑和接续地图

固定作品的项目 ID、地图 ID、正式 VMAP 路径和试玩名。版本用快照、候选计划和构建 ID 区分。接手旧图时以玩家验收记录和文件哈希确认起点，人工保存后先读新快照。

1. 用 `project_inspect` 核对登记。新图走 `map_plan_create` 和 `map_create_from_template`，应用前检查源图、预设和部署目标。
2. 用 `map_summary` 读快照，再查当前服务的 `map_edit_catalog`。对已发布候选查询传 `candidatePlanId`，继续编辑传 `baseCandidatePlanId` 和该候选快照。有关联的小改动可以按目录合批。
3. 应用计划后复读受影响对象和语义差异。拓扑改变后重新取面 ID 和拓扑哈希。低成本对照可用同一快照的分层概览。
4. 试玩时用登记任务构建选中的候选。单改独立资源时先判断能否只构建该资源。核对状态、依赖和 `deploy_preview`，用户授权且 CS2/Hammer 关闭后再安装到固定目标。用户负责进图检查。回退用 `deploy_restore`，普通试玩只支持最近一次。
5. 写回正式源图前用 `map_preview_commit` 审阅整条链，拿独立写回事务 ID。获得授权、关闭 CS2/Hammer 并核对根快照后提交。正式源图恢复用对应的 `map_restore_backup`，后续源图变化时停止并核对。

布置前从真实地坪定尺度，天空边界与玩家阻挡分开。先查模型和材质，再放物件和光源。换材质或 UV 与混合涂刷分别使用各自操作。按钮接线先核对脚本资源与已注册回调。出现 `SCRIPT_CHANGED` 就核对依赖并重新规划。

交接只记录下一轮读哪版、如何验证、哪些仍待玩家确认。区分结构复读、Hammer 另存、编译、安装和游戏体验。[制图练习](../../../docs/learning/README.md) · [候选与交付](../../../docs/development/MCP候选续编与构建.md)
