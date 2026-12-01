using System.Globalization;
using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record PointIds(Guid Entity, Guid Properties, Guid Plugs, Guid Pin)
{
    internal Guid[] All() => [Entity, Properties, Plugs, Pin];
}
internal sealed record PointPlan(int SchemaVersion, string SnapshotId, JsonElement Operation, Guid WorldId,
    PointIds Ids, int NodeId, string ReferenceId, int RandomSeed,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] MeshIdentity? Mesh = null);

internal static class PointCreation
{
    private static void Require(bool condition, string code, string message)
    {
        if (!condition) throw new QueryException(code, message);
    }

    internal static Element World(MapDocument doc)
    {
        var root = doc.Data.Root;
        if (root is not { Stub: false, ClassName: "CMapRootElement" } || !root.TryGetValue("world", out var w)
            || w is not Element { Stub: false, ClassName: "CMapWorld" } world
            || !world.TryGetValue("children", out var children) || children is not ElementArray)
            throw new QueryException("HIERARCHY_NOT_SUPPORTED", "需要实际 root.world 的 children 元素数组。");
        return world;
    }

    private static Vector3 Scales(JsonElement operation)
    {
        if (operation.TryGetProperty("scale", out var uniform))
        {
            var scale = uniform.GetSingle();
            Require(operation.GetProperty("className").GetString() == "prop_dynamic" && scale is >= 0.125f and <= 8f,
                "INVALID_ARGUMENT", "仅动态模型支持 1/8–8 的均匀缩放。");
            return new Vector3(scale);
        }
        if (operation.GetProperty("type").GetString() != "place_kit_model") return Vector3.One;
        var scales = PointFields.Vector(operation.GetProperty("scales"));
        Require(operation.GetProperty("className").GetString() == "prop_static" &&
            new[] { scales.X, scales.Y, scales.Z }.Count(value => value != 1) <= 1 &&
            Math.Min(scales.X, Math.Min(scales.Y, scales.Z)) >= 1f / 32 && Math.Max(scales.X, Math.Max(scales.Y, scales.Z)) <= 1,
            "INVALID_ARGUMENT", "套件静态模型最多允许沿一个轴缩短，比例须在 1/32–1。");
        return scales;
    }

    private static (JsonElement Operation, Element World) Context(MapDocument doc, JsonElement input)
    {
        ConnectionEdits.ValidateDocument(doc, input);
        var op = input.GetProperty("operation").Clone();
        var cls = op.GetProperty("className").GetString()!;
        var legacy = op.GetProperty("type").GetString() == "create_point_entity";
        var named = op.TryGetProperty("targetName", out var name);
        var target = named ? name.GetString() : null;
        Require(op.GetProperty("coordinateSpace").GetString() == "local" && (!legacy || cls == "point_script" && named)
            && (!named || target is { Length: > 0 and <= 128 } && Regex.IsMatch(target, @"\A[A-Za-z0-9_-]+\z")),
            "INVALID_ARGUMENT", "实体类、名称或坐标空间无效。");
        PointFields.Vector(op.GetProperty("origin"));
        _ = Scales(op);
        if (!legacy)
        {
            PointFields.Properties(op, cls, true);
            EnvironmentFields.Validate(doc, op, cls, null);
            SoundEntityFields.ValidateReferences(doc, op, cls, target);
            if (op.TryGetProperty("angles", out var angles)) PointFields.Angles(angles);
        }
        var world = World(doc);
        bool shared = op.TryGetProperty("allowSharedName", out var flag);
        Require(!shared || cls == "prop_physics_multiplayer" && named && flag.ValueKind == JsonValueKind.True,
            "INVALID_ARGUMENT", "同名组仅支持具名物理道具。");
        if (!named) return (op, world);
        foreach (var e in MapQueries.Entities(doc))
        {
            var p = MapQueries.Properties(e);
            if (p is { Stub: false } && p.TryGetValue("targetname", out var n)
                && string.Equals(n as string, target, StringComparison.OrdinalIgnoreCase)
                && !(shared && p.TryGetValue("classname", out var oldClass) && Equals(oldClass, cls)))
                throw new QueryException("NAME_CONFLICT", "目标名称已被地图实体使用。");
        }
        return (op, world);
    }

