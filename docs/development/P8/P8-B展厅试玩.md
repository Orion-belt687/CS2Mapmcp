# P8-B 展厅试玩

本轮使用 A1 已验证的标牌地图，入口文字为 `P8-A1 / LIGHT HALL / mwkchtfl`。脚本候选在激活时输出 `[p8b:mwkchtfl] activated`，按钮回调输出同一脚本短码和 `Entities.Spawn` 返回的数量。源图和登记脚本可以继续编辑。

| 标识 | 本轮登记值 |
| --- | --- |
| 项目 / 地图 | `mcp_lab / p7b_light_hall` |
| 地图构建 | `33a1ae3d-3179-4959-86df-a9c0c2fb7dcc` |
| 脚本候选 / 构建 | `fc9a4e0d-88b9-494a-bf7a-a7617994a9ea` / `ef5c21c2-cad1-4b34-9ab6-26d7beed140f` |
| 部署 / P4 会话 | `3d894459-15f2-462b-805f-a45752ccdad7` / `02ca5e97-5f36-42d5-9e7e-d529badac441` |
| 加载名 / 本轮边界 | `mcp_created/p7b_light_hall/p7b_light_hall` / `P8B_RUN_MWKEIDAR` |

## 验收方法

使用 `debug_launch` 登记展厅会话。由试玩者加载上述地图，读标牌，在控制台输出本轮一次性编号，面向按钮按一次 E，记录是否看到新增的鸡。再次加载需要新的试玩编号。退出 CS2/Workshop 后用 `debug_archive` 归档，再按会话、日志 ID 和下列参数调用 `log_analyze`。

```json
{"projectId":"mcp_lab","sessionId":"02ca5e97-5f36-42d5-9e7e-d529badac441","logId":"console","playtest":{"boundary":"P8B_RUN_MWKEIDAR","scriptVersion":"mwkchtfl"}}
```

分析返回边界与事件的原始行号、读到的脚本短码及回调数量。完整输出标记之前的回调不计入本轮，下一个试玩编号结束本轮范围。边界缺失、重复、版本不符、多次回调和返回零分别记录。玩家看见的标牌与鸡来自人工反馈。定向回归使用历史成功行、错版脚本和跨轮次回调。[测试样例](../../../tests/p8-playtest-log.ts)

## 现场记录

用户报告通过 Hammer Run 进入展厅，看到地面黑字含 P8 和斜线，按 E 后亲眼看到新增小鸡。完整标牌末尾八个小写字母为 `mwkchtfl`，用户未逐字辨认。退出后已归档 P4 会话，`console.log` 为 89,946 字节，SHA-256 为 `DB22F5E653D3E2EFF0C3EDAAAA61477AD528511FDD9A91427BF470972F6EFA85`。

| 归档行 | 实测 |
| --- | --- |
| 592–593 | 普通 map 命令两次返回 invalid map name。 |
| 619–621、660、694、738 | Hammer 请求用 mcp_lab 加载展厅，随后引擎挂载 addon，服务端和客户端报告同一展厅。后续本地试玩沿用此次成功的 Hammer 入口。 |
| 690–693 | JS 源文件与已装脚本的依赖 CRC 不同，AssetSystem 按需重新编译 p7c_chicken.js。 |
| 822–823 | 04:05:58 的 cs_script 回调打印 `[p7c] SpawnChicken returned 1`，同秒记录按钮 p7c_button 被按下。 |

退出后 game addon 的展厅 VPK 仍匹配 A1 部署哈希，脚本哈希为 `4BA90DFCB9EC96F62594F454686A558EE81B76CCE4C008CB475B252D267D4BF7`，与部署前脚本一致。本轮归档未出现一次性编号或 P8-B 脚本短码，正式分析结果是 `boundary_missing`。玩家可见效果通过，回调数量为 1；预期地图与脚本版本组合待复测。复测应先让 Workshop 可见的脚本源码与试玩产物匹配，并用脚本本身输出本轮专用编号，再由用户进图。
