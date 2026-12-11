# Manbo 音效的部署与试听

在 `mcp_lab` 的 `mcp_created/mcp_manbo_audio/mcp_manbo_audio` 试听图中，真实编译和安装了地图 VPK、试听脚本、声音事件库与录音四项资源。恢复测试验证了原文件字节恢复和本轮新增文件移除。部署功能提交为 `9e64ec9`。[P8 部署](P8/README.md)

## 配置声音

用 `asset_search(kind: "soundevent_bank")` 查声音事件库，再用 `sound_list_events` 找实体引用的事件名。背景音选声景，有明确位置的循环或提示音选 `point_soundevent`，移动门可填 `func_movelinear` 的 `startSound` 和 `stopSound`。自制声音先编译录音，再编译引用该录音的事件库。车库曾以此验证室内外声景、按钮和门的声音。[实体与接线](P5/README.md)

## 听不到自定义声音时

1. 核对 addon 和会话，确认录音、事件库、编译资源及脚本实际在目标 addon。回执 `readyToLoad: true` 表示安装成功。
2. 在 Workshop Tools 打开 addon 和地图，在 Asset Browser 试听录音。对声音事件库执行 **Recompile / Full → Reload**，在 Sound Event Picker 搜索并试听事件，再进图确认。
3. 使用同一个 `point_soundevent`，对照内置 `Buttons.snd8` 与自定义事件。脚本回调日志只代表发出了请求，不等同于声音已播放。

实测冷启动时只听到内置按钮，自定义事件也未出现在 Picker。手工执行两步刷新后，Picker 出现自定义事件，用户听到四路对照声音。两步同时执行，单独哪一步产生效果尚未区分。重启后现象仍会复现。

显式调用 `Instance.Precache` 加载 `.vsndevts` 的实验被本机 API 拒绝，目前没有验收通过的自动刷新入口。重新打包、修改 KV3 数值类型或读取事件库数据，都不能单独证明运行时已经注册。用于重做实验时，声音源码和事件库需位于同一 addon 的可编辑内容路径。
