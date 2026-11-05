# 文档导航

按用途分类；当前共 29 个 MCP 工具，最新范围见 [P4-A 实现记录](development/P4/P4-A离线日志分析与调试MCP实现记录.md)。下方日期条目保留当时状态，历史方案不作为当前能力清单。

| 目录 | 内容 |
| --- | --- |
| [development/planning](development/planning/CS2地图编辑MCP总体规划.md) | 当前总体规划 |
| [development/P0](development/P0/P0实现与实验记录.md) | DMX 读取、往返与基础验收 |
| [development/P1](development/P1/P1实现与验证记录.md) | 只读 MCP 接入 |
| [development/P2](development/P2/P2-B实现与验证记录.md) | 候选修改、提交与恢复 |
| [development/P3](development/P3/P3-D实现与能力示例.md) | 脚本检查、API 快照、实体与资源关联 |
| [development/P4](development/P4/P4-A离线日志分析与调试MCP实现记录.md) | 调试会话、归档与有限离线日志分析 |
| [development/MG_HACHIMI](development/MG_HACHIMI/README.md) | 地图实践、问题审阅、手动导入 |
| [development/archive](development/archive/CS2地图编辑MCP总体规划-v0.1历史.md) | 被新版替代的总体规划 |
| [learning](learning/MCP技术详解与CS2项目实践.md) | 教程与代码学习 |

2026-10-31：16 份开发文档按阶段/用途移入子目录，原有学习资料与地图专题保持各自目录；同步更新仓库内 Markdown 链接。运行证据、临时检查脚本和产物仍保存在 `.local/`，API 历史 `.local/p3/api/` 未清理。

2026-11-01：新增 [CS2 日志与只读 MCP 学习文档](learning/CS2日志与只读MCP.md)；P4-A 离线日志实现计划并入 [总体规划 v0.3](development/planning/CS2地图编辑MCP总体规划.md) §5.4，当前尚未实现。

2026-11-02：[P3-C/D 补全记录](development/P3/P3-C与P3-D补全实现记录.md)记录 18 个工具、有限结构差异/工程影响及动画参数链；[P2-C、Git 与日志采集决策](development/planning/P2-C与Git及日志采集设计决策.md)仅为设计。总体规划已同步为 v0.4，P4-A 尚未实现。

2026-11-02：[P2-C 文本候选实现与验证记录](development/P2/P2-C文本候选实现与验证记录.md)，当前 22 个工具；单文件候选/提交/恢复首版已交付，真实工程文本写入默认关闭。

2026-11-02：[独立调试入口与日志归档](development/P4/独立调试入口与日志归档实现记录.md)已提供本地 CLI，P4-A 分析器尚未实现。参数传递、日志落盘及错误日志归档通过；正常工具界面因 NVIDIA 初始化错误待验收。

2026-11-03：[P4-A 离线日志分析与调试 MCP](development/P4/P4-A离线日志分析与调试MCP实现记录.md)已交付有限范围，当前 29 个工具；启动/归档 CLI 保留。安装根来自本机配置或环境变量，默认模板不包含本机安装位置；深度 source map/阶段关联及 P4-B 仍待实现。

2026-11-04：P4-A3 增加登记阶段标记、P3-D 配置关联和哈希校验 source map 源码候选，A1–A3 有限离线范围已补齐；工具仍为 29 个。当前契约与验收见同一 [P4-A 实现记录](development/P4/P4-A离线日志分析与调试MCP实现记录.md)，P4-B 尚未实现。

2026-11-04：[P4-B 固定构建](development/P4/P4-B受控构建实现与验证记录.md)已实现，当前 31 个工具；[剩余工作与验收清单](development/planning/剩余工作与验收清单-2026-11-04.md)区分功能缺口、真实验收和范围外扩展。
