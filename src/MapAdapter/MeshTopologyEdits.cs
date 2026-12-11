using System.Numerics;
using System.Text.Json;
using Datamodel;
using Patch = Cs2MapAdapter.MeshContact.Patch;
using Solid = Cs2MapAdapter.MeshContact.Solid;
using Surface = Cs2MapAdapter.MeshContact.Surface;

namespace Cs2MapAdapter;

internal static class MeshTopologyEdits
{
    private sealed record Rectangle(Surface Surface, int Axis, Vector3 Min, Vector3 Max)
    {
        internal float Plane => Min[Axis];
        internal Vector3[] Fit(Vector3 min, Vector3 max) => Surface.Points.Select(p => new Vector3(
            p.X == Min.X ? min.X : max.X, p.Y == Min.Y ? min.Y : max.Y, p.Z == Min.Z ? min.Z : max.Z)).ToArray();
    }

    internal static object Edit(MapDocument doc, Element mesh, JsonElement operation)
    {
        using var template = BoxGeometry.LoadMeshTemplate();
        var solid = MeshContact.ReadSolid(doc, mesh, template.Root!);
        RequireTopology(solid, operation.GetProperty("topologyHash"));
        if (operation.GetProperty("coordinateSpace").GetString() != "world") throw Invalid("需要世界坐标。");
        int faceId = operation.GetProperty("faceId").GetInt32();
        if (faceId < 0 || faceId >= solid.Faces.Length) throw Invalid("选面 ID 超出范围。");
        var face = solid.Faces[faceId];
        return operation.GetProperty("type").GetString() switch
        {
            "extrude_mesh_face" => Extrude(doc, solid, face, operation),
            "split_mesh_face" => Split(doc, solid, RequireRectangle(face), operation),
            "cut_rectangular_opening" => Opening(doc, solid, RequireRectangle(face), operation),
            _ => throw Invalid("未知网格编辑。")
        };
    }

    internal static object Bridge(MapDocument doc, Element[] meshes, JsonElement operation)
    {
        using var template = BoxGeometry.LoadMeshTemplate();
        var a = MeshContact.ReadOpenQuad(doc, meshes[0], template.Root!);
        var b = MeshContact.ReadOpenQuad(doc, meshes[1], template.Root!);
        var hashes = operation.GetProperty("topologyHashes");
        if (hashes.GetArrayLength() != 2) throw Invalid("桥接需要两份拓扑哈希。");
        RequireTopology(a, hashes[0]);
        RequireTopology(b, hashes[1]);
        var r = RequireRectangle(a.Faces[0]);
        var s = RequireRectangle(b.Faces[0]);
        float distance = s.Plane - r.Plane;
        if (r.Axis != s.Axis || s.Surface.Normal != -r.Surface.Normal ||
            distance * r.Surface.Normal[r.Axis] >= 0 || Math.Abs(distance) is < 1 or > 2048 ||
            Move(r.Min, r.Axis, s.Plane) != s.Min || Move(r.Max, r.Axis, s.Plane) != s.Max)
            throw Invalid("桥接需要投影重合、相背朝外且相距 1–2048 单位的平行矩形边界。");
        string material = NewMaterial(operation);
        var near = r.Surface.Points;
        var far = near.Select(p => Move(p, r.Axis, s.Plane)).ToArray();
        var patches = new List<Patch> { ReprojectCap(r.Surface, a.Origin), ReprojectCap(s.Surface, a.Origin) };
        for (int i = 0; i < near.Length; i++)
        {
            int next = (i + 1) % near.Length;
            patches.Add(ProjectedSide(doc, r.Surface, a.Origin, [near[next], near[i], far[i], far[next]], material));
        }
        var result = Write(doc, a, patches, Area(near, r.Surface.Normal) * Math.Abs(distance));
        return new { mesh = result, removedMeshId = b.Mesh.ID, distance = Math.Abs(distance), material };
    }