    internal static int NextNodeId(MapDocument doc)
    {
        var max = 0;
        foreach (var e in doc.Data.AllElements.Where(e => !e.Stub))
        {
            if (e.TryGetValue("nodeID", out var n))
            {
                if (n is not int id) throw new QueryException("NODE_ID_UNSUPPORTED", "已有 nodeID 类型未知。");
                max = Math.Max(max, id);
            }
            if (e.ClassName == "CDmeNodeInstanceData" && int.TryParse(e.Name, out int indexed)) max = Math.Max(max, indexed);
        }
        Require(max < int.MaxValue, "ID_EXHAUSTED", "没有可分配的 nodeID。");
        return max + 1;
    }

    internal static HashSet<ulong> ReservedReferences(MapDocument doc)
    {
        var reserved = new HashSet<ulong> { 0 };
        void Collect(AttributeList attrs)
        {
            foreach (var a in attrs)
                if (a.Value is ulong n) reserved.Add(n);
                else if (a.Value is IEnumerable<ulong> values) reserved.UnionWith(values);
        }
        Collect(doc.Data.PrefixAttributes);
        foreach (var e in doc.Data.AllElements.Where(e => !e.Stub)) Collect(e);
        return reserved;
    }

    internal static PointPlan Plan(MapDocument doc, JsonElement input)
    {
        var (op, world) = Context(doc, input);
        var used = doc.Data.AllElements.Select(e => e.ID).ToHashSet();
        used.Add(doc.Data.PrefixElementId);
        Guid Fresh() { Guid id; do id = Guid.NewGuid(); while (!used.Add(id)); return id; }
        var refs = ReservedReferences(doc);
        string FreshReference()
        {
            ulong value;
            do value = BitConverter.ToUInt64(RandomNumberGenerator.GetBytes(8)); while (!refs.Add(value));
            return value.ToString(CultureInfo.InvariantCulture);
        }
        var node = NextNodeId(doc);
        MeshIdentity? mesh = null;
        if (Version(op) == 7)
        {
            Require(node < int.MaxValue, "ID_EXHAUSTED", "无法分配网格 nodeID。");
            mesh = new(Enumerable.Range(0, BoxGeometry.ElementCount).Select(_ => Fresh()).ToArray(), node + 1, FreshReference());
        }
        return new(Version(op), doc.FileHash, op, world.ID, new(Fresh(), Fresh(), Fresh(), Fresh()), node,
            FreshReference(), RandomNumberGenerator.GetInt32(int.MaxValue), mesh);
    }

    private static int Version(JsonElement op) => op.GetProperty("type").GetString() == "create_point_entity" ? 3
        : PointFields.IsProp(op.GetProperty("className").GetString()) ? 6 : BoxGeometry.Supports(op.GetProperty("className").GetString()) ? 7 : 4;

