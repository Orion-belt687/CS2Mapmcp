# P7-B 模板建图与灯光展厅

## 项目新增能力

`project_inspect` 列出已配置的模板与可查询地图。`map_plan_create` 接受 `projectId`、`templateId`、新 `mapId`，将指定版本的 VMAP 复制为临时候选，检查 binary 9 / vmap 40、模板快照和 DMX 图，返回继承的实体统计、源文件、隔离输出、VPK 路径与加载名。新地图保留模板对象 UUID 和内部引用。[建图实现](../../../src/mcp-server/map-creation.ts) · [VMAP 检查](../../../src/MapAdapter/MapQueries.cs)

`map_create_from_template` 接受 `projectId`、新 `mapId`、`planId`。开启工程写入后，把源图和 `.mcp-map.json` 放入同一个临时目录，在同卷完成目录改名。地图 ID 或目标目录已占用时拒绝创建。同一份成功计划可重复查询发布结果。中断后用原计划重试；未发布的 `.pending-*` 目录不参与登记。[工具注册](../../../src/mcp-server/server.ts) · [持久登记](../../../src/mcp-server/map-registry.ts)

每次查询从 addon 的 `maps/mcp_created/<mapId>/` 读取登记，与原配置的 `maps` 合并。新进程可直接通过新 ID 调用 `map_summary`、实体查询和 P5/P6 编辑接口。工程内已登记源图的模板配置示例如下。模板源图若被重新保存，应核对新版本后更新固定快照。[工程配置](../../../src/mcp-server/config.ts)

```json
{
  "mapTemplates": [{
    "templateId": "mcp_lab_base",
    "mapId": "mcp_lab",
    "snapshotId": "E0FE9A99C91B47FB693D9624780E967F6CED2764ECDD7DAE54356CAA01CFC1B4",
    "description": "当前 mcp_lab 完整布局、已有玩法和 P7-A 油桶"
  }]
}
```

## 本机验收图

本次用现有 `mcp_lab` 全图作模板。继承了原有出生点、大房间、按钮、脚本引用、音景、全局光及两只 P7-A 油桶；依赖沿用同一 addon 和游戏资源包。地图历史版本有 Hammer、游戏与编译记录，当前固定快照的证据是结构复读。新图使用独立 `mapId=p7b_light_hall`。[模板历史记录](../P0/P0实现与实验记录.md)

在 `mcp_lab` addon 的 Hammer 中打开 `maps/mcp_created/p7b_light_hall/p7b_light_hall.vmap`。CT 初始朝向约为 +Y。穿过场地进入北侧大房间，入口和展台都在原有音景示例附近。以下坐标为世界直属对象的原点。

| 新增内容 | 位置和设置 |
| --- | --- |
| 入口地面文字 | `p7b_sign`，坐标 `(512,1088,2)`，文字 `P7-B   /   LIGHT HALL` |
| 左展台 | 中心 `(352,1216,8)`，尺寸 `80×80×16`；上放静态模型 `steel_drum_barrel_01a` |
| 右展台 | 中心 `(672,1216,8)`，尺寸相同；上放静态模型 `steel_drum_barrel_01b` |
| 暖光 | `p7b_warm`，`light_omni2`，坐标 `(352,1216,152)`，RGB `255,174,96` |
| 冷光 | `p7b_cool`，`light_omni2`，坐标 `(672,1216,152)`，RGB `112,187,255` |

两灯均设为 2800 流明、范围 400。模板有 78 个实体，新图复读为 83 个实体，另有两个新增世界网格。用户可在 Hammer 中按灯名定位，在游戏里检查进门时文字是否清楚、两个桶是否立在台面上、左右光色是否能区分。

## 实施记录

建图计划 `89396f7e-9ff5-43ce-9542-423d1ab2bf37`；陈设编辑计划 `cb21bd49-ce9e-49cb-9a7a-7d8a680bcee9`。重启 MCP 后查询成功；重复规划相同地图 ID 返回 `MAP_EXISTS`。工程构建通过。陈设前的模板副本在 `.local/p2/edits/cb21bd49-ce9e-49cb-9a7a-7d8a680bcee9/commit-backup.vmap`。

Valve VPK 编译完成，26 项编译成功、0 项失败。日志位于建图计划的 `build/compile-vpk.log`。隔离产物 `build/csgo_addons/mcp_lab/maps/mcp_created/p7b_light_hall/p7b_light_hall.vpk` 已复制到 CS2 安装目录的 `game/csgo_addons/mcp_lab/maps/mcp_created/p7b_light_hall/p7b_light_hall.vpk`（15,889,421 字节）。在已挂载 mcp_lab 的 Workshop Tools 会话执行 `map mcp_created/p7b_light_hall/p7b_light_hall`。画面、灯色与通行效果待用户验收。
