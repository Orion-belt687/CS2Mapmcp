using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

// Editor structure only. Uses the SAME placement traversal as spatial queries.
internal static class MapOverview
{
    internal sealed record Face(int FaceId, string Material, float[][] Points);
    internal sealed record Item(Guid ObjectId, Guid ParentId, Guid[] InstancePath, string Kind,
        string? ClassName, string? TargetName, float[]? WorldOrigin, float[]? Forward,
        float[][]? Bounds, string Representation, string? Issue, Face[] Faces);
    private static float[] V(Vector3 p) => [p.X, p.Y, p.Z];
    private static bool Finite(Vector3 p) => float.IsFinite(p.X) && float.IsFinite(p.Y) && float.IsFinite(p.Z);
    internal static bool KeyEntity(string? cls) => cls is "info_player_counterterrorist" or "info_player_terrorist" or
        "info_player_start" or "func_button" or "func_movelinear" || cls?.Contains("door", StringComparison.Ordinal) == true ||
        cls?.StartsWith("trigger_", StringComparison.Ordinal) == true;

    // Clip each native face, never replace concave rooms/windows by a convex hull.
    internal static Vector3[] Clip(Vector3[] points, float plane, bool lower)
    {
        var result = new List<Vector3>();
        if (points.Length == 0) return [];
        bool Inside(Vector3 p) => lower ? p.Z >= plane : p.Z <= plane;
        var previous = points[^1];
        foreach (var current in points)
        {
            if (Inside(previous) != Inside(current))
            {
                var intersection = Vector3.Lerp(previous, current, (plane - previous.Z) / (current.Z - previous.Z));
                intersection.Z = plane;
                result.Add(intersection);
            }
            if (Inside(current)) result.Add(current);
            previous = current;
        }
        return result.ToArray();
    }

