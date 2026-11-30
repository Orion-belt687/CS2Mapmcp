using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class SpatialQuery
{
    internal sealed record Box(Vector3 Min, Vector3 Max)
    {
        public Box Union(Box other) => new(Vector3.Min(Min, other.Min), Vector3.Max(Max, other.Max));
    }
    internal sealed record Placement(Element Node, Guid ParentId, Guid[] InstancePath, string Kind,
        Matrix4x4? Matrix, Box? Bounds, string? Issue);
    private sealed record Cursor(string Path, string Snapshot, string Filter, int Offset);
    private static object? Field(Element? e, string key) =>
        e is { Stub: false } && e.TryGetValue(key, out var value) ? value : null;
    private static IEnumerable<Element> Children(Element e) => Field(e, "children") as IEnumerable<Element> ?? [];
    private static float[]? Vec(Vector3? v) => v is Vector3 p && Finite(p) ? [p.X, p.Y, p.Z] : null;
    private static bool Finite(Vector3 v) => float.IsFinite(v.X) && float.IsFinite(v.Y) && float.IsFinite(v.Z);
    private static float[] Values(Matrix4x4 m) => [m.M11,m.M12,m.M13,m.M14,m.M21,m.M22,m.M23,m.M24,
        m.M31,m.M32,m.M33,m.M34,m.M41,m.M42,m.M43,m.M44];
    internal static Matrix4x4? Transform(Element e)
    {
        if (Field(e, "origin") is not Vector3 origin || Field(e, "angles") is not QAngle angles)
            return null;
        var scale = Field(e, "scales");
        if (scale is not (null or Vector3)) return null;
        // SinCosPi gives exact quarter-turns. Round only after composing the Source QAngle basis.
        var (sr, cr) = double.SinCosPi(angles.Roll / 180d);
        var (sp, cp) = double.SinCosPi(angles.Pitch / 180d);
        var (sy, cy) = double.SinCosPi(angles.Yaw / 180d);
        var rotation = new Matrix4x4(
            (float)(cp*cy), (float)(cp*sy), (float)-sp, 0,
            (float)(sr*sp*cy-cr*sy), (float)(sr*sp*sy+cr*cy), (float)(sr*cp), 0,
            (float)(cr*sp*cy+sr*sy), (float)(cr*sp*sy-sr*cy), (float)(cr*cp), 0,
            0, 0, 0, 1);
        return Matrix4x4.CreateScale((Vector3?)scale ?? Vector3.One) * rotation * Matrix4x4.CreateTranslation(origin);
    }
    internal static Box? MeshBounds(Element mesh, Matrix4x4 transform)
    {
        var data = Field(mesh, "meshData") as Element;
        var vertexData = Field(data, "vertexData") as Element;
        if (Field(vertexData, "streams") is not IEnumerable<Element> streams) return null;
        var position = streams.FirstOrDefault(s => s is { Stub: false, Name: "position:0" });
        if (Field(position, "data") is not IEnumerable<Vector3> vertices) return null;
        var lo = new Vector3(float.PositiveInfinity);
        var hi = new Vector3(float.NegativeInfinity);
        foreach (var v in vertices)
        {
            var p = Vector3.Transform(v, transform);
            if (!Finite(p)) return null;
            lo = Vector3.Min(lo, p);
            hi = Vector3.Max(hi, p);
        }
        return Finite(lo) ? new(lo, hi) : null;
    }

    internal static object Run(MapDocument doc, string path, string action, JsonElement input, Action<Placement>? observe = null)
    {
        string? Text(string key) => input.TryGetProperty(key, out var v) ? v.GetString() : null;
        var filter = input.GetProperty("spatial");
        string? kindFilter = filter.TryGetProperty("kind", out var k) ? k.GetString() : null;
        var cls = Text("className");
        var name = Text("targetName");
        var entityId = Text("entityId") is string id ? Guid.Parse(id) : (Guid?)null;
        int limit = input.TryGetProperty("limit", out var l) ? l.GetInt32() : 20;
        if (limit is < 1 or > 50) throw new QueryException("INVALID_ARGUMENT", "limit 须为 1–50。");
        Box? area = filter.TryGetProperty("area", out var a)
            ? new(PointFields.Vector(a.GetProperty("min")), PointFields.Vector(a.GetProperty("max"))) : null;
        Vector3? center = null;
        double radius = 0;
        if (filter.TryGetProperty("near", out var near))
        {
            center = PointFields.Vector(near.GetProperty("center"));
            radius = near.GetProperty("radius").GetDouble();
        }
        bool Matches(Box b)
        {
            if (area != null && (b.Max.X < area.Min.X || b.Min.X > area.Max.X || b.Max.Y < area.Min.Y ||
                b.Min.Y > area.Max.Y || b.Max.Z < area.Min.Z || b.Min.Z > area.Max.Z)) return false;
            if (center is not Vector3 c) return true;
            var p = Vector3.Clamp(c, b.Min, b.Max);
            double dx = (double)c.X - p.X, dy = (double)c.Y - p.Y, dz = (double)c.Z - p.Z;
            return dx * dx + dy * dy + dz * dz <= radius * radius;
        }
        var signature = JsonSerializer.Serialize(new { action, cls, name, entityId, limit, filter });
        int offset = 0;
        if (Text("cursor") is string token)
        {
            Cursor cursor;
            try { cursor = JsonSerializer.Deserialize<Cursor>(Convert.FromBase64String(token)) ?? throw new FormatException(); }
            catch (Exception ex) when (ex is FormatException or JsonException) { throw new QueryException("INVALID_CURSOR", "空间游标无效。"); }
            if (cursor.Path != path || cursor.Filter != signature || cursor.Offset < 1)
                throw new QueryException("INVALID_CURSOR", "空间查询条件已变化。");
            if (cursor.Snapshot != doc.FileHash) throw new QueryException("MAP_CHANGED", "地图快照已变化，请重新查询。");
            offset = cursor.Offset;
        }

        var world = PointCreation.World(doc);
        var worldGroups = Children(world).Where(e => e is { Stub: false, ClassName: "CMapGroup" }).Select(e => e.ID).ToHashSet();
        var targets = doc.Data.AllElements.Where(e => e.ClassName == "CMapInstance")
            .Select(e => Field(e, "target")).OfType<Element>().Select(e => e.ID).ToHashSet();
        int total = 0, unknownCount = 0, visited = 0;
        var objects = new List<object>();
        var unknownExamples = new List<object>();
        var active = new HashSet<Guid>();

        Box? Visit(Element e, Guid parent, Matrix4x4? placement, Guid[] instances, bool template = false)
        {
            if (++visited > 200000 || active.Count > 128)
                throw new QueryException("SPATIAL_LIMIT", "实例展开超过节点或深度上限。");
            var kind = e.ClassName switch { "CMapEntity" => "entity", "CMapMesh" => "mesh",
                "CMapGroup" => "group", "CMapInstance" => "instance", "CMapStaticOverlay" => "overlay",
                "CMapSmartProp" => "smartprop", _ => "unsupported" };
            if (!template && kind == "group" && targets.Contains(e.ID)) return null;
            var matrix = Transform(e) * placement;
            if (matrix is Matrix4x4 m && !Values(m).All(float.IsFinite)) matrix = null;
            var props = Field(e, "entity_properties") as Element;
            string? Prop(string key) => Field(props, key) as string;
            var children = Children(e).ToArray();
            Box? box = null;
            string source = "children";
            string? issue = null;
            if (e.Stub || !active.Add(e.ID)) issue = e.Stub ? "unresolved_reference" : "hierarchy_cycle";
            else
            {
                if (kind == "instance")
                {
                    if (Field(e, "target") is Element { Stub: false, ClassName: "CMapGroup" } group &&
                        worldGroups.Contains(group.ID) && Transform(group) is Matrix4x4 pivot && Matrix4x4.Invert(pivot, out var inverse))
                        box = Visit(group, world.ID, inverse * matrix, [.. instances, e.ID], template: true);
                    else issue = "unresolved_instance_target_or_pivot";
                }
                else if (kind is "mesh" or "overlay")
                {
                    source = "meshVertices";
                    if (matrix.HasValue) box = MeshBounds(e, matrix.Value);
                    if (box == null) issue = "missing_mesh_positions_or_transform";
                }
                else if (kind == "smartprop")
                {
                    issue = "smartprop_bounds_unavailable";
                }
                else if (kind == "unsupported")
                {
                    issue = "unsupported_node";
                    foreach (var child in children)
                        if (child != null) Visit(child, e.ID, null, instances);
                }
                else if (children.Length > 0)
                {
                    // Hammer stores brush and group members in the same map frame as their owner.
                    foreach (var child in children)
                    {
                        if (child is null) { issue = "missing_child"; continue; }
                        if (child.ClassName == "CMapGroup" && targets.Contains(child.ID)) continue;
                        var member = Visit(child, e.ID, placement, instances);
                        if (member == null) issue = "incomplete_child_bounds";
                        else box = box?.Union(member) ?? member;
                    }
                }
                else if (kind == "entity" && Prop("model") is null && matrix is Matrix4x4 point)
                {
                    source = "pointOrigin";
                    box = new(point.Translation, point.Translation);
                }
                else issue = Prop("model") != null ? "model_bounds_unavailable" : "empty_or_unresolved_object";
                active.Remove(e.ID);
            }
            if (matrix == null) issue ??= "unresolved_transform";
            if (box == null) issue ??= "incomplete_bounds";
            if (issue != null) box = null;
            observe?.Invoke(new(e, parent, instances, kind, matrix, box, issue));
            bool selected = (action == "geometry" ? kind != "entity" : kind == "entity") &&
                (kindFilter == null || kind == kindFilter) && (cls == null || Prop("classname") == cls) &&
                (name == null || Prop("targetname") == name) && (entityId == null || e.ID == entityId);
            if (selected)
            {
                var angles = Field(e, "angles") is QAngle q ? Vec(new(q.Pitch, q.Yaw, q.Roll)) : null;
                object Item() => new { objectId = e.ID, parentId = parent, instancePath = instances, kind, nodeClass = e.ClassName,
                    asset = kind switch {
                        "smartprop" => Field(e, "smartPropFilename") as string,
                        "overlay" => (Field(Field(e, "meshData") as Element, "materials") as IEnumerable<string>)?.FirstOrDefault(),
                        _ => null
                    },
                    className = Prop("classname"), targetName = Prop("targetname"), parentName = Prop("parentname"),
                    local = new { origin = Vec(Field(e,"origin") as Vector3?), angles, scales = Vec(Field(e,"scales") as Vector3?) },
                    world = matrix is Matrix4x4 t ? new { origin = Vec(t.Translation), matrix = Values(t) } : null,
                    bounds = box == null ? null : new { min = Vec(box.Min), max = Vec(box.Max), space = "world", source }, issue };
                if (issue != null)
                {
                    unknownCount++;
                    if (unknownExamples.Count < 5) unknownExamples.Add(Item());
                }
                if (box != null ? Matches(box) : area == null && center == null)
                {
                    if (total++ >= offset && objects.Count < limit) objects.Add(Item());
                }
            }
            return box;
        }
        foreach (var child in Children(world))
            if (child != null) Visit(child, world.ID, Matrix4x4.Identity, []);
        if (offset > total) throw new QueryException("INVALID_CURSOR", "游标超出结果范围。");
        var next = offset + objects.Count;
        return new { snapshotId = doc.FileHash, total, objects, unknownCount, unknownExamples,
            nextCursor = next < total ? Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(new Cursor(path, doc.FileHash, signature, next))) : null };
    }
}
