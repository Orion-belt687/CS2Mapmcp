# 脚本入口

从仓库根目录执行脚本。下表按实际引用区分项目入口与地图实验。

| 脚本 | 类型 | 引用或用途 |
| --- | --- | --- |
| [build.ps1](build.ps1) | 开发构建 | `npm run build` 调用，生成 .NET 和 TypeScript 产物。 |
| [debug-session.ps1](debug-session.ps1) | 可选调试入口 | `npm run debug:preview` 调用，也可独立管理调试会话。 |
| [debug-processes.ps1](debug-processes.ps1) | 调试运行依赖 | Windows 进程驱动调用，用于识别 CS2 和 Workshop 会话。 |
| [compile-valve-staged.mjs](compile-valve-staged.mjs) | 可选地图构建入口 | 经审查的固定构建任务和 Valve 集成测试使用。任务输入可单独复制这个文件，脚本自身没有随附模块。 |
| [experiments/p0.ps1](experiments/p0.ps1) | P0 实验 | 底层读取、往返和适配器自测。 |
| [experiments/garage/](experiments/garage/) | P9 车库实验 | 逐版回放几何及门控，依赖本机样本或旧实验报告。门控的布置和 I/O 参数在 [gate-scene.mjs](experiments/garage/gate-scene.mjs)。 |
| [experiments/streetscape-demo.mjs](experiments/streetscape-demo.mjs) | 街景实验 | 负责基准、临时配置和 MCP 连接。[场景参数](experiments/streetscape/scene-steps.mjs)、[生成流程](experiments/streetscape/generate.mjs)、[旧图回放](experiments/streetscape/replay.mjs)及[复读检查](experiments/streetscape/verify.mjs)各有入口。 |

地图实验通常依赖已有 `.local` 结果或特定 CS2 文件版本。重放前按相应开发记录核对输入。默认测试使用 [tests/offline-smoke.mjs](../tests/offline-smoke.mjs) 与仓库夹具。
