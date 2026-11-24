# CS2 Hammer 材质混合入门

本练习使用游戏自带材质，不需要制作新的材质资源。操作前将地图另存为练习副本；练习结束后可以保留未涂和涂刷两版，供比较数据使用。

## 认识混合

混合材质预先包含多个层。Blend Painting Tool 在网格的顶点或面角上记录权重，渲染时在这些数据之间插值。一个巨大的四边形只有少量可控制的位置，笔刷不一定能在墙根画出窄污渍；适当细分可以提供更多控制点。细分工具和涂刷范围以实际界面为准。参考 [CS2 Mapping Academy：Vertex Painting](https://www.youtube.com/watch?v=unR-hxKI-u4)。

## 在方盒上试画

1. 使用 Workshop Tools 打开 Hammer，打开车库地图并用 **Save As** 另存为练习地图，避免覆盖原图。
2. 在空白位置创建一个方盒。进入面选择，在 Asset Browser 的 Materials 中搜索 `hrts2_blend_stucco01-grime`，将 `materials/de_train/hr_train_s2/hrts2_blend_stucco01-grime.vmat` 应用到一个可见侧面。
3. 保存一次，例如 `blend_practice_unpainted.vmap`。记录下练习用的面，之后不要更改这个方盒的形状和材质，方便比较。
4. 选中该侧面，选择 **Blend Painting Tool**（笔刷工具），在工具设置中将 **Paint On** 设为 **Selected Faces**。在面上点击或拖动涂刷。如果面被限制了选择范围，确认选面仍然有效。见 [CS2KZ 的混合涂刷说明](https://docs.cs2kz.org/mapping/guide)。
5. 调整 **Radius**、**Strength** 和 **Hardness**，并尝试不同图层或通道；观察涂刷前后是否出现不同纹理。擦除、图层选择及各项工具位置可对照 [视频教程](https://www.youtube.com/watch?v=unR-hxKI-u4)：1:49 涂刷、2:08 擦除、2:21 半径、2:36 强度、2:49 硬度、3:02 通道选择。
6. 如果只出现整面缓慢变化，先另存保留未细分版本，然后尝试细分练习面，再画局部斑块；细分是否改变形状、影响相邻面，要在视图里检查。视频 0:54 起介绍何时细分。
7. 将涂刷结果另存为 `blend_practice_painted.vmap`。若希望用两版帮助分析数据，记录两个完整路径以及选用的图层；这是可选的，当前研究也可以使用 Valve 自带样本。

## 常见现象

- 笔刷没有变化：检查材质是否确实是 blend、目标面是否被选中、Paint On 范围、所选图层，以及画笔强度和半径。
- 大片一起变化：权重在可用顶点之间插值，增加局部网格密度后再试。
- 墙根污渍希望越往上越淡：在靠近底部的位置加更多权重，向上逐渐减少；地板与墙是不同面，需要分别观察过渡。
- 纹理拉伸或接缝：另行检查 UV 投影和材质尺度；混合权重本身不保证不同面之间纹理自动对齐。

## 进一步了解

对于使用 `csgo_environment_blend` 的模型，[Source 2 Wiki 的 Blender/ModelDoc 教程](https://www.source2.wiki/CommunityGuides/blender/blendMaterialsOnModels)介绍了面角颜色属性和各颜色通道对应的图层；它针对模型导出，Hammer 地图的保存结构仍应以 VMAP 实测为准。