    internal static object Read(MapDocument doc, string path, JsonElement input)
    {
        if (input.GetProperty("snapshotId").GetString() != doc.FileHash)
            throw new QueryException("MAP_CHANGED", "地图快照已变化，请重新查询。");
        var range = input.GetProperty("zRange");
        var zMin = range.GetProperty("min").GetSingle(); var zMax = range.GetProperty("max").GetSingle();
        var maxObjects = input.GetProperty("maxObjects").GetInt32();
        if (!float.IsFinite(zMin) || !float.IsFinite(zMax) || zMin >= zMax || maxObjects is < 1 or > 2000)
            throw new QueryException("INVALID_ARGUMENT", "概览高度范围或对象上限无效。");
        bool includeSky = input.GetProperty("includeSky").GetBoolean(), allEntities = input.GetProperty("allEntities").GetBoolean();
        float[]? areaMin = null, areaMax = null;
        if (input.TryGetProperty("area", out var area))
        {
            areaMin = area.GetProperty("min").EnumerateArray().Select(v => v.GetSingle()).ToArray();
            areaMax = area.GetProperty("max").EnumerateArray().Select(v => v.GetSingle()).ToArray();
            if (areaMin.Length != 2 || areaMax.Length != 2 || Enumerable.Range(0, 2).Any(i =>
                !float.IsFinite(areaMin[i]) || !float.IsFinite(areaMax[i]) || areaMin[i] >= areaMax[i]))
                throw new QueryException("INVALID_ARGUMENT", "概览 XY 范围无效。");
        }
        var nodes = doc.Data.AllElements.ToDictionary(e => e.ID);
        var objects = new List<Item>(); var issues = new Dictionary<string, int>();
        int eligible = 0, pointsUsed = 0, skyFacesSkipped = 0, outsideHeight = 0;
        bool truncated = false;
        string? Prop(Element e, string name) => MapQueries.Properties(e) is { Stub: false } props &&
            props.TryGetValue(name, out var value) ? value as string : null;
        void Issue(string code) => issues[code] = issues.GetValueOrDefault(code) + 1;
        void Observe(SpatialQuery.Placement placed)
        {
            var (node, parentId, instancePath, kind, matrix, bounds, issue) = placed;
            if (kind is "group" or "instance") { if (issue != null) Issue(issue); return; }
            var owner = nodes.GetValueOrDefault(parentId);
            var cls = Prop(node, "classname") ?? (owner != null ? Prop(owner, "classname") : null);
            var name = Prop(node, "targetname") ?? (owner != null ? Prop(owner, "targetname") : null);
            if (kind == "entity" && !allEntities && !KeyEntity(cls)) return;
            // Non-gameplay editor volumes obscure the entire map when projected.
            if (kind == "mesh" && !allEntities && cls is "post_processing_volume" or "env_combined_light_probe_volume") return;
            var origin = matrix?.Translation;
            if (bounds != null ? bounds.Max.Z < zMin || bounds.Min.Z > zMax : origin is Vector3 o && (o.Z < zMin || o.Z > zMax))
            { outsideHeight++; return; }
            if (areaMin != null && areaMax != null && (bounds != null ?
                bounds.Max.X < areaMin[0] || bounds.Min.X > areaMax[0] || bounds.Max.Y < areaMin[1] || bounds.Min.Y > areaMax[1] :
                origin is Vector3 a && (a.X < areaMin[0] || a.X > areaMax[0] || a.Y < areaMin[1] || a.Y > areaMax[1]))) return;
            eligible++;
            if (objects.Count >= maxObjects || pointsUsed >= 24000) { truncated = true; return; }
            var faces = new List<Face>();
            string representation = kind == "entity" && bounds is { } b && b.Min != b.Max ? "bounds" : "origin";
            if (kind is "mesh" or "overlay" && matrix is Matrix4x4 transform)
            {
                representation = "faces";
                try
                {
                    MeshInspection.ReadMesh(doc, node, out var decoded, allowOpen: true);
                    bool allSky = decoded.Count > 0;
                    foreach (var face in decoded)
                    {
                        bool sky = face.Material.Equals("materials/tools/toolsskybox.vmat", StringComparison.OrdinalIgnoreCase);
                        allSky &= sky;
                        if (sky && !includeSky) { skyFacesSkipped++; continue; }
                        var world = face.Vertices.Select(p => Vector3.Transform(p, transform)).ToArray();
                        if (world.Any(p => !Finite(p))) throw new QueryException("MESH_NOT_SUPPORTED", "投影坐标非有限。");
                        var clipped = Clip(Clip(world, zMin, true), zMax, false);
                        if (clipped.Length < 2) continue;
                        if (pointsUsed + clipped.Length > 24000) { truncated = true; break; }
                        pointsUsed += clipped.Length;
                        faces.Add(new(face.Id, face.Material, clipped.Select(V).ToArray()));
                    }
                    if (allSky && !includeSky) { eligible--; return; }
                }
                catch (QueryException ex) when (ex.Code is "MESH_NOT_SUPPORTED" or "MESH_INSPECTION_LIMIT")
                {
                    representation = bounds == null ? "origin" : "bounds";
                    issue = ex.Code; faces.Clear();
                }
            }
            if (issue != null) Issue(issue);
            Vector3? forward = matrix is Matrix4x4 m ? Vector3.TransformNormal(Vector3.UnitX, m) : null;
            objects.Add(new(node.ID, parentId, instancePath, kind, cls, name,
                origin is Vector3 p && Finite(p) ? V(p) : null,
                forward is Vector3 f && Finite(f) ? V(f) : null,
                bounds == null ? null : [V(bounds.Min), V(bounds.Max)], representation, issue, faces.ToArray()));
        }
        SpatialQuery.Run(doc, path, "geometry", input, Observe);
        return new { snapshotId = doc.FileHash, objects, eligible, truncated, skyFacesSkipped, outsideHeight,
            issues, pointCount = pointsUsed, coordinateSpace = "world", evidence = "editor_structure_only" };
    }
}
