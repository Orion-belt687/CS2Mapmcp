using System.Globalization;
using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class PointFields
{
    internal const string WorldText = "point_worldtext";
    internal static bool IsSpawn(string? cls) => cls is "info_player_counterterrorist" or "info_player_terrorist";
    internal static bool IsProp(string? cls) => cls is "prop_static" or "prop_dynamic" or "prop_physics_multiplayer";
    private static QueryException Invalid(string field) => new("INVALID_ARGUMENT", $"无效的点实体字段：{field}。");

    internal static Vector3 Vector(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() != 3) throw Invalid("vector");
        var parts = value.EnumerateArray().Select(n => n.ValueKind == JsonValueKind.Number && n.TryGetSingle(out float f)
            && float.IsFinite(f) ? f : throw Invalid("vector")).ToArray();
        return new(parts[0], parts[1], parts[2]);
    }

    internal static QAngle Angles(JsonElement value)
    {
        var v = Vector(value);
        return new QAngle { Pitch = v.X, Yaw = v.Y, Roll = v.Z };
    }

    // Game class properties are strings, including fields presented as numbers in Hammer.
    internal static Dictionary<string, string> Properties(JsonElement op, string cls, bool creating)
    {
        if (creating && CommonEntityFields.Create(op, cls) is { } common) return common;
        if (creating && IsProp(cls))
        {
            if (!op.TryGetProperty("model", out var resource) || resource.GetString() is not { Length: <= 256 } model
                || !System.Text.RegularExpressions.Regex.IsMatch(model, @"\Amodels/(?:[a-z0-9_-]+/)*[a-z0-9_-]+\.vmdl\z"))
                throw Invalid("model");
            if (cls == "prop_static" && op.TryGetProperty("targetName", out _)) throw Invalid("targetName");
            var props = new Dictionary<string, string> { ["model"] = model, ["skin"] = "default" };
            if (cls != "prop_physics_multiplayer") props["solid"] = "6";
            if (cls != "prop_static") props["spawnflags"] = "0";
            if (cls == "prop_physics_multiplayer") props["physicsmode"] = "0";
            return props;
        }
        var fields = new Dictionary<string, string>();
        bool spawn = IsSpawn(cls);
        if (!spawn && cls != WorldText) throw Invalid("className");
        foreach (var p in op.EnumerateObject())
        {
            var v = p.Value;
            switch (p.Name)
            {
                case "type": case "className": case "coordinateSpace": case "origin": case "angles": break;
                case "targetName" when creating: case "entityId" when !creating: break;
                case "priority" when spawn && v.TryGetInt32(out int priority):
                    fields["priority"] = priority.ToString(CultureInfo.InvariantCulture); break;
                case "enabled" when spawn && v.ValueKind is JsonValueKind.True or JsonValueKind.False:
                    fields["enabled"] = v.GetBoolean() ? "1" : "0"; break;
                case "message" when !spawn && v.ValueKind == JsonValueKind.String && v.GetString() is { Length: > 0 and <= 4096 } s && !s.Contains('\0'):
                    fields["message"] = s; break;
                case "fontSize" when !spawn && v.TryGetSingle(out float size) && float.IsFinite(size) && size > 0:
                    fields["font_size"] = size.ToString("R", CultureInfo.InvariantCulture); break;
                case "justifyHorizontal" or "justifyVertical" when !spawn && v.TryGetInt32(out int a) && a is >= 0 and <= 2:
                    fields[p.Name == "justifyHorizontal" ? "justify_horizontal" : "justify_vertical"] = a.ToString(CultureInfo.InvariantCulture); break;
                default: throw Invalid(p.Name);
            }
        }
        if (!creating) return fields;
        fields["vscripts"] = "";
        fields.TryAdd("enabled", "1");
        if (spawn) fields.TryAdd("priority", "0");
        else
        {
            if (!fields.ContainsKey("message")) throw Invalid("message");
            fields.TryAdd("font_size", "20");
            fields.TryAdd("justify_horizontal", "0");
            fields.TryAdd("justify_vertical", "0");
            fields["world_units_per_pixel"] = "0.25";
            fields["font_name"] = "Arial Black";
            fields["color"] = "0 0 0 255";
            fields["fullbright"] = "0";
            fields["depth_render_offset"] = "0.125";
            fields["reorient_mode"] = "0";
        }
        return fields;
    }

    internal static (SemanticSnapshot After, SemanticDifference Diff) Update(MapDocument doc, JsonElement input)
    {
        ConnectionEdits.ValidateDocument(doc, input);
        var op = input.GetProperty("operation");
        if (op.GetProperty("coordinateSpace").GetString() != "local") throw Invalid("coordinateSpace");
        var id = op.GetProperty("entityId").GetGuid();
        var entity = MapQueries.Entities(doc).SingleOrDefault(e => e.ID == id)
            ?? throw new QueryException("ENTITY_NOT_FOUND", "实体 UUID 不存在。");
        var view = MapQueries.View(doc, entity);
        if (view.ClassName is not string cls || cls != op.GetProperty("className").GetString())
            throw new QueryException("ENTITY_NOT_SUPPORTED", "目标实体类与请求不符。");
        if (view.ParentIds.Length != 1 || view.ParentIds[0] != PointCreation.World(doc).ID)
            throw new QueryException("HIERARCHY_NOT_SUPPORTED", "仅支持实际 world 的直接子实体。");
        var fields = Properties(op, cls, false);
        var props = MapQueries.Properties(entity)!;
        if (fields.Count > 0 && !ConnectionEdits.HasSingleReference(doc, props.ID))
            throw new QueryException("SHARED_PROPERTIES", "实体属性存在共享引用。");
        var before = SemanticSnapshot.Capture(doc.Data);
        var allowed = new HashSet<string>();
        void Set(Element owner, string key, object value)
        {
            bool present = owner.TryGetValue(key, out var old);
            if (present && old?.GetType() != value.GetType() || !present && owner == entity)
                throw new QueryException("ENTITY_NOT_SUPPORTED", $"字段 {key} 的存储结构不受支持。");
            allowed.Add(JsonSerializer.Serialize(new[] { "element", owner.ID.ToString(), "attribute", key }));
            if (!present) allowed.Add(JsonSerializer.Serialize(new[] { "element", owner.ID.ToString(), "override", key }));
            owner[key] = value;
        }
        if (op.TryGetProperty("origin", out var origin)) Set(entity, "origin", Vector(origin));
        if (op.TryGetProperty("angles", out var angles)) Set(entity, "angles", Angles(angles));
        foreach (var (key, value) in fields) Set(props, key, value);
        var after = SemanticSnapshot.Capture(doc.Data);
        var diff = SemanticSnapshot.Compare(before, after);
        if (diff.Equal) throw new QueryException("NO_CHANGE", "请求没有改变任何已保存字段。");
        if (diff.Changes.Any(c => !allowed.Contains(c.Path)))
            throw new QueryException("UNEXPECTED_DIFF", "点实体修改超出计划字段。");
        return (after, diff);
    }
}
