# P5 实体、脚本和地图接线

P5 将实体和 I/O 调整纳入候选流程。先读当前快照，照工具目录拼请求，再在候选里复读实体与连接。[地图工具注册](../../../src/mcp-server/tools/map-tools.ts)

## 怎么改

| 目标 | 入口与必要证据 |
| --- | --- |
| 改按钮传给脚本的参数 | 用 `map_get_connections` 读取来源实体 UUID、连接 UUID、旧参数和快照。在 `map_plan_edit` 传 `update_connection`、`oldParam`、`newParam` 和对应 `profileId`。首批边界是 `func_button.OnPressed → point_script.RunScriptInput`。 |
| 换现有脚本 | 用 `set_script_asset`，传实体 UUID、`oldAsset` 和 `newAsset`。`profileId` 选择新脚本。资源及直接字面量注册须匹配工程登记，预览会列出已保存入边与回调匹配结果。 |
| 新建实体并接线 | 先用 `map_entity_catalog` 查可建实体及字段，再用 `create_point_entity` 或 `create_entity`。`add_connection`、`remove_connection`、`retarget_connection` 分别新增、删除或改目标。固定三步组合仍可读，通用组合见 [P6](../P6/README.md)。 |
| 做有随动模型的按钮 | `func_button` 可设置运动方向、速度、Lip 和等待时间。用 `prop_dynamic` 的 `parentButtonId` 选择 world 直属且名称唯一的按钮。按样本复核父级、碰撞和实际复位。 |

名称必须可唯一解析。动态目标、通配连接和运行时生成的对象可能无法通过静态检查。候选报告保存操作、UUID 和语义差异。整链写回用 `map_preview_commit` 取得独立写回计划，之后才使用 `map_commit_candidate`。恢复用该写回事务的备份。[接线实现](../../../src/MapAdapter/WiringEdits.cs) · [候选流程](../P6/README.md)

## 已验证的范围

在隔离地图中，新增连接后从源和目标两端读到同一 UUID。改目标只产生一项差异，删除后端点恢复。组合候选通过 Valve 编译，25 项成功、0 项失败。该轮隔离源图写回与恢复的最终哈希一致。后来展厅的按钮回弹与重复触发实机结果单列在 [P8](../P8/README.md)。

客户端目录一度漏掉两项规划工具，原始 `tools/list` 仍返回它们。修复将公开坐标和 RGB 的元组改为定长数组，仍校验向量、范围及步骤顺序。目录兼容回归见 [tool-schema-smoke.mjs](../../../tests/tool-schema-smoke.mjs)。
