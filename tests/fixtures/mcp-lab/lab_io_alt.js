import { Console, GameRules, Instance } from "cs_script/point_script";

Instance.OnActivate(() => {
    Console.SetConvar("bot_quota", 0);
    Console.ServerCommand("bot_kick");
    Console.SetConvar("mp_warmup_offline_enabled", true);
    Console.SetConvar("mp_warmup_online_enabled", true);
    Console.SetConvar("mp_warmup_pausetimer", 1);
    if (!GameRules.IsWarmupPeriod()) {
        GameRules.StartWarmup();
    }
});

Instance.OnScriptInput("LabA", () => Console.Log("[mcp_lab/P5-B] lab_button LabA"));
Instance.OnScriptInput("LabB", () => Console.Log("[mcp_lab/P5-B] lab_button LabB"));
