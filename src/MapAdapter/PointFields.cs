using System.Globalization;
using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class PointFields
{
    internal static Element LegacyCtPreview(MapDocument doc, JsonElement input, out PatchPreview preview)
    {
        static void Require(bool ok, string code, string message) { if (!ok) throw new QueryException(code, message); }
        Require(input.GetProperty("snapshotId").GetString() == doc.FileHash, "MAP_CHANGED", "地图快照已变化，请重新生成计划。");
        Require(doc.Header.CanWrite, "FORMAT_NOT_WRITABLE", "仅支持 binary 9 / vmap 40。");
        Require(input.GetProperty("coordinateSpace").GetString() == "local", "INVALID_ARGUMENT", "仅支持 local 坐标。");
        Require(Guid.TryParse(input.GetProperty("entityId").GetString(), out var id), "INVALID_ARGUMENT", "实体 ID 无效。");
        var entity = MapQueries.Entities(doc).FirstOrDefault(e => e.ID == id)
            ?? throw new QueryException("ENTITY_NOT_FOUND", "没有找到指定实体。");
        var view = MapQueries.View(doc, entity);
        Require(view.ClassName == "info_player_counterterrorist", "ENTITY_NOT_SUPPORTED", "仅支持 CT 出生点。");
        Require(entity.TryGetValue("origin", out var origin) && origin is Vector3, "ENTITY_NOT_SUPPORTED", "origin 必须为已有 Vector3。");
        // P2-A accepts only a direct child of the actual root.world, never nested groups or prefabs.
        var root = doc.Data.Root;
        var world = root is not null && !root.Stub && root.ClassName == "CMapRootElement" && root.TryGetValue("world", out var w) ? w as Element : null;
        Require(world is not null && !world.Stub && world.ClassName == "CMapWorld"
            && view.ParentIds.Length == 1 && view.ParentIds[0] == world.ID,
            "HIERARCHY_NOT_SUPPORTED", "仅支持 root.world 的直接子实体；嵌套组和 prefab 暂不支持。");
        var old = (Vector3)origin!;
        var next = Vector(input.GetProperty("newOrigin"));
        Require(new[] {old.X, old.Y, old.Z}.All(float.IsFinite), "ENTITY_NOT_SUPPORTED", "原位置包含非有限值。");
        Require(old != next, "NO_CHANGE", "按 float32 精度存储后位置没有变化。");
        try { MapDocument.ValidateGraphForSave(doc.Data); }
        catch (NotSupportedException ex) { throw new QueryException("GRAPH_NOT_WRITABLE", ex.Message); }
        preview = new(1, doc.FileHash, id, view.ClassName!, "local", view.ParentIds, new[] {old.X, old.Y, old.Z}, new[] {next.X, next.Y, next.Z});
        return entity;
    }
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
        if (EnvironmentFields.Requested(op, cls)) return EnvironmentFields.Properties(op, cls, creating);
        if (SoundEntityFields.Properties(op, cls, creating) is { } sound) return sound;
        if (cls == "func_button")
        {
            var button = creating ? CommonEntityFields.Create(op, cls)! : new Dictionary<string,string>();
            foreach (var key in new[] { "speed", "lip", "wait" })
                if (op.TryGetProperty(key, out var raw))
                {
                    var n = raw.GetSingle();
                    if (!float.IsFinite(n) || n < 0 || n > (key == "wait" ? 3600 : 32768) || key == "speed" && n == 0) throw Invalid(key);
                    button[key] = n.ToString("R", CultureInfo.InvariantCulture);
                }
            if (op.TryGetProperty("spawnflags", out var flags) && flags.GetInt32() >= 0)
                button["spawnflags"] = flags.GetInt32().ToString(CultureInfo.InvariantCulture);
            if (op.TryGetProperty("movedir", out var direction)) {
                var v = Vector(direction);
                button["movedir"] = FormattableString.Invariant($"{v.X:R} {v.Y:R} {v.Z:R}");
            }
            return button;
        }
        if (!creating && cls == "prop_dynamic") {
            var fieldsToSet = new Dictionary<string,string>();
            if (op.TryGetProperty("solid", out var solid))
                fieldsToSet["solid"] = solid.GetInt32() switch { 0 => "0", 6 => "6", _ => throw Invalid("solid") };
            return fieldsToSet;
        }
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
        EnvironmentFields.Validate(doc, op, cls, MapQueries.Properties(entity));
        SoundEntityFields.ValidateReferences(doc, op, cls, view.TargetName);
        var hasButton = op.TryGetProperty("parentButtonId", out var parentButton);
        var hasMover = op.TryGetProperty("parentMoverId", out var parentMover);
        if (hasButton && hasMover) throw Invalid("parentMoverId");
        if (hasButton || hasMover)
        {
            var parentField = hasButton ? "parentButtonId" : "parentMoverId";
            var parentClass = hasButton ? "func_button" : "func_movelinear";
            var parentId = (hasButton ? parentButton : parentMover).GetGuid();
            var entities = MapQueries.Entities(doc);
            var parent = entities.SingleOrDefault(e => e.ID == parentId) ?? throw Invalid(parentField);
            var pv = MapQueries.View(doc, parent);
            var parentProps = MapQueries.Properties(parent)!;
            if (cls != "prop_dynamic" || pv.ClassName != parentClass || pv.ParentIds.Length != 1 || pv.ParentIds[0] != PointCreation.World(doc).ID
                || pv.TargetName is null || !System.Text.RegularExpressions.Regex.IsMatch(pv.TargetName, @"\A[A-Za-z0-9_-]+\z")
                || parentProps.TryGetValue("parentname", out var ancestor) && !Equals(ancestor, "")
                || entities.Count(e => MapQueries.Properties(e) is { } ep && ep.TryGetValue("targetname", out var name)
                    && string.Equals(name as string, pv.TargetName, StringComparison.OrdinalIgnoreCase)) != 1) throw Invalid(parentField);
            fields["parentname"] = pv.TargetName;
            fields["useLocalOffset"] = "0";
        }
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
