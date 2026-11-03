# P3-D 实现与能力示例

首版记录：2026-10-31；2026-11-02 的句柄、modeldoc40 与有限动画链扩展见 [补全记录](P3-C与P3-D补全实现记录.md)，以下结果和未实现说明保留首版口径。已交付 P3-D 第一版：保存地图 I/O、脚本输入注册关联、字面量调用到 Pulse/材质组的关联，以及登记资源的入口、材质组、动画参数声明查询。当前服务共十七个工具。

本批实现了 [规划](P3-D关联检查现状与实施规划.md) 的受限静态子集。D1 已打通；D2 支持直接 EntFireAtName 调用与 Pulse 入口；D3 支持显式材质组调用与资源声明核对。对象句柄与跨模块数据流、Pulse 执行流程、自动从模型追踪整条动画链仍未实现，不能视为完整的 D3 跨文件语义分析。

## 接口与配置

构建命令 `npm.cmd run build`；更新后重启 MCP 服务。新增工具均只读，不运行目标代码或调用游戏构建工具。

| 工具 | 参数 | 返回 |
| --- | --- | --- |
| map_get_connections | projectId、mapId、snapshotId；可选 entityId、direction、limit、cursor | 保存连接、目标候选、原始属性、证据位置；默认 50/最多 100 条 |
| script_check_bindings | projectId、profileId；可选 entityId、limit、cursor | 回调注册、关联项、源文件位置、资源证据和未解析项；默认 50/最多 100 条 |
| asset_inspect_declarations | projectId、profileId、resourceId；可选 kind、name | 资源声明、引用清单及名称匹配结果 |

kind 可取 pulse_entry、material_group、animation_parameter。未给 name 时列出声明，不报告某个名字已匹配。读取仅限 profile 登记的 resourceId，不接受任意路径。

项目配置新增 analysisProfiles，登记 profileId、mapId、scriptProjectId、scriptEntityName、scriptAsset、resourceRoot 和 resources。MG_HACHIMI 已登记 main 地图与 main profile，脚本目标为 scriptent，配置将 maps/scripts/main.vjs 对应到 TS 工程 main；该映射不证明已构建产物或运行版本与源码一致。

登记资源 ID：pulse、monitor、song_panel、song_animation，完整路径见 [共享配置模板](../../../config/projects.hachimi.example.json)。project_inspect 可发现 profile 和资源 ID。源图写入保持关闭。

## 用实际结果理解各项能力

### 1. 查看按钮究竟连向哪里

先 map_summary 获取地图 snapshotId，再调用 map_get_connections，传入 projectId=mg_hachimi、mapId=main；可按实体 ID 查询 outgoing/incoming/both。

本次读取 27 条保存连接。green_num_plus 对应连接为：

```text
OnIn → scriptent → RunScriptInput("HachimiGreenNumPlus")
```

工具保留 delay、timesToFire 等原始带类型属性；float 仍采用 adapter 的十六进制语义表示。两条指向 s2ts-script 的连接标为 not_found_in_scope，保留参数 3、6，不据此判定整个选曲功能的根因。

targetType=7 的普通名称采用精确匹配，重名返回全部候选；通配符、特殊目标和其他目标类型为 unresolved。incoming 仅包含已解析目标，另返回全图未解析目标数量。prefab 与运行时创建对象没有展开。

### 2. 查地图输入是否存在对应的脚本注册

```json
{"projectId":"mg_hachimi","profileId":"main","limit":100}
```

传给 script_check_bindings，本次找到 11 个直接字面量 OnScriptInput 注册，11 条保存连接与回调成功关联。例如 HachimiGreenNumPlus 对应 scripts/src/button_actions.ts:155，结果同时包含地图连接元素 ID、目标实体 ID、源码注册位置和 configured_mapping 来源。

提取基于 P3-B 同一次捕获输入的 AST，接收者类型须追溯到本机 API 声明；仅同名方法不算已确认 API。注册名不是字面量时列为未解析。匹配回调不证明包含该注册的初始化函数已经运行，也不证明按钮事件曾触发。

### 3. 查脚本输入名是否存在于 Pulse

同一关联查询发现 4 处可解析的脚本到 Pulse 入口关系。例如 note.ts:23 的 EntFireAtName 调用指向 pulseent、输入 SetTarget；地图实体的 graph_def 引用 maodie_animgraph_control.vpulse，解析到第 52 行所在对象声明的公开 SetTarget 入口。

