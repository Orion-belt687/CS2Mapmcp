# P7 新建地图、资源与环境

P7 让 agent 在已登记的 addon 内独立建图、选用资源，再设置天空、灯光与脚本。Steam 的 content addon 存源图，game addon 存编译产物。[项目配置样例](../../../config/projects.example.json)

## 先找资源，再创建地图

1. 在 `assetSources` 登记 VPK 索引或 addon，用 `asset_search` 按 `kind` 和路径片段查询。返回的 `.vmdl`、`.vmat` 等逻辑名与编译条目分别使用。创建时还要核对资源身份与适用实体类型。给新几何使用外部材质时，把逻辑名同时加入计划的 `selectedMaterials`。
2. 全新 addon 可用 [addon_create](../../../README.md#创建全新-addon) 生成起步图并自动登记工程。已有项目用 `project_inspect` 查可用预设或模板。调用 `map_plan_create`，传 `projectId`、独立 `mapId` 及 `presetId` 或旧式 `templateId`。预设可以选装脚本和轻雾。核对源图与预期编译路径，再用 `map_create_from_template` 发布。
3. 新图通常存于 `maps/mcp_created/<mapId>/`。登记随源图发布，新进程可以读取。使用预设时，从项目回执确认实际构建任务与部署目标。目标已存在或模板哈希变化时，应先检查来源。普通模板建图可能需要单独配置构建。[建图实现](../../../src/mcp-server/map-creation.ts)

## 脚本和环境

- `mapScriptEntries` 可登记新图 JS 入口。用 `text_create_candidate` 创建文件时传 `snapshotId="absent"` 和 `content`，再由 `text_check_candidates` 检查候选。真实构建、候选检查及游戏内回调分别验收。脚本连线见 [P5](../P5/README.md)。
- 环境编辑复用 `create_entity`、`update_entity` 与 `settings`。创建必须明确提供 `settings`，可传空对象使用默认值。位置和角度仍在操作顶层。字段类型和上下限从 `map_entity_catalog` 查询，颜色由三个 0–255 的整数组成。[共享字段](../../../src/MapAdapter/EnvironmentFields.json)
- 已覆盖天空、太阳、距离和高度雾、天空雾、曝光体积、组合探针及点灯。天空名称引用须唯一，曝光体积创建须有尺寸，重复 master 会被拒绝。`farz` 接受 `-1` 或正数。未修改的历史异常字段原样保留。探针编辑给出输入字段，烘焙由编译流程完成。
- `light_omni2` 省略亮度时为 600 lm，默认范围为 256。设吸顶灯时另外核对灯罩与实际光源位置。静态圆盘面光的开放字段以当前 `light_barn` 工具目录为准。

## 已验证的范围

2026-12-23 的 addon 创建回归覆盖独立目录、默认和自定义地图名、重启登记、路径冲突及起步图写回恢复。[定向测试](../../../tests/addon-creation-smoke.mjs)。本机 `cs_script_demo.vmap` 为 binary 9 / vmap 40，从它生成的起步候选经 Valve ResourceCompiler 编译为 4,681,524 字节的 VPK，退出码为 0，含未设置 lightmap resolution volume 的提示。Hammer 打开、另存和游戏体验待验证。

灯光展厅通过模板建图、地图注册、环境候选复读和 Valve 编译。刷鸡样例的脚本单独编译成功，接线静态解析到回调，人工复测见 [P8](../P8/README.md)。首批环境回归覆盖资源变更、非法值、隔离写回与恢复。Hammer 已打开并另存太阳亮度候选，独立复读核对关键字段，完整结构等价与该候选的全套游戏画面仍未验证。晴日检修站后续案例单列用户看到的效果。[环境定向测试](../../../tests/p7d-environment.mjs)
