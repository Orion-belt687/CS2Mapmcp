# 从游戏栈帧追到 TypeScript 源码

仓库测试中有一行游戏日志 `at init (maps/scripts/main.js:1:7)`。工具把它关联到 `material/main.ts:1:1`。为什么列号从 7 变成 1？打包后的位置属于生成的 JS。source map 记录的是生成代码片段与源码片段的对应位置，这份样本只登记了第一段的起点。[日志、产物和映射样本](../../tests/p4-mcp-smoke.ts)

## 用两行 JS 手算一次映射

样本产物第一行是 `throw new Error("fixture");`，第二行是 `no_mapping_here();`。它的 v3 map 只有一个来源 `../src/main.ts` 和一段 `mappings: 'AAAA'`。在这份最小样本里，这段表示生成文件第一行的列偏移 0 对应第一个源文件的行偏移 0、列偏移 0。后续列没有更细的记录。

| 跟读位置 | 代码实际做的事 |
| --- | --- |
| 测试中的 `logPath`、`mapSource` 和 `path` | 分别标识日志报告的游戏路径、map 记录的源文件名、本机登记的材料路径。三者可以不同，靠登记关系对应 |
| `log-profile.ts` 的 `readPinned` | 按登记读取产物、map 和源码，核对字节哈希。如果 map 内嵌了源码，还比对它和本地文本 |
| `map.findEntry(candidate.line - 1, candidate.column - 1)` | 日志从 1 计数，查表从 0 计数。所以第一行第 7 列查的是 (0, 6)，命中同一行里从列 0 开始的片段 |
| `sourceMappings.push` | 把源码偏移转回从 1 计数的行列，并报告 `source_map_segment_start` 精度。这个例子得到源码 1:1 |

打开实现时先搜索 `map.findEntry`，向前读路径与越界检查，再向后读返回值里的 `precision` 和 `resolution`。前者说明定位有多细，后者说明能确认哪一版材料。即使三份本地文件吻合，历史会话实际加载的版本仍要用运行证据核对。[映射实现](../../src/mcp-server/log-profile.ts)

## 练习：让同一份 map 回答两个问题

先遮住测试里 `const mapped` 后面的断言。预测同一份 map 遇到 `main.js:2:2` 时返回什么，再看实现中 `entry.generatedLine !== candidate.line - 1` 的条件。查表有可能找到上一行的段，但第二行没有自己的映射，因此事件保留，源码候选数组为空。要定位这行，需要一份覆盖它的 map。

再看 `profileId: 'stale'` 的样本。它把登记的产物哈希改成全零。比较两次结果：第二行缺映射时，本地材料仍可验证；哈希不符时，整个 bundle 返回 `LOG_ARTIFACT_CHANGED`，第一行也失去源码候选。第一种缺口要补映射覆盖，第二种要找回同一次构建的材料。[正例与失败断言](../../tests/p4-mcp-smoke.ts)

在已准备本机依赖的工程里，执行 `npm.cmd run build:ts`、`npm.cmd run test:p4` 可复现整组 P4 样例。应用到 MG_HACHIMI 时，先取得同一次 Rollup 构建的产物、map 和 TS 源码，再用已归档日志定位。[项目运行说明](../../README.md) · [P4-A 实现与验证](../development/P4/P4-A离线日志分析与调试MCP实现记录.md)