    internal static PointPlan Apply(MapDocument doc, JsonElement input)
    {
        var (op, world) = Context(doc, input);
        var plan = input.Deserialize<PointPlan>(JsonFiles.Options) ?? throw new QueryException("PLAN_INVALID", "缺少创建计划。");
        Require(plan.SchemaVersion == Version(op) && plan.WorldId == world.ID && plan.NodeId == NextNodeId(doc)
            && plan.Ids is not null && plan.RandomSeed >= 0, "PLAN_INVALID", "计划与 world 或 nodeID 分配不符。");
        var reserved = ReservedReferences(doc);
        Require((plan.Mesh is not null) == (plan.SchemaVersion == 7), "PLAN_INVALID", "体积网格清单不符。");
        if (plan.Mesh is { } mesh)
        {
            Require(mesh.Ids?.Length == BoxGeometry.ElementCount && mesh.NodeId > plan.NodeId && mesh.NodeId == plan.NodeId + 1
                && ulong.TryParse(mesh.ReferenceId, NumberStyles.None, CultureInfo.InvariantCulture, out var meshRef)
                && reserved.Add(meshRef), "PLAN_INVALID", "体积网格标识不符。");
        }
        var ids = plan.Ids!.All().Concat(plan.Mesh?.Ids ?? []).ToHashSet();
        Require(ids.Count == 4 + (plan.Mesh?.Ids.Length ?? 0) && !ids.Contains(Guid.Empty) && !ids.Contains(doc.Data.PrefixElementId)
            && !doc.Data.AllElements.Any(e => ids.Contains(e.ID)), "ID_CONFLICT", "新 UUID 与已有元素冲突。");
        Require(ulong.TryParse(plan.ReferenceId, NumberStyles.None, CultureInfo.InvariantCulture, out var reference)
            && !reserved.Contains(reference), "ID_CONFLICT", "新 referenceID 无效或冲突。");

        // Field types and defaults from mcp_lab's Hammer-created lab_script.
        Element Make(Guid id, string cls, string name = "") => new(doc.Data, name, id, cls);
        var props = Make(plan.Ids.Properties, "EditGameClassProps");
        var cls = op.GetProperty("className").GetString()!;
        props["classname"] = cls;
        // light_environment has no Targetname base in the SDK FGD. Do not
        // emit an unused empty key for unnamed environment lights.
        if (cls is not ("prop_static" or "cs_minimap_boundary") &&
            (cls != "light_environment" || op.TryGetProperty("targetName", out _)))
            props["targetname"] = op.TryGetProperty("targetName", out var name) ? name.GetString()! : "";
        if (cls == "point_script") props["cs_script"] = "";
        else foreach (var (key, value) in PointFields.Properties(op, cls, true)) props[key] = value;
        var plugs = Make(plan.Ids.Plugs, "DmePlugList");
        plugs["names"] = new StringArray();
        plugs["dataTypes"] = new IntArray();
        plugs["plugTypes"] = new IntArray();
        plugs["descriptions"] = new StringArray();
        var pin = Make(plan.Ids.Pin, "DmElement", "transformPin");
        pin["referenceName"] = "";
        pin["targetReferenceID"] = 0UL;
        pin["offsetOrigin"] = Vector3.Zero;
        pin["offsetAngles"] = new QAngle();
        pin["pinAngles"] = true;
        pin["twoWay"] = false;
        var e = Make(plan.Ids.Entity, "CMapEntity");
        e["nodeID"] = plan.NodeId;
        e["referenceID"] = reference;
        e["children"] = new ElementArray();
        e["variableTargetKeys"] = new StringArray();
        e["variableNames"] = new StringArray();
        e["relayPlugData"] = plugs;
        e["connectionsData"] = new ElementArray();
        e["entity_properties"] = props;
        e["hitNormal"] = Vector3.UnitZ;
        e["isProceduralEntity"] = false;
        e["origin"] = PointFields.Vector(op.GetProperty("origin"));
        e["angles"] = op.TryGetProperty("angles", out var angles) ? PointFields.Angles(angles) : new QAngle();
        e["scales"] = Scales(op);
        e["transformLocked"] = false;
        e["transformPin"] = pin;
        e["force_hidden"] = false;
        e["editorOnly"] = false;
        e["customVisGroup"] = "";
        e["randomSeed"] = plan.RandomSeed;
        if (plan.Mesh is not null) e.GetArray<Element>("children")!.Add(BoxGeometry.Create(doc, plan));
        world.GetArray<Element>("children")!.Add(e);
        return plan;
    }

    internal static void VerifyDifference(PointPlan plan, SemanticSnapshot before, SemanticDifference difference)
    {
        VerifyAppend(plan.WorldId, [plan.Ids.Entity], plan.Ids.All().Concat(plan.Mesh?.Ids ?? []), before, difference);
    }

    internal static void VerifyAppend(Guid parent, IEnumerable<Guid> roots, IEnumerable<Guid> addedIds, SemanticSnapshot before, SemanticDifference difference)
    {
        var ids = addedIds.Select(id => id.ToString()).ToHashSet();
        var worldPath = JsonSerializer.Serialize(new[] { "element", parent.ToString(), "attribute", "children" });
        var oldArray = System.Text.Json.Nodes.JsonNode.Parse(before.Fields[worldPath])!;
        foreach (var root in roots)
            oldArray["value"]!.AsArray().Add(new System.Text.Json.Nodes.JsonObject { ["type"] = typeof(Element).FullName, ["value"] = root.ToString() });
        var added = new HashSet<string>();
        bool appended = false;
        foreach (var change in difference.Changes)
        {
            if (change.Path == worldPath && change.After == oldArray.ToJsonString()) { appended = true; continue; }
            var parts = JsonSerializer.Deserialize<string[]>(change.Path)!;
            Require(parts.Length >= 3 && parts[0] == "element" && ids.Contains(parts[1])
                && change.Before is null && change.After is not null, "UNEXPECTED_DIFF", "创建改变了计划外的元素或字段。");
            added.Add(parts[1]);
        }
        Require(appended && added.SetEquals(ids), "UNEXPECTED_DIFF", "新增元素或 world 子级顺序不符。");
    }
}
