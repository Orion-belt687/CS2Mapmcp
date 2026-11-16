# P6-A 空间查询实现记录

2026-11-16。三个现有只读 MCP 工具均可传入 `spatial`。省略该字段沿用原有结果。一次调用使用同一次 VMAP 读取产生的快照。

| 入口 | 带 spatial 的结果 |
| --- | --- |
| `map_find_entities` | 按摆放分页，保留原有 `className`、`targetName` 精确筛选。 |
| `map_get_entity` | 仍要求源实体 UUID 和快照，在实体属性旁返回 `spatial` 页。同一实体可有多个实例摆放。 |
| `map_geometry_catalog` | 返回空间对象页。`spatial.kind` 可选 `mesh`、`group`、`instance`、`unsupported`。材质目录仍通过省略 `spatial` 查询。 |

例如，下面是查询距指定点一个 Hammer 单位以内网格的参数。区域筛选使用 `spatial.area.min`、`spatial.area.max` 两个三维坐标。区域相交和点到世界轴对齐包围盒的最短距离都包含边界，两种条件可叠加。

```json
{
  "projectId": "mcp_lab",
  "mapId": "mcp_lab",
  "spatial": { "kind": "mesh", "near": { "center": [735, 720, 96], "radius": 1 } },
  "limit": 20
}
```

`objects` 中的 `objectId` 对应源节点，`instancePath` 从外到内标识摆放。`parentId` 是源编辑器层级的直接父级，`parentName` 单列玩法属性。`local` 保留源字段；`world.matrix` 是按行展开的 4×4 矩阵，以行向量右乘，`world.origin` 可直接读取。组内网格已按地图坐标保存。展开实例时先消去源组枢轴，再应用实例变换。作为模板的源组仅在实际摆放处计入。

网格边界取自变换后的顶点，组、实例和刷实体使用成员边界并集，点实体使用原点。首版支持 world 直属组作为同图实例目标。缺少顶点、外部实例、无法解析的变换或模型资源边界时返回原因；带空间条件时，无法判定的所选类型另计入 `unknownCount`，最多附五条 `unknownExamples`。无位置筛选时可分页查看这些对象。遍历从 `root.world.children` 开始，孤立 DMX 元素不计入摆放结果。

每页 1–50 条，默认 20。按源图 children 顺序深度优先遍历，先输出成员再输出组。下一页传回 `nextCursor` 并保留条件和页长；地图变化会返回 `MAP_CHANGED`。单次展开限制为 20 万次节点访问，超限返回 `SPATIAL_LIMIT`。

## 定向验证

标准构建通过。复用 P5 旋转组的双实例候选 `.local/p2/edits/f43dea5f-8625-4bf9-a8ee-1306df8c8525/candidate.vmap`，通过 MCP stdio 调用三个入口。区域查询以每页一条读到同一组的两个不同实例路径；`func_button` 筛选及 UUID 详情均读到按钮原点 `[448,500,64]`。对同一样本修正正交旋转精度后，定向复核网格中心 `[768,720,96]` 与世界边界 `[736,704,92]` 至 `[800,736,100]`，上例刚好触及左侧面并命中。以上为只读结构验证，实际运行时碰撞及通行性留给游戏观察。
