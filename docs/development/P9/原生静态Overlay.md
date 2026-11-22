# 原生静态 Overlay 候选

`map_edit_catalog` 的 `place_static_overlay` 位于 `compose.steps[].operation`。该操作创建 world 直属 `CMapStaticOverlay`，材质从项目登记的资源来源查找并绑定哈希；它不改变墙面原有材质。尺寸和投影深度范围为 1–8192，坐标为 local。示例：

```json
{"type":"compose","steps":[{"alias":"graffiti","operation":{"type":"place_static_overlay","coordinateSpace":"local","origin":[0,0,64],"angles":[0,0,0],"width":128,"height":128,"projectionFar":64,"material":"materials/de_dust/hr_dust/hr_dust_overlay_sign_02.vmat"}}]}
```

`origin` 为投影体原点，`angles` 为 pitch、yaw、roll。参考本机 Valve `content/csgo/maps/editor/toolscene_lighting_de_dust_day.vmap` 的两个静态覆盖贴图，生成的矩形位于 local +Z 方向 `projectionFar / 2`；宽、高沿 local X、Y。将预期受面置于该中间平面附近，再调整角度和深度。图案方向、背面剔除、与目标表面的实际投影效果需要在 Hammer 和游戏中确认；材质存在不代表适合 Overlay。`alias` 对应候选返回的对象 UUID，可用于后续查询或删除。

本机 Valve 样本包含 `meshData`、`projectionTargets`、`projectionFar`、`projectionMode` 等字段；当前实现采用单矩形、完整 0–1 UV、默认投影目标和不投背面。候选保存后执行完整语义复读；源图不受修改。模型中样本坐标关系为推断，实际渲染、Hammer 另存及游戏表现仍待验证。

本机资源目录还找到 `materials/decals/bombsite_a.vmat`、`materials/decals/bombsite_b.vmat` 和 `materials/de_mirage/graffiti/graffiti006_decal.vmat`；这些名称仅证明资源存在，未验证实际外观或 Overlay 兼容性。铁窗图案需要另行确认合适的贴花材质或提供自定义材质，不能根据普通窗户材质名称推断。
通过公开 MCP 在一份隔离候选上创建灰泥墙并放置 Train 涂鸦。复读确认墙面仍引用原灰泥材质，`map_geometry_catalog` 的 `spatial.kind="overlay"` 能按位置返回贴图 UUID、材质和矩形边界。该样例尚待游戏画面确认。[回放脚本](../../../tests/static-overlay-smoke.mjs)