    private static object Extrude(MapDocument doc, Solid solid, Surface face, JsonElement operation)
    {
        float distance = operation.GetProperty("distance").GetSingle();
        if (!float.IsFinite(distance) || distance is < 1 or > 512) throw Invalid("挤出距离须为 1–512 单位。");
        string? material = MaterialOverride(operation);
        if (face.Points.Length < 3 || Math.Abs(Vector3.Dot(Direction(face.AxisU), face.Normal)) > 0.001f ||
            Math.Abs(Vector3.Dot(Direction(face.AxisV), face.Normal)) > 0.001f)
            throw Invalid("选面的已有纹理投影须沿该面。");
        var current = face.Points;
        var offset = face.Normal * distance;
        var cap = current.Select(p => ((p - solid.Origin) + offset) + solid.Origin).ToArray();
        if (cap.Where((p, i) => Vector3.Distance(p, current[i] + offset) > 0.002f).Any())
            throw Invalid("挤出长度无法以当前网格精度表示。");
        var patches = Keep(solid, face);
        var capSurface = face with { Points = cap, Origin = face.Origin + offset };
        int mergedSides = 0;
        for (int i = 0; i < current.Length; i++)
        {
            int next = (i + 1) % current.Length;
            if (ExtendCoplanarSide(patches, current[i], current[next], cap[i], cap[next], material))
            {
                mergedSides++;
                continue;
            }
            patches.Add(material is null || material == face.Face.Material
                ? FoldedSide(capSurface, [cap[next], cap[i], current[i], current[next]])
                : ProjectedSide(doc, face, solid.Origin, [current[i], current[next], cap[next], cap[i]], material));
        }
        patches.Add(new(capSurface, cap));
        var expected = ExistingVolume(solid) + distance * Area(current, face.Normal);
        return new { mesh = Write(doc, solid, patches, expected), faceId = face.Face.Id, distance,
            material = material ?? face.Face.Material, mergedSides,
            cap = cap.Select(LayoutEdits.Vector).ToArray() };
    }

    private static bool ExtendCoplanarSide(List<Patch> patches, Vector3 a, Vector3 b, Vector3 tipA, Vector3 tipB,
        string? material)
    {
        for (int i = 0; i < patches.Count; i++)
        {
            var patch = patches[i];
            int edge = Array.IndexOf(patch.Points, b);
            if (edge < 0 || patch.Points[(edge + 1) % patch.Points.Length] != a) continue;
            if ((material is not null && material != patch.Surface.Face.Material) ||
                Math.Abs(Vector3.Dot(tipA - a, patch.Surface.Normal)) > 0.001f ||
                Math.Abs(Vector3.Dot(tipB - b, patch.Surface.Normal)) > 0.001f)
                return false;
            var ring = patch.Points.ToList();
            ring.InsertRange(edge + 1, [tipB, tipA]);
            patches[i] = patch with { Points = ring.ToArray() };
            return true;
        }
        throw Invalid("挤出边缺少相邻面。");
    }

    private static object Split(MapDocument doc, Solid solid, Rectangle rect, JsonElement operation)
    {
        int axis = operation.GetProperty("axis").GetString() switch { "x" => 0, "y" => 1, "z" => 2, _ => -1 };
        float position = operation.GetProperty("position").GetSingle();
        if (axis < 0 || axis == rect.Axis || !float.IsFinite(position) ||
            position < rect.Min[axis] + 1 || position > rect.Max[axis] - 1)
            throw Invalid("切分轴需沿选面，切线距面外缘至少 1 单位。");
        var first = rect.Fit(rect.Min, Move(rect.Max, axis, position));
        var second = rect.Fit(Move(rect.Min, axis, position), rect.Max);
        var cut = first.Where(p => p[axis] == position).ToArray();
        var patches = Keep(solid, rect.Surface)
            .Select(patch => patch with { Points = MeshContact.Subdivide(patch.Points, cut) }).ToList();
        patches.Add(new(rect.Surface, first));
        patches.Add(new(rect.Surface, second));
        return new { mesh = Write(doc, solid, patches, ExistingVolume(solid)), faceId = rect.Surface.Face.Id,
            cut = cut.Select(LayoutEdits.Vector).ToArray() };
    }

