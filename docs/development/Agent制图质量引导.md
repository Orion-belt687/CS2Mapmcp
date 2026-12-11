# 制图检查手册

## 先做能走通的白模

- 从区域用途、地坪、出入口和主路线开始，先做一组典型房间、门窗或楼梯，再扩展到全图。
- 以实际站立面为标高。未旋转的盒体中，墙中心 Z 等于地坪 Z 加半墙高，地板中心 Z 等于地坪 Z 减半厚度。组内参数使用组的局部坐标。
- 楼梯根据上下平台高差和可用长度确定尺寸，复读 `foot`、`landing`、`totalRun`、`totalRise`。窗口预留墙边余量，区分通行净宽、视线和窗台高度。约 72 Hammer 单位的站姿预览仅作比例参照。
- 白模通过后，再加材质、灯光、交互和陈设。布局调整优先只查询受影响对象，保存候选身份以便复验。[P6](P6/README.md) · [P9](P9/README.md)

## 用结构概览定位

先用 `map_summary` 取快照，再用 `map_overview` 查看同一源图或候选，查看候选时两次都传同一个 `candidatePlanId`。可以用世界坐标 `area` 限定 XY，用 `zRange` 分层，必要时启用 `allEntities`。工具输出 SVG 俯视图与世界坐标 JSON，通常位于 `.local/overview/<reportId>/`。

跨报告用快照、对象 UUID 和实例路径定位。SVG 标签只在该报告内有效。虚线框是近似包围盒，原点不是模型外形。出现 `truncated` 时缩小范围再查。碰撞、攀爬、视线、光照和实际通行要在 Hammer 或游戏里看。[概览实现](../../src/MapAdapter/MapOverview.cs)

## 联合场景的经验

| 场景 | 可沿用的经验 |
| --- | --- |
| 水池与喷泉 | 用 `create_water_surface` 生成浅水，另用 `place_fountain_jet` 放粒子。编译和资源复读通过，喷水方向与落点仍要进图观察。 |
| 檐沟、落水管和扶手 | 确认资产套件、端点及坡度。转角共享立柱，直管用支持的过渡件。包体可复读模型与接点，外观接缝另验。 |
| 钢梯与窗套 | 钢梯可用 Train 原生模型配攀爬刷体。窗套预览需要扣除边框，按实际窗洞核对净尺寸。 |
| 跨图门禁 | 同项目内选齐门、按钮、移动刷、脚本和依赖。过期快照、漏选引用或名称冲突会拒绝生成候选。 |

已用过的原生素材包括 `models/generic/trimkit_01/trimkit_01_railing_generic.vsmart` 的直栏杆和 `models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart` 的直檐沟。屋瓦可从 `models/generic/roof_shingles_01/roof_shingles_generic_01.vsmart` 核对。选材先查本机资产及控件，记录准确路径。

街景曾完成 Valve 编译和包体复读，覆盖原生钢梯、斜扶手、焊接楼梯与门禁开关 I/O。各版游戏验收范围随候选变化。需要重跑时以当前 Steam 源图和可用资源为准。[街景实验入口](../../scripts/experiments/streetscape-demo.mjs) · [完整检修站验收](晴日检修站-终验记录.md)
