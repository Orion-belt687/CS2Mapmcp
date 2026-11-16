# P5-E 模型按钮人工验收

直接打开 Steam 的 mcp_lab 源图。在 (448,448,50) 选择 lab_demo_head，核对 solid=6、parentname=lab_demo_press、useLocalOffset=0。按钮 lab_demo_press 位于 (448,440,50)，运动方向为 0 90 0，速度 12，Lip 12，wait 1.5。其 OnPressed 连接 lab_script.RunScriptInput("LabA")。

在 Hammer 中编译并运行当前图。靠近按钮，按一次使用键，观察按钮头随动、停留约 1.5 秒再复位。贴近按钮头检查碰撞是否跟随，控制台过滤 LabA 核对一次按压对应一次回调。复位后再按一次，应可重复触发。此处记录的是验收步骤，运行结果由操作者填写。

现有 map_plan_edit 的 update_entity 接受 func_button 的 spawnflags、movedir、speed、lip、wait 和 prop_dynamic 的 solid、parentButtonId、origin、angles。parentButtonId 选取 world 直属、有唯一名称且自身无父级的按钮，按样本保留地图摆放位置。创建按钮也可提供上述运动字段。
