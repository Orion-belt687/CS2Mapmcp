# P0 · VMAP 读写基础

P0 验证了适配器可以读出完整 DMX 图、保存独立副本、重读并比较。后续地图编辑和写回都使用这套底层能力。

## 保存规则

- 地图写入范围是 `binary 9 / vmap 40`。保存前检查图结构，含 `null` 槽位的元素数组直接拒绝，因为依赖库会在往返时丢弃这些槽位。
- 保留完整图、未知属性、引用关系和数组顺序。语义比较覆盖根引用、元素身份、前缀、属性类型和值；浮点数按位比较，颜色按 RGBA 通道检查。文件头与语义差异分别验证。
- 生成独立副本后重读，再核对语义差异和原图 SHA-256。Hammer 验收时用新文件名打开、另存和重新打开副本。

## 实测与复现

早期 `mcp_lab` 样本有 761 个 DMX 元素和 69 个实体，16,013 项语义比较零差异，源图哈希一致。往返副本字节长度不同，但语义一致。用户在 Hammer 打开并另存成功。副本未在 P0 另行编译或运行。

在仓库根目录按项目说明还原依赖，然后用以下命令检查。`roundtrip` 需要先准备 `config/p0.local.json`，指向测试图和独立产物位置。

```powershell
./scripts/experiments/p0.ps1 self-test
./scripts/experiments/p0.ps1 roundtrip -ConfigPath config/p0.local.json
```

实现入口为 [MapDocument.cs](../../../src/MapAdapter/MapDocument.cs)、[SemanticSnapshot.cs](../../../src/MapAdapter/SemanticSnapshot.cs) 和 [P0Experiment.cs](../../../src/MapAdapter/P0Experiment.cs)。读取工具见 [P1](../P1/README.md)。
