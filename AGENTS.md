# 项目协作约定

- 默认用简体中文，保留代码、命令、路径和 API 原名。以当前任务的明确要求为准，保留用户已有修改。
- 先给结论和证据，区分实测、推断与待验证项。故障报告给出可点击的完整路径和相关行号；文件缺失时写明预期位置，复制或编译时列清来源与目标。
- 本文件只维护长期操作规则、路径和默认约定。阶段进度、实验数据、故障经过和验收结果写入 `docs/development/` 对应专题，教程放 `docs/learning/`。按需查阅[文档索引](docs/README.md)，移动文档时更新链接。
- 不主动调用 computer-use；遇到需要电脑操作的问题时先停下，询问用户是否可以协助，再根据用户答复继续。

## 路径与命令

- 项目根目录为 `C:\AProgramminglang\CS2Mapmcp`。使用 PowerShell 和 `npm.cmd`，含空格的路径加引号，文件操作优先用 `-LiteralPath`。
- CS2 根目录为 `C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive`。通过 Steam Workshop Tools 启动 Hammer；编译和转换工具在 `game\bin\win64\`。
- 默认测试图为 CS2 根目录下的 `content\csgo_addons\mcp_lab\maps\mcp_lab.vmap`。地图脚本 API 以 `content\csgo_addons\cs_script_demo\maps\scripts\` 中的本机声明和示例为准。
- MG_HACHIMI 源仓库为 `C:\AProgramminglang\Sourse\MG_HACHIMI\mg_hachimi`。操作前区分仓库源码、Steam addon 的 `content` 和游戏加载的 `game` 产物。
- 从项目根目录运行 `npm.cmd run build`。只改 TypeScript 时用 `npm.cmd run build:ts`。依赖按锁文件还原，工具参数查本机帮助或官方资料。启动、配置和定向测试见 [README](README.md)。

## 地图与 MCP 操作

- 工具实验默认使用 `projectId=mcp_lab`、`mapId=mcp_lab`。编辑已有作品时，按[地图协作 skill](.agents/skills/cs2-map-edit/SKILL.md)接续最近确认的快照，沿用作品的正式源图路径和试玩地图名。
- 修改 VMAP 前核对路径、快照和格式，保留完整 DMX 图、未知字段、引用与 ID。坐标按局部值处理。仅对支持的 binary 9 / vmap 40 生成候选，拒写含 null 项的元素数组。
- 先复读候选并检查语义差异。替换源图前备份，复核源图和候选哈希并确认 Hammer 编辑状态。按任务分别记录结构、Hammer 另存、编译和游戏验证结果。
- MCP 的 `stdout` 仅用于协议，日志走 `stderr`。校验子进程参数、路径、退出码和超时，按 UTF-8 读取输出。区分 Node.js 与游戏脚本的运行环境。

## 验证与提交

- 只做与改动直接相关的最小验证，失败后按日志定向排查。纯文档改动只检查内容、结构和链接。已知环境信息按需复用，遇到缺失、冲突或版本变化再核查。
- 测试源样例放 `tests/`，本机配置放 `config/*.local.json`，候选、备份、日志和构建产物放 `.local/`。清理实验产物时保留 `.local/p3/api/` 的历史快照。提交共享配置模板和锁文件，排除本机配置、凭据和实验产物。
- 每轮代码改动（含代码与文档混改）验证后，说明提交范围、验证结果和拟用提交信息，主动请求一次批准；已获授权就直接提交。纯文档改动只在用户明确要求时提交。提交前核对暂存差异，仅包含本轮授权内容。
