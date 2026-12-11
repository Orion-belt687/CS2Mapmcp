using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class MeshContact
{
    // Near gaps are reported, never snapped. Splitting and welding use exact float coordinates.
    private const float NearTolerance = 1f / 1024;
    internal sealed record Surface(MeshFace Face, Vector3 Origin, Vector3[] Points, Vector4 AxisU, Vector4 AxisV,
        Vector2 Scale, Vector3 Normal, Vector4 Tangent, Vector4 Lighting);
    internal sealed record Solid(Element Mesh, Element Data, Vector3 Origin, Surface[] Faces, Vector3[] Points,
        Vector3 Min, Vector3 Max, string TopologyHash);
    private readonly record struct Rect(float U0, float V0, float U1, float V1)
    {
        public double Area => ((double)U1 - U0) * ((double)V1 - V0);
    }
    private sealed record Contact(string Kind, int Axis = -1, float Plane = 0, Rect Region = default,
        Surface? FaceA = null, Surface? FaceB = null, Rect RectA = default, Rect RectB = default);
    internal sealed record Patch(Surface Surface, Vector3[] Points);

    internal static Guid[] Selection(JsonElement input)
    {
        var ids = input.GetProperty("objectIds").EnumerateArray().Select(value => value.GetGuid()).ToArray();
        if (ids.Length != 2 || ids[0] == ids[1]) throw new QueryException("INVALID_ARGUMENT", "请选择两个不同的静态网格。");
        return ids;
    }

    internal static object Inspect(MapDocument doc, JsonElement input)
    {
        if (input.GetProperty("snapshotId").GetString() != doc.FileHash)
            throw new QueryException("MAP_CHANGED", "地图快照已变化，请重新查询。");
        var ids = Selection(input);
        var children = PointCreation.World(doc).GetArray<Element>("children")!;
        var meshes = ids.Select(id => children.SingleOrDefault(e => e.ID == id && e.ClassName == "CMapMesh")
            ?? throw Unsupported("只检查 world 直属的静态网格。" )).ToArray();
        var (a, b, contact) = Analyze(doc, meshes);
        return Evidence(doc.FileHash, a, b, contact);
    }

    internal static object Join(MapDocument doc, Element[] meshes)
    {
        var (a, b, contact) = Analyze(doc, meshes);
        var shell = WriteShell(doc, [a, b], [contact]);
        return new { contact = Evidence(doc.FileHash, a, b, contact), resultMeshId = a.Mesh.ID,
            objectMap = meshes.ToDictionary(mesh => mesh.ID, _ => a.Mesh.ID), removedMeshId = b.Mesh.ID,
            shell.vertexCount, shell.faceCount, shell.volume, bounds = new {
                min = LayoutEdits.Vector(shell.bounds.Min), max = LayoutEdits.Vector(shell.bounds.Max) }, delivery = "candidate_only" };
    }

    internal static void JoinStairSteps(MapDocument doc, IReadOnlyList<Element> steps, string? sideMaterial)
    {
        using var template = BoxGeometry.LoadMeshTemplate();
        var solids = steps.Select(step => ReadSolid(doc, step, template.Root!)).ToArray();
        // The stair generator orders non-overlapping boxes along local +X. Only neighbors share a face.
        var contacts = new List<Contact>();
        for (int i = 1; i < solids.Length; i++)
        {
            var previous = solids[i - 1];
            var next = solids[i];
            var contact = FindContact(previous, next);
            if (previous.Max.X != next.Min.X || contact.Axis != 0 || contact.FaceA is null)
                throw new QueryException("CONTACT_NOT_JOINABLE", $"第 {i} 级和第 {i + 1} 级的盒体未精确贴合，可调整为可精确表示的踏步尺寸。");
            contacts.Add(contact);
        }
        WriteShell(doc, solids, contacts, sideMaterial);
    }

    private static (int vertexCount, int faceCount, double volume, SpatialQuery.Box bounds) WriteShell(
        MapDocument doc, Solid[] solids, IReadOnlyList<Contact> contacts, string? sideMaterial = null)
    {
        var a = solids[0];
        var cuts = new Dictionary<Surface, (Contact Contact, Rect Full)>();
        foreach (var contact in contacts)
        {
            if (contact.FaceA is null || contact.FaceB is null)
                throw new QueryException("CONTACT_NOT_JOINABLE", $"没有可拼接的反向矩形接触面（{contact.Kind}）。");
            if (!cuts.TryAdd(contact.FaceA, (contact, contact.RectA)) || !cuts.TryAdd(contact.FaceB, (contact, contact.RectB)))
                throw new QueryException("CONTACT_NOT_JOINABLE", "同一面有多个接触区域。");
        }
        var patches = solids.SelectMany(solid => solid.Faces).Where(face => !cuts.ContainsKey(face))
            .Select(face => new Patch(face, face.Points)).ToList();
        foreach (var (face, cut) in cuts) patches.AddRange(Outside(cut.Contact, face, cut.Full));

        // Propagate every cut intersection along adjacent edges before welding shared positions.
        var points = patches.SelectMany(patch => patch.Points).Distinct().ToArray();
        patches = patches.Select(patch => patch with { Points = Subdivide(patch.Points, points) }).ToList();
        if (sideMaterial is not null)
            foreach (int direction in new[] { -1, 1 }) MergeStairSide(patches, direction, solids.Length, sideMaterial);
        var volume = Volume(patches.Select(patch => patch.Points), a.Origin);
        var expected = solids.Sum(solid => Volume(solid.Faces.Select(f => f.Points), a.Origin));
        if (expected <= 0 || Math.Abs(volume - expected) > expected * 1e-7)
            throw new QueryException("JOIN_TOPOLOGY_INVALID", "拼接前后的实体体积不一致。");

        var shell = WritePatches(doc, a, patches, orderedPoints: sideMaterial is null ? points : null);
        return (shell.vertexCount, shell.faceCount, volume, shell.bounds);
    }

    internal static (int vertexCount, int faceCount, SpatialQuery.Box bounds) WritePatches(
        MapDocument doc, Solid a, IReadOnlyList<Patch> patches, bool preserveMaterialSlots = false,
        Vector3[]? orderedPoints = null, int throughHoles = 0)
    {
        var rings = patches.Select(patch => patch.Points).ToArray();
        var points = orderedPoints ?? rings.SelectMany(ring => ring).Distinct().ToArray();
        var positionIds = points.Select((point, index) => (point, index)).ToDictionary(item => item.point, item => item.index);
        var local = points.Select(p => p - a.Origin).ToArray();
        if (local.Where((p, i) => p + a.Origin != points[i]).Any())
            throw Unsupported("写回网格的局部坐标会移动外表面。");
        var materialTable = a.Data.GetArray<string>("materials")!;
        var materials = patches.Select(patch => patch.Surface.Face.Material).Distinct(StringComparer.Ordinal).ToArray();
        var sourceIndices = BoxGeometry.Stream<int>(a.Data, "faceData", "materialindex:0");
        var materialIndices = patches.Select(patch => preserveMaterialSlots
            ? sourceIndices[patch.Surface.Face.DataIndex] : Array.IndexOf(materials, patch.Surface.Face.Material)).ToArray();
        var corners = rings.SelectMany((ring, face) => ring.Select(point => (Surface: patches[face].Surface, Point: point))).ToArray();
        ClosedMeshTopology.Write(a.Data, local, rings.Select(ring => ring.Select(p => positionIds[p]).ToArray()).ToArray(),
            throughHoles: throughHoles);
        if (!preserveMaterialSlots) ClosedMeshTopology.Replace(materialTable, materials);
        void Stream<T>(string domain, string name, IEnumerable<T> values) => ClosedMeshTopology.Stream(a.Data, domain, name, values);
        Stream("faceVertexData", "texcoord:0", corners.Select(c => Uv(c.Surface, c.Point)));
        Stream("faceVertexData", "normal:0", corners.Select(c => c.Surface.Normal));
        Stream("faceVertexData", "tangent:0", corners.Select(c => c.Surface.Tangent));
        Stream("faceVertexData", "PerVertexLighting:0", corners.Select(c => c.Surface.Lighting));
        Stream("faceData", "textureScale:0", patches.Select(p => p.Surface.Scale));
        Stream("faceData", "textureAxisU:0", patches.Select(p => Rebase(p.Surface.AxisU, a.Origin - p.Surface.Origin)));
        Stream("faceData", "textureAxisV:0", patches.Select(p => Rebase(p.Surface.AxisV, a.Origin - p.Surface.Origin)));
        Stream("faceData", "materialindex:0", materialIndices);
        foreach (var name in new[] { "flags:0", "lightmapScaleBias:0" })
            Stream("faceData", name, Enumerable.Repeat(0, patches.Count));

        MeshInspection.ReadMesh(doc, a.Mesh, out _);
        return (points.Length, patches.Count, new(points.Aggregate(Vector3.Min), points.Aggregate(Vector3.Max)));
    }

    private static void MergeStairSide(List<Patch> patches, int direction, int stepCount, string material)
    {
        var normal = new Vector3(0, direction, 0);
        var side = patches.Where(patch => patch.Surface.Face.Normal == normal).ToArray();
        if (side.Length != stepCount || side.SelectMany(patch => patch.Points).Any(p => p.Y != side[0].Points[0].Y))
            throw InvalidSide("每级须在同一楼梯侧平面上恰有一个面。");

        // Cancel edges between adjacent side patches. Keep vertices along the outer boundary
        // even when collinear, because the retained treads, risers, and bottom share these edges.
        var edges = new HashSet<(Vector3 From, Vector3 To)>();
        foreach (var patch in side)
            for (int i = 0; i < patch.Points.Length; i++)
            {
                var from = patch.Points[i];
                var to = patch.Points[(i + 1) % patch.Points.Length];
                if (!edges.Remove((to, from)) && !edges.Add((from, to)))
                    throw InvalidSide("共面选集有重复同向边。");
            }
        var next = new Dictionary<Vector3, Vector3>();
        var destinations = new HashSet<Vector3>();
        foreach (var (from, to) in edges)
            if (!next.TryAdd(from, to) || !destinations.Add(to))
                throw InvalidSide("侧边边界有分支。");
        if (next.Count < 3) throw InvalidSide("侧边边界退化。");
        var start = next.Keys.OrderBy(point => point.X).ThenBy(point => point.Z).First();
        var boundary = new List<Vector3>();
        var current = start;
        do
        {
            boundary.Add(current);
            if (!next.Remove(current, out current)) throw InvalidSide("侧边边界没有闭合。");
        } while (current != start);
        if (next.Count != 0) throw InvalidSide("侧边存在多个边界环。");

        static double SignedArea(Vector3[] ring) => ring.Select((point, i) =>
        {
            var neighbor = ring[(i + 1) % ring.Length];
            return (double)point.X * neighbor.Z - (double)point.Z * neighbor.X;
        }).Sum() / 2;
        var ring = boundary.ToArray();
        double expected = side.Sum(patch => SignedArea(patch.Points));
        double actual = SignedArea(ring);
        if (actual * direction >= 0 || Math.Abs(actual - expected) > Math.Abs(expected) * 1e-7)
            throw InvalidSide("侧面外轮廓的面积或绕序改变。");

        // One projection in stair-local X/Z, independent of the original step centers.
        const float repeat = BoxGeometry.TileSize;
        var projector = side[0].Surface with
        {
            Face = side[0].Surface.Face with
            {
                Material = material, Uv = [Vector2.Zero, new(1 / repeat, 0), new(0, -1 / repeat)]
            },
            Points = [Vector3.Zero, Vector3.UnitX, Vector3.UnitZ],
            Origin = Vector3.Zero,
            AxisU = new(Vector3.UnitX, 0),
            AxisV = new(-Vector3.UnitZ, 0),
            Scale = new(repeat / BoxGeometry.TexturePixels(material)),
            Normal = normal,
            Tangent = new(Vector3.UnitX, direction)
        };
        foreach (var patch in side) patches.Remove(patch);
        patches.Add(new(projector, ring));
    }

    private static QueryException InvalidSide(string message) => new("STAIR_SIDE_TOPOLOGY_INVALID", message);

    private static object Evidence(string snapshot, Solid a, Solid b, Contact contact) => new
    {
        schemaVersion = 1, snapshotId = snapshot, objectIds = new[] { a.Mesh.ID, b.Mesh.ID }, kind = contact.Kind,
        nearTolerance = NearTolerance, weldTolerance = 0,
        region = contact.FaceA is null ? null : new
        {
            axis = "xyz"[contact.Axis].ToString(), plane = contact.Plane, area = contact.Region.Area,
            min = LayoutEdits.Vector(Point(contact, contact.Region.U0, contact.Region.V0)),
            max = LayoutEdits.Vector(Point(contact, contact.Region.U1, contact.Region.V1)),
            faces = new[]
            {
                new { meshId = a.Mesh.ID, faceId = contact.FaceA.Face.Id, material = contact.FaceA.Face.Material, retainedArea = contact.RectA.Area - contact.Region.Area },
                new { meshId = b.Mesh.ID, faceId = contact.FaceB!.Face.Id, material = contact.FaceB.Face.Material, retainedArea = contact.RectB.Area - contact.Region.Area }
            }
        },
        joinableGeometry = contact.FaceA is not null
    };

    private static (Solid A, Solid B, Contact Contact) Analyze(MapDocument doc, Element[] meshes)
    {
        using var template = BoxGeometry.LoadMeshTemplate();
        var a = ReadSolid(doc, meshes[0], template.Root!);
        var b = ReadSolid(doc, meshes[1], template.Root!);
        return (a, b, FindContact(a, b));
    }

    private static Contact FindContact(Solid a, Solid b)
    {
        var overlap = Vector3.Min(a.Max, b.Max) - Vector3.Max(a.Min, b.Min);
        float smallest = MathF.Min(overlap.X, MathF.Min(overlap.Y, overlap.Z));
        if (smallest < 0) return new(smallest >= -NearTolerance ? "near_gap" : "gap");
        if (smallest > 0) return new(VolumeRelation(a, b));
        int axis = overlap.X == 0 ? 0 : overlap.Y == 0 ? 1 : 2;
        int zeroAxes = (overlap.X == 0 ? 1 : 0) + (overlap.Y == 0 ? 1 : 0) + (overlap.Z == 0 ? 1 : 0);
        // Convex shapes need the actual separating-axis test when a wedge occupies only part of its bounds.
        if (zeroAxes > 1) return new(VolumeRelation(a, b) == "gap" ? "gap" : zeroAxes == 2 ? "edge" : "point");
        bool aLow = C(a.Max, axis) == C(b.Min, axis);
        float plane = aLow ? C(a.Max, axis) : C(b.Max, axis);
        var faceA = RectFace(a, axis, plane, aLow);
        var faceB = RectFace(b, axis, plane, !aLow);
        if (faceA is null || faceB is null) return new(VolumeRelation(a, b) == "gap" ? "gap" : "unsupported_contact");
        var ra = Bounds(faceA.Points, axis); var rb = Bounds(faceB.Points, axis);
        var region = new Rect(MathF.Max(ra.U0, rb.U0), MathF.Max(ra.V0, rb.V0), MathF.Min(ra.U1, rb.U1), MathF.Min(ra.V1, rb.V1));
        if (region.U1 <= region.U0 || region.V1 <= region.V0) return new("unsupported_contact");
        return new(ra == rb ? "full_face" : "partial_face", axis, plane, region, faceA, faceB, ra, rb);
    }

    internal static Solid ReadSolid(MapDocument doc, Element mesh, Element template, bool allowGeneral = false)
    {
        if (mesh.ClassName != "CMapMesh" || mesh["origin"] is not Vector3 origin || !Finite(origin))
            throw Unsupported("需要未旋转、未缩放的独立盒体或楔体。");
        ValidateTemplate(mesh, template, new HashSet<Guid>());
        MeshInspection.ReadMesh(doc, mesh, out var decoded, out var topologyHash);
        var data = (Element)mesh["meshData"]!;
        var positions = BoxGeometry.Stream<Vector3>(data, "vertexData", "position:0");
        if (!allowGeneral && !(positions.Count == 8 && decoded.Count == 6 && decoded.All(f => f.Vertices.Length == 4) ||
            positions.Count == 6 && decoded.Count == 5 && decoded.Count(f => f.Vertices.Length == 3) == 2 && decoded.Count(f => f.Vertices.Length == 4) == 3))
            throw Unsupported("只支持尚未拼接的简单盒体和楔体。");
        if (positions.Distinct().Count() != positions.Count) throw Unsupported("输入含重复顶点。");
        foreach (var face in decoded)
            if (face.Vertices.Distinct().Count() != face.Vertices.Length ||
                face.Vertices.Any(p => MathF.Abs(Vector3.Dot(p - face.Vertices[0], face.Normal)) > NearTolerance) ||
                !allowGeneral && positions.Any(p => Vector3.Dot(p - face.Vertices[0], face.Normal) > NearTolerance))
                throw Unsupported("输入须有平整、有效的面环。该操作可能另要求凸体。");
        var points = positions.Select(p => p + origin).ToArray();
        if (points.Where((p, i) => !Finite(p) || p - origin != positions[i]).Any())
            throw Unsupported("源网格转换到地图坐标时出现精度损失。");
        var faces = decoded.Select(face => MakeSurface(data, origin, face)).ToArray();
        return new(mesh, data, origin, faces, points, points.Aggregate(Vector3.Min), points.Aggregate(Vector3.Max), topologyHash);
    }

    internal static Solid ReadOpenQuad(MapDocument doc, Element mesh, Element template)
    {
        if (mesh.ClassName != "CMapMesh" || mesh["origin"] is not Vector3 origin || !Finite(origin))
            throw Unsupported("桥接只支持未旋转、未缩放的独立四边面。");
        ValidateTemplate(mesh, template, new HashSet<Guid>());
        MeshInspection.ReadMesh(doc, mesh, out var decoded, out var topologyHash, allowOpen: true);
        var data = (Element)mesh["meshData"]!;
        if (decoded.Count != 1 || decoded[0].Vertices.Length != 4 ||
            BoxGeometry.Stream<Vector3>(data, "vertexData", "position:0").Count != 4 ||
            data.GetArray<int>("edgeFaceIndices")!.Count(i => i == -1) != 4)
            throw Unsupported("每个桥接对象须是具有四条开放边的独立四边面。");
        var face = MakeSurface(data, origin, decoded[0]);
        var points = face.Points;
        if (points.Distinct().Count() != 4 || points.Where((p, i) => !Finite(p) || p - origin != face.Face.Vertices[i]).Any())
            throw Unsupported("四边面的世界座标不可精确表示。");
        return new(mesh, data, origin, [face], points, points.Aggregate(Vector3.Min), points.Aggregate(Vector3.Max), topologyHash);
    }

    private static Surface MakeSurface(Element data, Vector3 origin, MeshFace face)
    {
        T Face<T>(string name) => BoxGeometry.Stream<T>(data, "faceData", name)[face.DataIndex];
        T Corner<T>(string name) where T : IEquatable<T>
        {
            var stream = BoxGeometry.Stream<T>(data, "faceVertexData", name);
            var value = stream[face.Corners[0]];
            if (face.Corners.Any(i => !stream[i].Equals(value))) throw Unsupported("只支持面内固定的法线、切线和顶点光照。");
            return value;
        }
        var surface = new Surface(face, origin, face.Vertices.Select(p => p + origin).ToArray(), Face<Vector4>("textureAxisU:0"),
            Face<Vector4>("textureAxisV:0"), Face<Vector2>("textureScale:0"), Corner<Vector3>("normal:0"),
            Corner<Vector4>("tangent:0"), Corner<Vector4>("PerVertexLighting:0"));
        if (Vector3.Dot(surface.Normal, face.Normal) < 0.999f || !Finite(surface.Normal) ||
            !Finite(surface.AxisU) || !Finite(surface.AxisV) || !Finite(surface.Tangent) || !Finite(surface.Lighting) ||
            !float.IsFinite(surface.Scale.X) || !float.IsFinite(surface.Scale.Y))
            throw Unsupported("输入的面法线或投影数据无效。");
        for (int i = 3; i < surface.Points.Length; i++)
            if (Vector2.Distance(Uv(surface, surface.Points[i], false), face.Uv[i]) > 1e-5f)
                throw Unsupported("只支持面内线性 UV，分割后才能保留贴图映射。");
        return surface;
    }

    // Validate the stock graph and flags before changing stream lengths or removing any elements.
    private static void ValidateTemplate(Element value, Element template, HashSet<Guid> visited)
    {
        if (!visited.Add(value.ID) || value.Stub || value.ClassName != template.ClassName || value.Name != template.Name || value.Count != template.Count)
            throw Unsupported("存在未知或共享的网格字段。");
        foreach (var field in template)
        {
            if (!value.TryGetValue(field.Key, out var actual) || value.GetOverrideType(field.Key) != template.GetOverrideType(field.Key))
                throw Unsupported($"不支持网格字段 {field.Key}。");
            if (value.ClassName == "CMapMesh" && field.Key is "origin" or "nodeID" or "referenceID" or "randomSeed") continue;
            if (value.ClassName == "CDmePolygonMesh" && (ClosedMeshTopology.IndexFields.Contains(field.Key) || field.Key == "materials")) continue;
            if (value.ClassName == "CDmePolygonMeshDataArray" && field.Key == "size") continue;
            if (field.Key == "subdivisionLevels" || field.Key == "data" && value.Name is "flags:0" or "lightmapScaleBias:0")
            {
                if (actual is not IEnumerable<int> integers || integers.Any(i => i != 0)) throw Unsupported("不支持细分、边标记或特殊面标记。");
                continue;
            }
            if (field.Key == "data" && value.ClassName == "CDmePolygonMeshDataStream" && actual?.GetType() == field.Value?.GetType()) continue;
            if (field.Value is Element required && actual is Element element)
            {
                ValidateTemplate(element, required, visited);
                continue;
            }
            if (field.Value is IEnumerable<Element> expected && actual is IEnumerable<Element> members)
            {
                var pair = expected.Zip(members).ToArray();
                if (pair.Length != expected.Count() || pair.Length != members.Count()) throw Unsupported($"不支持 {field.Key} 的成员结构。");
                foreach (var (reference, member) in pair)
                    ValidateTemplate(member ?? throw Unsupported("网格含空引用。"), reference, visited);
                continue;
            }
            if (SemanticSnapshot.CanonicalValue(actual).ToJsonString() != SemanticSnapshot.CanonicalValue(field.Value).ToJsonString())
                throw Unsupported($"不支持网格字段 {field.Key} 的当前值。");
        }
    }

    private static IEnumerable<Patch> Outside(Contact contact, Surface face, Rect full)
    {
        var cut = contact.Region;
        var pieces = new[] { new Rect(full.U0, full.V0, cut.U0, full.V1), new Rect(cut.U1, full.V0, full.U1, full.V1),
            new Rect(cut.U0, full.V0, cut.U1, cut.V0), new Rect(cut.U0, cut.V1, cut.U1, full.V1) };
        foreach (var rect in pieces.Where(r => r.U1 > r.U0 && r.V1 > r.V0))
        {
            Vector3[] ring = [Point(contact, rect.U0, rect.V0), Point(contact, rect.U1, rect.V0),
                Point(contact, rect.U1, rect.V1), Point(contact, rect.U0, rect.V1)];
            if (C(face.Face.Normal, contact.Axis) < 0) Array.Reverse(ring);
            yield return new(face, ring);
        }
    }

    internal static Vector3[] Subdivide(Vector3[] ring, Vector3[] points)
    {
        var result = new List<Vector3>();
        for (int i = 0; i < ring.Length; i++)
        {
            var start = ring[i]; var end = ring[(i + 1) % ring.Length];
            result.Add(start);
            int[] moving = Enumerable.Range(0, 3).Where(axis => C(start, axis) != C(end, axis)).ToArray();
            if (moving.Length != 1) continue; // Rectangle cuts only introduce subdivisions on axis-aligned edges.
            int axis = moving[0];
            float x = C(start, axis), y = C(end, axis);
            result.AddRange(points.Where(p => C(p, U(axis)) == C(start, U(axis)) && C(p, V(axis)) == C(start, V(axis)) &&
                C(p, axis) > MathF.Min(x, y) && C(p, axis) < MathF.Max(x, y)).OrderBy(p => x < y ? C(p, axis) : -C(p, axis)));
        }
        return result.ToArray();
    }

    private static Surface? RectFace(Solid solid, int axis, float plane, bool positive) => solid.Faces.SingleOrDefault(face =>
        face.Points.Length == 4 && C(face.Face.Normal, axis) == (positive ? 1 : -1) &&
        face.Points.All(p => C(p, axis) == plane) && IsRectangle(face.Points, axis));
    private static bool IsRectangle(Vector3[] points, int axis)
    {
        var rect = Bounds(points, axis);
        return rect.Area > 0 && points.Distinct().Count() == 4 && points.All(p =>
            (C(p, U(axis)) == rect.U0 || C(p, U(axis)) == rect.U1) && (C(p, V(axis)) == rect.V0 || C(p, V(axis)) == rect.V1));
    }
    private static Rect Bounds(Vector3[] points, int axis) => new(points.Min(p => C(p, U(axis))), points.Min(p => C(p, V(axis))),
        points.Max(p => C(p, U(axis))), points.Max(p => C(p, V(axis))));
    private static int U(int axis) => (axis + 1) % 3;
    private static int V(int axis) => (axis + 2) % 3;
    private static float C(Vector3 v, int axis) => axis == 0 ? v.X : axis == 1 ? v.Y : v.Z;
    private static Vector3 Point(Contact contact, float u, float v) => contact.Axis switch
    {
        0 => new(contact.Plane, u, v), 1 => new(v, contact.Plane, u), _ => new(u, v, contact.Plane)
    };

    private static string VolumeRelation(Solid a, Solid b)
    {
        static IEnumerable<Vector3> Edges(Solid solid) => solid.Faces.SelectMany(face =>
            face.Points.Select((p, i) => face.Points[(i + 1) % face.Points.Length] - p));
        var axes = a.Faces.Concat(b.Faces).Select(f => f.Face.Normal).Concat(
            from ea in Edges(a) from eb in Edges(b) select Vector3.Cross(ea, eb));
        bool touches = false;
        foreach (var axis in axes.Where(n => n.LengthSquared() > 1e-12f).Select(Vector3.Normalize))
        {
            var pa = a.Points.Select(p => Dot(p - a.Origin, axis)).ToArray();
            var pb = b.Points.Select(p => Dot(p - a.Origin, axis)).ToArray();
            var width = Math.Min(pa.Max(), pb.Max()) - Math.Max(pa.Min(), pb.Min());
            if (width < -NearTolerance) return "gap";
            if (width <= NearTolerance) touches = true;
        }
        return touches ? "unsupported_contact" : "volume_overlap";
    }

    internal static Vector2 Uv(Surface surface, Vector3 point, bool keepOriginal = true)
    {
        int index = Array.IndexOf(surface.Points, point);
        if (keepOriginal && index >= 0) return surface.Face.Uv[index];
        var x = surface.Points[1] - surface.Points[0]; var y = surface.Points[2] - surface.Points[0];
        var p = point - surface.Points[0];
        var xx = Dot(x, x); var xy = Dot(x, y); var yy = Dot(y, y); var px = Dot(p, x); var py = Dot(p, y);
        var denominator = xx * yy - xy * xy;
        if (denominator <= 0) throw Unsupported("源面前三个顶点共线。");
        var uv = surface.Face.Uv;
        return uv[0] + (float)((px * yy - py * xy) / denominator) * (uv[1] - uv[0]) +
            (float)((py * xx - px * xy) / denominator) * (uv[2] - uv[0]);
    }

    private static Vector4 Rebase(Vector4 axis, Vector3 delta) => new(axis.X, axis.Y, axis.Z, axis.W +
        (float)Dot(new Vector3(axis.X, axis.Y, axis.Z), delta));
    internal static double Volume(IEnumerable<Vector3[]> rings, Vector3 reference) => rings.Sum(ring =>
        Enumerable.Range(1, ring.Length - 2).Sum(i => Triple(ring[0] - reference, ring[i] - reference, ring[i + 1] - reference))) / 6;
    private static double Triple(Vector3 a, Vector3 b, Vector3 c) =>
        a.X * ((double)b.Y * c.Z - (double)b.Z * c.Y) + a.Y * ((double)b.Z * c.X - (double)b.X * c.Z) + a.Z * ((double)b.X * c.Y - (double)b.Y * c.X);
    private static double Dot(Vector3 a, Vector3 b) => (double)a.X * b.X + (double)a.Y * b.Y + (double)a.Z * b.Z;
    private static bool Finite(Vector3 v) => float.IsFinite(v.X) && float.IsFinite(v.Y) && float.IsFinite(v.Z);
    private static bool Finite(Vector4 v) => Finite(new Vector3(v.X, v.Y, v.Z)) && float.IsFinite(v.W);
    private static QueryException Unsupported(string message) => new("CONTACT_MESH_NOT_SUPPORTED", message);
}