入口匹配只确认名称和目标链，动态 value 的实际值及入口执行行为仍未知。当前支持对象参数形式的 name/input/value，及直接字面量的位置参数形式。其他输入（例如普通实体 SetMessage）仅匹配目标，输入语义仍列为 unresolved。

### 4. 核对材质组和动画参数声明

对 asset_inspect_declarations 使用以下参数：

| resourceId | kind | name | 实际结果 |
| --- | --- | --- | --- |
| pulse | pulse_entry | SetSongItemProgress | 匹配 Pulse 第 162 行所在入口对象 |
| monitor | material_group | 0 | 匹配电视模型第 55 行所在材质组对象 |
| song_animation | animation_parameter | Progress | 匹配动画图第 101 行所在参数对象，类型 CFloatAnimParameter |

均同时传 projectId=mg_hachimi、profileId=main。资源行号指声明对象开始处，而非字段文本开始处。查询不存在名称返回 not_found_in_scope；无法解析格式返回 unsupported_format。

脚本通过字面量 EntFireAtName 向明确目标发送 SetMaterialGroup 且 value 为字面量时，可自动关联模型组名。组合样例已验证这一分支。MG_HACHIMI 通过对象句柄及曲目数据传递的组名目前不自动解析，用户可先查询模型中有哪些声明。动画参数当前提供登记资源的精确核对，不自动推导对象句柄到模型的完整关系。

模型同时返回 anim_graph_name 和材质 remaps.to 引用清单；这些引用尚未自动递归检查，不能把列表中的路径当作已验证可加载资源。

## 覆盖与实现边界

真实关联查询共 76 项：11 条脚本输入匹配、14 条其他保存 I/O 目标匹配、2 条保存 I/O 目标未找到、4 条 Pulse 入口匹配、13 项调用未解析、32 项目标可匹配但输入语义/参数未解析。P3-B 的 sha1-uint8array 类型依赖缺口也保留在 scriptCoverage 中，总覆盖为 partial。

结果的 resolved 表示该条静态关系已匹配，不是玩法通过。来源分别为 saved_map、source_static、resource_declaration 与 configured_mapping。结果绑定地图快照、源码输入摘要、配置摘要、资源哈希和规则版本；分页重新核对输入身份，变化时拒绝旧游标。未归属明确实体的动态调用仍可作为全工程覆盖缺口出现。

资源解析为受限文本 KV3 解析器：支持样例确认的 generic Pulse、modeldoc41、animgraph19 版本和相应字段结构；不依赖正则搜索声明、不执行资源内容。不支持编码、语法或结构损坏返回 unsupported_format。没有验证的外部挂载资源为 external_unverified；不解包 VPK、不读取任意游戏目录。

限制：地图最多 10000 实体/20000 连接并沿用 adapter 15 秒及 4 MiB 输出限制；脚本沿用 P3-B 30 秒及输入限制、额外最多 1000 个候选调用；每次关联最多 16 个资源，每个 1 MiB，KV3 深度 64、值节点 100000，每资源声明/引用合计最多 1000。输入超限拒绝，不生成部分“通过”结果。当前不含全请求统一截止时间或持久关系索引。

## 验证记录

按最小范围验证：初次 .NET 构建成功，TS 构建发现数组类型标注缺失，修正后通过。首轮 6 次真实 MCP 调用验证地图读取、脚本注册及三类资源声明。复核本机声明发现 EntFireAtName 使用 name 字段，修正提取后，以 2 次组合样例调用验证 Pulse 正例/反例、材质组正例/反例和动态目标，再进行 1 次真实关联查询取得最终结果；合计 9 次 MCP 调用，未重跑旧地图或 P3-B 全套测试。

- 首轮报告：`.local/p3/d-smoke/report.json`；其中关联项为修正前结果，不作为最终 Pulse 关联证据。
- 最终真实关联：`.local/p3/d-smoke/bindings-final.json`。
- 组合样例：`.local/p3/bindings-smoke-3qcJm2/report.json`；可用 `npm.cmd run test:p3d` 定向复现，需保留已登记的本机 MG_HACHIMI 源地图和资源。

本轮没有额外验证重名目标、恶意输入或进程终止分支；这些边界由现有约束及本次实现处理，不标为新增实测通过。没有修改 MG_HACHIMI 源码、地图或资源，没有构建游戏产物或验证游戏行为。

实现入口：[MapConnections.cs](../../../src/MapAdapter/MapConnections.cs)、[script-bindings.ts](../../../src/mcp-server/script-bindings.ts)、[resource-declarations.ts](../../../src/mcp-server/resource-declarations.ts)。后续应按真实需要补对象/数据流和模型到动画图追踪，继续以小批次交付。
