import { Console, Entities, Instance } from "cs_script/point_script";

Instance.OnActivate(() => {
    Instance.Precache({ entities: ["chicken"] });
});

Instance.OnScriptInput("SpawnChicken", () => {
    const chickens = Entities.Spawn([{
        classname: "chicken",
        targetname: "p7c_spawned_chicken",
        origin: { x: 512, y: 1248, z: 12 }
    }]);
    Console.Log("[p7c] SpawnChicken returned " + chickens.length);
});
