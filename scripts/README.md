# 脚本入口

从仓库根目录运行。日常用 `npm.cmd run build` 构建服务，`npm.cmd test` 跑离线测试。

| 文件 | 用途 |
| --- | --- |
| [build.ps1](build.ps1) | 编译 .NET 适配器和 TypeScript MCP 服务。 |
| [debug-session.ps1](debug-session.ps1)、[debug-processes.ps1](debug-processes.ps1) | 管理本机调试会话与 Windows 进程。 |
| [compile-valve-staged.mjs](compile-valve-staged.mjs) | 登记的 Valve 构建任务使用。创建隔离输入并回收本轮 Steam 暂存。 |
| [experiments/](experiments/) | P0、车库和街景实验脚本。部分依赖旧的本地验收数据，清理后须准备新输入才能回放。 |