    private static object Opening(MapDocument doc, Solid solid, Rectangle near, JsonElement operation)
    {
        if (solid.Faces.Length != 6) throw Invalid("矩形通孔的首版要求轴对齐墙盒。");
        var sides = solid.Faces.Select(RequireRectangle).ToArray();
        var far = sides.Single(r => r.Surface.Normal == -near.Surface.Normal);
        var min = PointFields.Vector(operation.GetProperty("min"));
        var max = PointFields.Vector(operation.GetProperty("max"));
        if (min[near.Axis] != near.Plane || max[near.Axis] != near.Plane ||
            Enumerable.Range(0, 3).Where(i => i != near.Axis)
                .Any(i => min[i] < near.Min[i] + 1 || max[i] > near.Max[i] - 1 || max[i] - min[i] < 1))
            throw Invalid("洞口须在已选平面中，且每一侧距墙面外边至少 1 单位。");
        string material = MaterialOverride(operation) ?? near.Surface.Face.Material;
        var inner = near.Fit(min, max);
        var farInner = far.Fit(Move(min, far.Axis, far.Plane), Move(max, far.Axis, far.Plane));
        var through = inner.Select(p => Move(p, near.Axis, far.Plane)).ToArray();
        var patches = Keep(solid, near.Surface, far.Surface);
        patches.AddRange(Frame(near.Surface, inner));
        patches.AddRange(Frame(far.Surface, farInner));
        for (int i = 0; i < inner.Length; i++)
        {
            int next = (i + 1) % inner.Length;
            Vector3[] ring = [inner[i], inner[next], through[next], through[i]];
            patches.Add(material == near.Surface.Face.Material
                ? FoldedSide(near.Surface, ring)
                : ProjectedSide(doc, near.Surface, solid.Origin, ring, material));
        }
        var depth = Math.Abs(near.Plane - far.Plane);
        double removed = Area(inner, near.Surface.Normal) * depth;
        return new { mesh = Write(doc, solid, patches, ExistingVolume(solid) - removed, throughHoles: 1),
            faceId = near.Surface.Face.Id, oppositeFaceId = far.Surface.Face.Id, depth, removedVolume = removed,
            near = inner.Select(LayoutEdits.Vector).ToArray(), far = through.Select(LayoutEdits.Vector).ToArray(), material };
    }

    private static IEnumerable<Patch> Frame(Surface face, Vector3[] inner)
    {
        for (int i = 0; i < inner.Length; i++)
        {
            int next = (i + 1) % inner.Length;
            yield return new(face, [face.Points[i], face.Points[next], inner[next], inner[i]]);
        }
    }

    private static Patch FoldedSide(Surface source, Vector3[] ring)
    {
        // Rotate the source projection around the shared edge, preserving its UVs on the rim.
        var edge = Vector3.Normalize(ring[1] - ring[0]);
        var depth = Vector3.Normalize(ring[3] - ring[0]);
        var sourceNormal = source.Face.Normal;
        var flatDepth = Vector3.Normalize(Vector3.Cross(sourceNormal, edge));
        var normal = Vector3.Normalize(Vector3.Cross(edge, depth));
        var pivot = ring[0] - source.Origin;
        Vector3 Rotate(Vector3 v) => edge * Vector3.Dot(v, edge) + depth * Vector3.Dot(v, flatDepth) +
            normal * Vector3.Dot(v, sourceNormal);
        Vector4 Axis(Vector4 axis)
        {
            var direction = Direction(axis);
            var rotated = Rotate(direction);
            return new(rotated, axis.W + Vector3.Dot(direction - rotated, pivot));
        }
        var uv = ring.Select(p => MeshContact.Uv(source, p + (flatDepth - depth) * Vector3.Dot(p - ring[0], depth))).ToArray();
        return new(source with { Face = source.Face with { Uv = uv }, Points = ring, Normal = normal,
            AxisU = Axis(source.AxisU), AxisV = Axis(source.AxisV),
            Tangent = new(Rotate(Direction(source.Tangent)), source.Tangent.W) }, ring);
    }

    private static Patch ProjectedSide(MapDocument doc, Surface reference, Vector3 origin, Vector3[] ring, string material)
    {
        var u = Vector3.Normalize(ring[1] - ring[0]);
        var normal = Vector3.Normalize(Vector3.Cross(ring[1] - ring[0], ring[2] - ring[0]));
        var v = Vector3.Cross(u, normal);
        var uv = ring.Select(p => new Vector2(Vector3.Dot(p - ring[0], u),
            Vector3.Dot(p - ring[0], v)) / BoxGeometry.TileSize).ToArray();
        var (axisU, axisV, scale) = MeshSurfaceEdits.EncodePreservedUv(ring, uv, MeshSurfaceEdits.TexturePixels(doc, material));
        var face = reference.Face with { Material = material, Uv = uv };
        return new(new(face, origin, ring, axisU, axisV, scale, normal, new(u, -1), reference.Lighting), ring);
    }

