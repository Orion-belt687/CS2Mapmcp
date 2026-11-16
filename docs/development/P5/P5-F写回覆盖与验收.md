# P5-F 写回和恢复

map_commit_candidate 与 map_restore_backup 接受旧 CT 位移协议，以及 edits 目录 v1–v9 的计划。P5 各版本依次为改回调参数、换脚本、建脚本点、创建实体、更新实体、模型、体积、世界几何、连线组合。提交时校验计划摘要、操作、版本对应的报告身份、地图与候选哈希；资源相关计划另核对脚本或模型证据。恢复使用原事务备份。项目须启用 sourceWritesEnabled。

人工验收可用 mcp_lab 的 map_summary 获取当前快照，使用 map_plan_edit 将 lab_demo_press 的 wait 从 1.5 调到 2，map_apply_edit 生成候选，关闭 Hammer 和游戏。用 map_commit_candidate 传 planId、expectedSourceSnapshotId、candidateSnapshotId、editorClosed=true。重新查询按钮应为 2，再以写回后的快照调用 map_restore_backup；最终地图哈希应与开始一致。世界几何可用 create_world_box 重复同一流程。正式事务会生成恢复用备份。当前这次实验图直接写入不需要走恢复流程。

验证状态：本轮项目构建通过；v9 此前已有隔离副本写回恢复记录，v1–v8 新接入路径待人工验收。
