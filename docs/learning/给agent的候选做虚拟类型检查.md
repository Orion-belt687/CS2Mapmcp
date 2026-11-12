# 给 agent 的候选做虚拟类型检查

测试工程只有两个文件。入口 `a.ts` 导入 `b.ts` 的 `value`，后者写着 `export const value: number = 1`。agent 提出把右边换成字符串 `"wrong"`。我们希望 TypeScript 指出类型错误，同时让使用者打开磁盘上的 `b.ts` 时仍看到原来的 `1`。这个测试把两件事都写成了断言。[测试工程与客户端](../../tests/candidate-workflows-smoke.ts)

## 从工具请求跟到文件读取

1. 在测试里搜索 `badCheck`。客户端传给 `text_check_candidates` 的是工程 ID 和候选计划 ID。服务用这些 ID 读取基准和候选，再核对文件身份。这样检查报告能指向一份可以再次审阅的具体改动。[候选读取与 checkCandidates](../../src/mcp-server/candidate-workflows.ts)
2. 搜索 `const overlays`。每项装着原路径、替换文本、候选哈希和基准哈希。worker 先核对磁盘基准，再调用 `host.overlay`。这样 `a.ts` 原有的相对导入仍会解析到同一路径，编译器读到的内容却来自候选。这层按路径替换编译器输入的机制就是这里的虚拟覆盖。[worker 的覆盖入口](../../src/mcp-server/script-project-worker.ts) · [ProjectFS.overlay](../../src/mcp-server/script-project-fs.ts)
3. 回到 `checkCandidates`，找 `CANDIDATE_OUTSIDE_CLOSURE`。编译器从入口出发沿导入关系找文件，这组文件就是本次依赖闭包。即使某个文件位于同一源码目录，它也可能没被入口引用。服务逐个核对候选是否出现在覆盖清单里，缺一个就报告 `incomplete`。[覆盖检查](../../src/mcp-server/candidate-workflows.ts)

## agent 该读哪个结果字段

| 读到的字段 | 此时发生了什么 | 合理的下一步 |
| --- | --- | --- |
| `validation.static.verdict = errors_found` | 检查已运行，编译器在候选工程中报告错误 | 从诊断路径和行列回到候选，修改后再查 |
| `isError = true` 且错误码为 `TEXT_CHANGED` | 人或其他进程改了基准源文件，旧计划引用的版本已过期 | 重读源文件，按新快照再生成候选 |
| `validation.static.verdict = passed`，`gameplay = not_run` | 已检查的输入通过静态检查。游戏行为证据仍待采集 | 根据改动决定是否构建和入图 |

在测试客户端的 `call` 函数中，先看 MCP 的 `isError`，再从 `structuredContent` 取业务字段。试着把这两层判断合成一个成功标志，你会发现上表第一行和第三行无法区分。[服务返回结构](../../src/mcp-server/server.ts) · [客户端断言](../../tests/candidate-workflows-smoke.ts)

## 先预测，再找断言

读测试里的 `create()`。它把两个文件一起变为候选，一个改成 `value + 1`，另一个把数值从 1 改为 2。检查成功后，怎样证明检查器读的是**两个候选版本**？单看“零诊断”答不出来，因为原版也能通过。找 `checked.validation.static.inputs.some`，测试逐个匹配了候选哈希。再看错误样例之后对磁盘原文的两次比较，你就能分别回答“检查了什么”和“写回了什么”。

想再深一层，可以读 `if (input.buildId)`。即使两次都通过，服务也要比较候选集合、项目内捕获输入的相对路径和哈希，并重新核对产物，才会把静态与构建结论放进同一报告。这避免把昨天的绿色构建误算给今天的候选。[构建证据合并](../../src/mcp-server/candidate-workflows.ts)

本机依赖及 adapter 已按项目 README 准备好后，在项目根目录执行 `npm.cmd run build:ts`、`npm.cmd run test:workflows` 可运行该组样例。测试会在 `.local/closeout/` 创建隔离工程。[项目运行说明](../../README.md)
