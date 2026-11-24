import { Console, Entities, Instance } from "cs_script/point_script";

const gateName = "p9c_garage_gate";
const moverName = "p9c_garage_mover";
const blockerName = "p9c_garage_blocker";
const finishName = "p9c_garage_finish";
const tag = "[p9c/garage-rollup-native-v2]";
let phase = "ready";
let cycle = 0;
/** @type {Map<string, { entity: import("cs_script/point_script").Entity, connection: number }>} */
const bindings = new Map();

/** @param {string} name @param {string} className */
function find(name, className) {
    const [entity, duplicate] = Entities.FindByName(name);
    if (!entity?.IsValid() || duplicate || entity.GetClassName() !== className) {
        Console.Log(tag + " lookup failed: " + name);
        return undefined;
    }
    return entity;
}

/**
 * @param {import("cs_script/point_script").Entity} entity
 * @param {string} output
 * @param {Parameters<typeof Entities.ConnectOutput>[0]["callback"]} callback
 */
function bind(entity, output, callback) {
    const previous = bindings.get(output);
    if (previous?.entity === entity) return true;
    if (previous?.entity.IsValid()) Entities.DisconnectOutput(previous.connection);
    bindings.delete(output);
    const connection = Entities.ConnectOutput({ target: entity, output, callback });
    if (connection === undefined) {
        Console.Log(tag + " output connection unavailable: " + output);
        return false;
    }
    bindings.set(output, { entity, connection });
    return true;
}

function device() {
    const gate = find(gateName, "prop_dynamic");
    const mover = find(moverName, "func_movelinear");
    const blocker = find(blockerName, "func_brush");
    if (!gate || !mover || !blocker) return undefined;
    if (gate.GetParent()?.GetEntityName() !== moverName) {
        Console.Log(tag + " gate parent mismatch");
        return undefined;
    }
    return { gate, mover, blocker };
}

function reset() {
    phase = "ready";
    const pair = device();
    if (!pair) return;
    const { gate, mover, blocker } = pair;
    blocker.FireInput({ input: "Disable" });
    const closed = bind(mover, "OnFullyClosed", () => {
        if (phase !== "closing" || !gate.IsValid() || !blocker.IsValid()) return;
        blocker.FireInput({ input: "Enable" });
        phase = "closed";
        Console.Log(tag + " closed; cycle=" + cycle + "; z=" + gate.GetAbsOrigin().z);
    });
    const opened = bind(mover, "OnFullyOpen", () => {
        if (phase !== "opening" || !gate.IsValid()) return;
        phase = "reopened";
        Console.Log(tag + " opened; cycle=" + cycle + "; z=" + gate.GetAbsOrigin().z);
    });
    mover.FireInput({ input: "Open" });
    if (closed && opened) Console.Log(tag + " ready: requested open");

    const finish = find(finishName, "trigger_multiple");
    if (finish) bind(finish, "OnStartTouch", ({ activator }) => {
        if (phase !== "reopened" || !activator?.IsValid()) return;
        phase = "ready";
        Console.Log(tag + " finish reached; cycle=" + cycle);
    });
}

/** @param {boolean} close */
function move(close) {
    const pair = device();
    if (!pair || !bindings.has("OnFullyClosed") || !bindings.has("OnFullyOpen")) return;
    if (close) cycle += 1;
    phase = close ? "closing" : "opening";
    pair.blocker.FireInput({ input: "Disable" });
    Console.Log(tag + (close ? " close requested" : " open requested") + "; cycle=" + cycle +
        "; z=" + pair.gate.GetAbsOrigin().z);
    pair.mover.FireInput({ input: close ? "Close" : "Open" });
}

Instance.OnActivate(reset);
Instance.OnRoundStart(reset);

Instance.OnScriptInput("CloseGarageGate", () => {
    if (phase !== "closed" && phase !== "closing") move(true);
});

Instance.OnScriptInput("OpenGarageGate", () => {
    if (phase === "closed" || phase === "closing") move(false);
});
