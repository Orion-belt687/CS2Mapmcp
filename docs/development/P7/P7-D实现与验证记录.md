# P7-D 首批环境编辑实现与验证

2026-11-18：D1a/D1b 首批工具已实现，项目构建、MCP schema 检查、真实 VMAP 副本候选及隔离写回恢复通过。Hammer 另存、Valve 地图编译和游戏视觉效果尚未验收。后续执行见 [功能验证手册](P7-D功能验证手册.md)，范围来源见 [规划](P7-D基础环境与天空灯光规划.md)。

## 已实现范围

| 实体 | 创建 | 更新及边界 |
| --- | --- | --- |
| `env_sky` | 是 | 天空材质、颜色、亮度、禁用状态、朝向 |
| `light_environment` | 是 | 太阳方向、颜色、亮度、直射模式、天空名称引用及 IBL 强度、天空色与强度 |
| `env_gradient_fog` | 是 | 距离雾、高度雾、颜色、强度、不透明度、渐变指数、过渡时间、`farz` |
| `env_cubemap_fog` | 是 | 天空实体或材质来源、距离、高度、不透明度、模糊参数 |
| `post_processing_volume` | 是，必须传 `size` | 全局标志、后处理资源、曝光区间、适应速度、过渡时间；当前更新不改变体积形状 |
| `env_combined_light_probe_volume` | 是 | 局部边界、探针密度、室内外优先级、体素与填充开关；不生成烘焙资源 |
| `light_omni2` | `lumens/range/color` 可选，省略亮度时为 600 lm | 用 `settings` 更新色强、范围、启用状态及直射模式；单位限制为流明 |

准确字段、类型、默认值及首版编辑上下限来自共享 [EnvironmentFields.json](../../../src/MapAdapter/EnvironmentFields.json)，通过 `map_entity_catalog` 返回。数值范围是本项目的编辑策略，不代表引擎全部合法范围。位置与角度在操作顶层，字段在 `settings`；颜色使用三个 0–255 整数，布尔使用 JSON 布尔值。创建须显式提供 `settings`，允许空对象使用默认值。

复用 `map_find_entities`、`map_get_entity` 查询，复用 `map_plan_edit` → `map_apply_edit` 生成候选，以及既有写回、恢复接口；无需新增一组环境专用工具。支持组合计划和先前步骤的实体别名。对象仍限定为 world 直属实体。

`asset_search.kind` 增加 `postprocessing`，搜索 `.vpost_c` 并返回逻辑 `.vpost` 名称。计划记录显式选用的天空材质、后处理资源及创建默认材质的身份；apply/commit 再次核对。资源存在和身份一致不证明其着色器类型适合天空，也不证明完整依赖可编译。

## 校验与原图兼容

创建或更换天空名称引用时，要求名称唯一且对象是 `env_sky`；组合计划先建天空再建引用者。创建全局曝光体积或显式设置 `master=true` 时拒绝另一个现存 master。雾距离、曝光和探针边界的部分更新与原字段合并校验。`farz` 接受 `-1` 或正数，`0` 拒绝；远裁剪与雾浓度独立。

原图存在名为 `sky` 的天空和两个同名组合探针，也存在不符合首版升序策略的高度雾区间。无关字段更新保留这些历史值，不强制修复。只有本次修改相应引用、模式、区间或开关时才执行关联校验。这是兼容策略，不是对既有引用或视觉效果有效性的认证。其余未知属性、引用和网格按原有候选流程保留。

暂未实现 D2 的 `fog_volume`、独立探针/反射体积、玩家可见度、3D 天空、`light_rect`/`light_barn` 编辑；没有自动推导天空 HDR 光强、自动烘焙、自动调整全图曝光或修改 `.vpost` 内容。

## 本轮实测

执行命令：

```powershell
npm.cmd run build
node tests/tool-schema-smoke.mjs
node tests/p7d-environment.mjs --transactions
```

构建为 0 警告、0 错误；schema smoke 返回 48 个工具，向量、RGB 和有序组合校验通过。环境测试通过正式 MCP stdio 客户端执行，对真实 `mcp_lab` 的 `.local` 副本操作，覆盖：

- 修改原生天空、太阳、天空雾、后处理体积和组合探针，生成候选。
- 组合创建六类环境对象和旧点灯，按别名更新雾与点灯，复读新增字段和后处理体积网格。
- 后处理资源搜索、候选重试、资源缺失与资源变更拦截。
- 非法区间、无效远裁剪、缺失天空引用、重复 master、部分更新与已有字段冲突的拒绝。
- 隔离源图写回、恢复后哈希一致，真实原图哈希不变。

报告：`.local/p7d/test-5rLdiA/test-report.json`。统计的编辑/查询调用为 26 次，另有目录和资源搜索。计划 ID 为 `c74b3210-3a00-4898-9674-c4098053c7aa`。

基准 SHA-256：`E0FE9A99C91B47FB693D9624780E967F6CED2764ECDD7DAE54356CAA01CFC1B4`。

候选 SHA-256：`90BDCC664870225751B7407D8B3D9909B8A4C56DCC4B6C288CA95B1B6FDEFA34`。

测试脚本使用内容为说明文字的 `.vmat_c`、`.vpost_c` 文件验证资源身份，不是 Valve 可加载资源。因此该测试候选不能用来验收编译和画面；视觉测试必须从真实项目重新规划候选并选用真实资源。

## 实现入口

- [环境 schema 和目录](../../../src/mcp-server/environment.ts)、[共享字段校验](../../../src/MapAdapter/EnvironmentFields.cs)。
- [资源发现](../../../src/mcp-server/model-assets.ts)、[编辑计划资源绑定](../../../src/mcp-server/connection-edits.ts)。
- 创建、更新、体积几何分别复用 `PointCreation`、`PointFields`、`BoxGeometry`；已有 P9 几何修改保留。
- [可重复回归脚本](../../../tests/p7d-environment.mjs)。

## 球形灯的生成默认值（2026-12-05）

晴日检修站中，用户将 600 lm 球形灯移离顶棚后，反馈实机接近正常灯光效果。通用 `light_omni2` 创建在省略 `lumens` 时改用 600 lm，目录和适配器从同一份字段定义读取该值。创建时仍显式传入 `origin`。布置吸顶灯时，按顶棚底面、灯罩位置和台面照度在实际场景中确定光源高度。[晴日检修站记录](../晴日检修站-终验记录.md)

P7-D 定向回归复读省略 `lumens` 的候选，核对目录、600 lm 实际写入、默认范围 256 和坐标。显式亮度和既有更新调用继续通过原测试。
