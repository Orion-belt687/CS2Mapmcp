# 项目协作规则

- 默认用简体中文，代码、路径、命令和 API 保留原名。保留用户已有改动。结论先行，区分实测、推断和待验证。故障给出文件路径和行号，复制或编译注明来源与目标。
- 不主动用 computer-use。需要操作 GUI 时先请用户协助。
- 项目根目录为 `C:\AProgramminglang\CS2Mapmcp`。用 PowerShell、`npm.cmd` 和带引号的路径，文件操作优先 `-LiteralPath`。
- CS2 安装在 `C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive`，从 Workshop Tools 启动 Hammer。SDK 编译工具在 `game\bin\win64`。默认测试用 `mcp_lab/mcp_lab`，脚本声明以本机 `cs_script_demo/maps/scripts` 为准。
- MG_HACHIMI 独立源码在 `C:\AProgramminglang\Sourse\MG_HACHIMI\mg_hachimi`。操作前区分源码仓库、Steam `content` 与游戏 `game` 产物。
- 改 VMAP 前核对路径、快照和格式。只给 binary 9 / vmap 40 生成候选，保留完整 DMX 图、未知字段、引用和 ID，拒写含 null 项的元素数组。坐标按操作约定使用局部值。已有作品按[地图编辑技能](.agents/skills/cs2-map-edit/SKILL.md)接续。
- 候选先复读、比较语义差异。正式写回前备份、复核源图和候选哈希，检查 Hammer 状态。分别记录结构、Hammer 另存、编译和游戏验收。
- MCP 的 stdout 只用于协议，日志走 stderr。校验子进程参数、路径、退出码和超时，按 UTF-8 读取。区分 Node.js 和游戏脚本环境。
- 依赖按锁文件还原。完整构建用 `npm.cmd run build`，仅改 TypeScript 用 `npm.cmd run build:ts`。只做相关验证，纯文档查内容、结构和链接。[启动与验证](README.md)
- 测试源样例放 `tests/`，本机配置放 `config/*.local.json`，本机产物放 `.local/`。保留 `.local/p3/api/` 历史快照。Git 提交共享配置和锁文件，排除凭据、本机配置和产物。
- 验证后列出代码改动的提交范围、验证和拟用提交信息，请求一次批准。已经授权就直接提交。纯文档只在用户明确要求时提交。提交前核对暂存差异。
- 长期规则留在此页，技术记录进 `docs/development/`，教程进 `docs/learning/`。移动或合并文档时更新链接。[文档索引](docs/README.md)
