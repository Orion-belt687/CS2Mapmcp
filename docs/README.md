# 文档导航

| 想解决的问题 | 从哪里开始 |
| --- | --- |
| 当前有哪些 MCP 工具，agent 能独立完成哪些地图工作？ | [2026-11-20 能力审查](development/MCP能力审查-2026-11-20.md)，含 51 个入口、已知缺陷、样例边界和验收证据 |
| 怎样安装、启动、配置和调用当前工具？ | [项目 README](../README.md) |
| 想顺着代码学 MCP、候选检查和日志定位？ | [学习路线](learning/README.md)，按已有基础选择一课 |
| 想查某项功能如何设计、实际实现到哪一步？ | [开发文档逐篇索引](development/README.md)，设计和验收分列 |
| agent 自行创建、编辑地图的后续路线是什么？ | [自主地图创作路线与阶段划分](development/planning/Agent自主地图创作路线与阶段划分.md)，确定 P5 收尾与 P6–P9 的目标和验收 |
| P5 准备做什么？ | [官方实体节点规划](development/planning/P5地图实体与连接编辑规划.md)，覆盖节点发现、属性、创建与 I/O |
| 如何沿直线放檐沟、栏杆或防撞柱？ | [A9 通用 SmartProp](development/P9/P9-A9通用SmartProp实现记录.md)，含通用接口、旧调用兼容和联合验收 |
| 如何铺屋瓦、沿路径布防鸟刺或在三维空间接管？ | `smartprop_extract` 生成资产草稿、`smartprop_infer_ports` 推算接口，`kit_route` 展开已登记栏杆与管件。验证记录见 [A9 第二阶段](development/P9/P9-A9通用SmartProp实现记录.md#第二阶段验收)。 |
| P9 如何扩展形体、复用资源并完成可玩地图？ | [P9 开发设计](development/P9/README.md)，包含分批范围与本地试玩验收 |
| 如何验证天空、光照、雾和视距编辑？ | [P7-D 功能验证手册](development/P7/P7-D功能验证手册.md)，含自动回归、MCP 调用及 Hammer/游戏判据 |
| 模型、动画等想法记在哪里？ | [未来可能实现功能](development/planning/未来可能实现功能.md)，集中维护未排期方向 |
| 要排查 MG_HACHIMI 的部署或脚本问题？ | [地图专题索引](development/MG_HACHIMI/README.md)，按故障、复现和版本选文档 |

项目协作规则见 [AGENTS.md](../AGENTS.md)。实验副本、日志与完整报告按各验收记录给出的路径存放在 `.local/`。
