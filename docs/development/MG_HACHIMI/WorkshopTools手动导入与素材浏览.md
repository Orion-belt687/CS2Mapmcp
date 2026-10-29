# Workshop Tools 手动导入与素材浏览

日期：2026-10-29。目的：让用户人工编辑地图并检查作者素材。本轮助手未复制、覆盖或编译 Steam addon。

## 导入为独立 addon

本机现有 `content/csgo_addons/mg_hachimi` 只见 `maps`、`postprocess`、`soundevents`、`sounds`，不是仓库源码的完整目录副本。推荐另建 `mg_hachimi_debug`，保留已有目录供比较。

1. 从 Steam 启动 Counter-Strike 2 Workshop Tools；没有启动选项时，检查 CS2 属性 → DLC 中的 Workshop Tools。
2. 在 addon 管理窗口创建 `mg_hachimi_debug`。
3. 从 `C:\AProgramminglang\Sourse\MG_HACHIMI\mg_hachimi` 复制 `maps`、`materials`、`models`、`particles`、`postprocess`、`scripts`、`soundevents`、`sounds`、`tool_scripts`、`cfg` 目录，以及 `package.json`、`tsconfig.json`、`rollup.config.js`，放入下方目录。`.git` 和 `node_modules` 不必复制。

```text
C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\content\csgo_addons\mg_hachimi_debug
```

最终路径应为 `mg_hachimi_debug\maps\mg_hachimi.vmap`；不要多套一层 `mg_hachimi`。复制需保留模型下的 fbx、动画及材质源依赖。

4. 选择该 addon 并启动工具，打开 Hammer，用 File → Open 选择该 `maps/mg_hachimi.vmap`。
5. 保存时确认路径仍在新 addon 下。后续反馈应说明编辑的是 `mg_hachimi_debug`，便于与原仓库和旧游玩版本区分。

`.vmap` 位于 addon 的 `content/.../maps`，通过 Workshop Tools 的 Hammer 打开；参考 [Source 2 Viewer 官方工具文档](https://s2v.app/ValveResourceFormat/guides/exporting-maps.html)。已有源码不需要反编译 VPK。

## 素材浏览顺序

在 Asset Browser 按下面名称搜索，双击打开对应编辑器或预览；如提供 addon 筛选，选择 `mg_hachimi_debug`。

| 功能 | 搜索对象 | 先观察什么 |
| --- | --- | --- |
| 选曲滑动栏 | `song_selection_panel.vmdl`、同名 `.vanmgrph` | 模型是否加载，`Progress` 参数能否驱动动画 |
| 电视封面 | `song_monitor_01.vmdl`、`materials/covers` | 模型是否显示，切换不同材质组是否换封面 |
| 音符 | `maodie_target.vmdl`、`maodie_target_head.vmdl`、`maodie_target_bullet_blocker.vmdl` | 模型与 `target` attachment 是否存在，本体动画能否预览 |
| 音符运动 | `maodie_target.vanmgrph` | `Position`、`IsUp` 参数与动画是否正常 |
| 公共控制 | `maodie_animgraph_control.vpulse` | 能否打开，是否出现节点或函数失效提示 |
| 台面按钮 | 在 Hammer 点选实际按钮 | 记录 targetname、输出事件、目标和参数；不要仅凭外观推断是哪一个 |

预览可能触发单个资源的自动编译；这不等同于完整地图编译。报错时记录第一条错误与资源名，不需要重复编译整个地图。

源码放入 `content` 后，实际游玩还需要对应 `game/csgo_addons/mg_hachimi_debug` 的编译产物与运行配置。尤其 `exec _m_0` 使用的 cfg 需在游戏可搜索的 addon 路径可用；只把 cfg 放入 content 并不证明运行时能找到。此处先完成编辑导入，后续部署按固定目标另行处理。