    private static Patch ReprojectCap(Surface face, Vector3 origin)
    {
        int pixels = BoxGeometry.TexturePixels(face.Face.Material);
        if (pixels == 0) throw Invalid("桥接端面需要纹理尺寸已知的开发材质。");
        var (u, v, scale) = MeshSurfaceEdits.EncodePreservedUv(face.Points, face.Face.Uv, pixels);
        return new(face with { Origin = origin, AxisU = u, AxisV = v, Scale = scale }, face.Points);
    }

    private static object Write(MapDocument doc, Solid solid, List<Patch> patches, double expected, int throughHoles = 0)
    {
        foreach (var patch in patches)
        {
            var n = patch.Surface.Normal;
            var reference = patch.Points[0];
            if (patch.Points.Any(p => !(Math.Abs(p.X) <= 32768 && Math.Abs(p.Y) <= 32768 &&
                Math.Abs(p.Z) <= 32768 && Math.Abs(Vector3.Dot(p - reference, n)) <= 0.003f)) ||
                !(Area(patch.Points, n) > 0))
                throw Invalid("结果含非平面、退化、反向或越界的面。");
        }
        var volume = MeshContact.Volume(patches.Select(patch => patch.Points), solid.Origin);
        if (!(expected > 0) || Math.Abs(volume - expected) > Math.Max(0.001, expected * 1e-6))
            throw Invalid("实际闭合网格体积与计划不符。");
        var shell = MeshContact.WritePatches(doc, solid, patches, throughHoles: throughHoles);
        MeshInspection.ReadMesh(doc, solid.Mesh, out _, out var topologyHash);
        return new { meshId = solid.Mesh.ID, previousTopologyHash = solid.TopologyHash, topologyHash,
            shell.vertexCount, shell.faceCount, volume, throughHoles,
            bounds = new { min = LayoutEdits.Vector(shell.bounds.Min), max = LayoutEdits.Vector(shell.bounds.Max) } };
    }

    private static Rectangle RequireRectangle(Surface face)
    {
        var n = face.Face.Normal;
        int axis = Math.Abs(n.X) == 1 ? 0 : Math.Abs(n.Y) == 1 ? 1 : Math.Abs(n.Z) == 1 ? 2 : -1;
        var min = face.Points.Aggregate(Vector3.Min);
        var max = face.Points.Aggregate(Vector3.Max);
        if (axis < 0 || face.Points.Length != 4 || min[axis] != max[axis] ||
            Enumerable.Range(0, 3).Where(i => i != axis).Any(i => max[i] - min[i] < 1 ||
                face.Points.Any(p => p[i] != min[i] && p[i] != max[i])))
            throw Invalid("需要边长至少 1 单位的轴对齐矩形面。");
        return new(face, axis, min, max);
    }

    private static void RequireTopology(Solid solid, JsonElement hash)
    {
        if (solid.TopologyHash != hash.GetString())
            throw new QueryException("MESH_TOPOLOGY_CHANGED", "选面拓扑已变化，请重新检查网格。");
    }

    private static string NewMaterial(JsonElement operation)
    {
        var material = operation.GetProperty("material").GetString();
        if (material is null || BoxGeometry.TexturePixels(material) == 0)
            throw Invalid("新建侧面要求纹理尺寸已知的开发材质。");
        return material;
    }

    private static string? MaterialOverride(JsonElement operation) =>
        operation.TryGetProperty("material", out var material) ? material.GetString() : null;

    private static List<Patch> Keep(Solid solid, params Surface[] replaced) =>
        solid.Faces.Where(face => !replaced.Contains(face)).Select(face => new Patch(face, face.Points)).ToList();
    private static Vector3 Move(Vector3 p, int axis, float value)
    {
        p[axis] = value;
        return p;
    }
    private static Vector3 Direction(Vector4 v) => new(v.X, v.Y, v.Z);
    private static double Area(Vector3[] ring, Vector3 normal) => Enumerable.Range(1, ring.Length - 2)
        .Sum(i => 0.5 * Vector3.Dot(Vector3.Cross(ring[i] - ring[0], ring[i + 1] - ring[0]), normal));
    private static double ExistingVolume(Solid solid) => MeshContact.Volume(solid.Faces.Select(f => f.Points), solid.Origin);
    private static QueryException Invalid(string message) => new("MESH_EDIT_NOT_SUPPORTED", message);
}
