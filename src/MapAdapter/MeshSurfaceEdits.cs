using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class MeshSurfaceEdits
{
    private const double Tolerance = 1d / 1024;
    // Square representative texture dimensions checked in the compiled VMAT DATA blocks.
    private static readonly Dictionary<string, (string Hash, int Pixels)> VerifiedTextureSizes = new(StringComparer.Ordinal)
    {
        ["materials/de_dust/hr_dust/hr_dust_plaster_01.vmat"] = ("43828DC363DBA82821FA9EDC7CEB7E7DF6ED1AF9AC1293A00DB89C27D601FC22", 2048),
        ["materials/cs_italy/cobblestone/italy_cobblestone_01.vmat"] = ("8ECBB28056C0AB86D74C6D5F5AB869AF8DFAADCF9CD090F35FC094545A4C240F", 2048),
        ["materials/cs_italy/plaster/plaster_clean_1.vmat"] = ("C2FC25839143CE1028D0CE508F2D0F17FBC01844FA8FED259488BAD77742145E", 2048),
        ["materials/cs_italy/plaster/italy_plaster_01.vmat"] = ("D92435B7CBD1CED600B21C04A14BC9532A94083980C7C48E8D19872E2CE56A6D", 2048),
        ["materials/cs_italy/stone/italy_stone_cladding_01.vmat"] = ("4A7E3574FA0B65062C97EB5303C368624A7A240F95FABE0819C149C8F84494DF", 2048),
        ["materials/cs_italy/ground/sidewalk_concrete_slabs_02.vmat"] = ("CD74CFEC7B65A7C4FB1603F971335E13C8CC97F8E9B245832C757AB32E51015B", 2048),
        ["materials/cbble/roof_tile_1/roof_tile_1a.vmat"] = ("FCC7E0ED64640972BE11146FB15697F9A4B32D01BF30C563FA59612AA6F2E74B", 2048)
    };
    private sealed record Projection(Vector3 Anchor, Vector3 U, Vector3 V, double TileU, double TileV, Vector2 Offset)
    {
        internal Vector2 At(Vector3 point) => new(
            (float)(Dot(point - Anchor, U) / TileU + Offset.X),
            (float)(Dot(point - Anchor, V) / TileV + Offset.Y));
    }

    private sealed record Selection(Element Mesh, IReadOnlyList<MeshFace> Faces, MeshFace[] Targets, Matrix4x4 Pose);

    internal static (Guid, List<object>) Apply(MapDocument doc, JsonElement operation)
    {
        var material = operation.TryGetProperty("material", out var name) ? name.GetString() : null;
        bool reproject = operation.TryGetProperty("projection", out var requested);
        if (material is null && !reproject) throw Invalid("至少指定材质或投影。");
        if (material is not null && !WorldGeometry.Materials(doc).Contains(material))
            throw Invalid("目标材质必须来自当前地图目录或已验证的材质列表。");
        var elements = doc.Data.AllElements.Where(e => !e.Stub).ToArray();
        var owners = IndexReferences(doc, elements);
        var selection = operation.GetProperty("selection");
        if (selection.GetArrayLength() is < 1 or > 8) throw Invalid("一次选择 1–8 个网格。");
        var targets = new List<Selection>();
        var seen = new HashSet<Guid>();
        foreach (var target in selection.EnumerateArray())
        {
            var id = target.GetProperty("meshId").GetGuid();
            if (!seen.Add(id)) throw Invalid("网格选择重复。");
            var mesh = elements.SingleOrDefault(e => e.ID == id && e.ClassName == "CMapMesh")
                ?? throw new QueryException("MESH_NOT_FOUND", "找不到指定 CMapMesh。");
            MeshInspection.ReadMesh(doc, mesh, out var faces, out var topology, allowOpen: true);
            if (!string.Equals(topology, target.GetProperty("topologyHash").GetString(), StringComparison.OrdinalIgnoreCase))
                throw new QueryException("MESH_TOPOLOGY_CHANGED", "面拓扑已变化，请重新检查网格。");
            var ids = target.GetProperty("faceIds").EnumerateArray().Select(v => v.GetInt32()).ToArray();
            if (ids.Length is < 1 or > 32 || ids.Distinct().Count() != ids.Length || ids.Any(i => i < 0 || i >= faces.Count))
                throw Invalid("面 ID 重复、越界或超出选面上限。");
            targets.Add(new(mesh, faces, ids.Select(i => faces[i]).ToArray(), StaticPose(mesh, owners)));
        }
        if (targets.Sum(t => t.Targets.Length) > 32 || targets.Sum(t => t.Targets.Sum(f => f.Corners.Length)) > 256)
            throw Invalid("一次最多编辑 32 个面、256 个面角。");

        Projection? shared = null;
        if (reproject)
        {
            var first = targets[0];
            var face = first.Targets[0];
            var normal = Normal(first, face);
            var point = Vector3.Transform(face.Vertices[0], first.Pose);
            foreach (var target in targets)
                foreach (var selected in target.Targets)
                    if (Vector3.DistanceSquared(Normal(target, selected), normal) > 1e-6f ||
                        selected.Vertices.Any(p => Math.Abs(Dot(Vector3.Transform(p, target.Pose) - point, normal)) > 0.01))
                        throw Invalid("共享投影要求所有选面共面且法线同向。");
            shared = ReadProjection(requested, normal);
        }
        var changes = new List<object>();
        foreach (var target in targets) Write(doc, target, owners, material, shared, changes);
        if (changes.Count == 0) throw new QueryException("NO_CHANGE", "所选面的材质已经一致。");
        return (targets[0].Mesh.ID, changes);
    }

    internal static Dictionary<Guid, List<(Element? Owner, string Field)>> IndexReferences(MapDocument doc, Element[] elements)
    {
        var references = new Dictionary<Guid, List<(Element?, string)>>();
        foreach (var owner in elements) Scan(owner, owner);
        Scan(doc.Data.PrefixAttributes, null);
        return references;

        void Scan(AttributeList attributes, Element? owner)
        {
            foreach (var field in attributes)
            {
                if (field.Value is Element child) Add(child, owner, field.Key);
                else if (field.Value is IEnumerable<Element> children)
                    foreach (var item in children)
                        if (item is not null) Add(item, owner, field.Key);
            }
        }

        void Add(Element child, Element? owner, string field)
        {
            if (!references.TryGetValue(child.ID, out var parents)) references[child.ID] = parents = [];
            parents.Add((owner, field));
        }
    }

    internal static Matrix4x4 StaticPose(Element mesh, Dictionary<Guid, List<(Element? Owner, string Field)>> references)
    {
        var current = mesh;
        var visited = new HashSet<Guid>();
        while (visited.Add(current.ID))
        {
            if (!references.TryGetValue(current.ID, out var parents) || parents.Count != 1 ||
                parents[0] is not (Element parent, "children"))
                break;
            current = parent;
            if (current.ClassName == "CMapWorld" && Field(mesh, "scales") is (null or Vector3 { X: 1, Y: 1, Z: 1 }) &&
                SpatialQuery.Transform(mesh) is Matrix4x4 pose && Matrix4x4.Invert(pose, out _))
                return pose;
            if (current.ClassName != "CMapGroup") break;
        }
        throw Unsupported("仅支持 world 或静态世界组下单独持有、未缩放的网格。");
    }

    private static void Write(MapDocument doc, Selection target, Dictionary<Guid, List<(Element? Owner, string Field)>> references,
        string? material, Projection? shared, List<object> changes)
    {
        Element Owned(Element owner, string key)
        {
            var child = Field(owner, key) as Element ?? throw Unsupported($"缺少 {key}。");
            RequireOwner(child, owner, key);
            return child;
        }
        void RequireOwner(Element child, Element owner, string key)
        {
            if (!references.TryGetValue(child.ID, out var parents) || parents.Count != 1 || parents[0] != (owner, key))
                throw Unsupported($"共享的 {key} 数据不能局部写入。");
        }
        IList<T> Stream<T>(Element domain, string name)
        {
            var streams = (Field(domain, "streams") as IEnumerable<Element>)?.Where(s => s is { Stub: false } && s.Name == name).ToArray();
            if (streams is not { Length: 1 } || Field(streams[0], "data") is not IList<T> values)
                throw Unsupported($"缺少数据流 {name}。");
            RequireOwner(streams[0], domain, "streams");
            return values;
        }
        var data = Owned(target.Mesh, "meshData");
        var faceData = Owned(data, "faceData");
        var names = data.GetArray<string>("materials") ?? throw Unsupported("缺少材质表。");
        var materials = Stream<int>(faceData, "materialindex:0");
        var scales = Stream<Vector2>(faceData, "textureScale:0");
        var u = Stream<Vector4>(faceData, "textureAxisU:0");
        var v = Stream<Vector4>(faceData, "textureAxisV:0");
        IList<Vector2>? uv = null;
        IList<Vector4>? tangents = null;
        var cornerCounts = new Dictionary<int, int>();
        if (shared is not null)
        {
            var corners = Owned(data, "faceVertexData");
            uv = Stream<Vector2>(corners, "texcoord:0");
            tangents = Stream<Vector4>(corners, "tangent:0");
            cornerCounts = data.GetArray<int>("edgeVertexDataIndices")!.GroupBy(c => c).ToDictionary(g => g.Key, g => g.Count());
        }
        foreach (var face in target.Targets)
        {
            var nextMaterial = material ?? face.Material;
            if (shared is null && nextMaterial == face.Material) continue;
            var pixels = TexturePixels(doc, nextMaterial);
            var slot = face.DataIndex;
            if (target.Faces.Count(f => f.DataIndex == slot) != 1 || slot >= scales.Count || slot >= u.Count || slot >= v.Count)
                throw Unsupported("面数据槽被共享或投影索引越界。");
            var world = face.Vertices.Select(p => Vector3.Transform(p, target.Pose)).ToArray();
            if (world.Any(p => !InRange(p, 32768))) throw Unsupported("世界坐标非有限或超出投影范围。");
            var normal = Normal(target, face);
            if (world.Any(p => Math.Abs(Dot(p - world[0], normal)) > 0.01)) throw Unsupported("选面不是平面。");
            var projection = shared ?? Fit(world, face.Uv);
            var (axisU, axisV, scale) = Encode(projection, pixels);
            var newUv = shared is null ? face.Uv : world.Select(projection.At).ToArray();
            ValidateEncodedUv(world, newUv, axisU, axisV, scale, pixels);
            if (shared is not null)
            {
                if (face.Corners.Any(c => cornerCounts[c] != 1 || c >= uv!.Count || c >= tangents!.Count))
                    throw Unsupported("面角数据槽被共享或索引越界。");
                Matrix4x4.Invert(target.Pose, out var inverse);
                var tangent = Vector3.Normalize(Vector3.TransformNormal(projection.U, inverse));
                var sign = Dot(Vector3.Cross(normal, projection.U), projection.V) < 0 ? -1 : 1;
                for (var i = 0; i < face.Corners.Length; i++)
                {
                    uv![face.Corners[i]] = newUv[i];
                    tangents![face.Corners[i]] = new Vector4(tangent, sign);
                }
            }
            var materialIndex = names.IndexOf(nextMaterial);
            if (materialIndex < 0)
            {
                materialIndex = names.Count;
                names.Add(nextMaterial);
            }
            materials[slot] = materialIndex;
            scales[slot] = scale;
            u[slot] = axisU;
            v[slot] = axisV;
            changes.Add(new { meshId = target.Mesh.ID, faceId = face.Id, oldMaterial = face.Material,
                material = nextMaterial, axisU = Values(axisU), axisV = Values(axisV), textureScale = new[] { scale.X, scale.Y },
                firstUv = new[] { newUv[0].X, newUv[0].Y } });
        }
    }

    internal static (Vector4 AxisU, Vector4 AxisV, Vector2 Scale) EncodePreservedUv(Vector3[] points, Vector2[] uv, int pixels)
    {
        var (u, v, scale) = Encode(Fit(points, uv), pixels);
        ValidateEncodedUv(points, uv, u, v, scale, pixels);
        return (u, v, scale);
    }

    private static (Vector4 AxisU, Vector4 AxisV, Vector2 Scale) Encode(Projection projection, int pixels) => (
        Axis(projection.U, projection.Anchor, projection.TileU, projection.Offset.X, pixels),
        Axis(projection.V, projection.Anchor, projection.TileV, projection.Offset.Y, pixels),
        new((float)(projection.TileU / pixels), (float)(projection.TileV / pixels)));

    private static void ValidateEncodedUv(Vector3[] points, Vector2[] uv, Vector4 u, Vector4 v, Vector2 scale, int pixels)
    {
        for (var i = 0; i < points.Length; i++)
        {
            var stored = new Vector2((float)Evaluate(points[i], u, scale.X, pixels), (float)Evaluate(points[i], v, scale.Y, pixels));
            if (!float.IsFinite(stored.X) || !float.IsFinite(stored.Y) || Vector2.Distance(stored, uv[i]) > Tolerance)
                throw Unsupported("现有或目标 UV 无法用 Hammer 投影参数准确表示。");
        }
    }

    internal static int TexturePixels(MapDocument doc, string material)
    {
        var devPixels = BoxGeometry.TexturePixels(material);
        if (devPixels > 0) return devPixels;
        if (MeshBlendEdits.MaterialPixels(doc, material) is int blendPixels) return blendPixels;
        if (VerifiedTextureSizes.TryGetValue(material, out var verified) &&
            doc.SelectedMaterialHashes.TryGetValue(material, out var hash) && hash == verified.Hash)
            return verified.Pixels;
        throw new QueryException("MATERIAL_DIMENSIONS_UNVERIFIED",
            "缺少已验证的目标材质纹理尺寸。请将受支持的实景材质加入 selectedMaterials 并核对资源版本。");
    }

    private static Projection ReadProjection(JsonElement input, Vector3 normal)
    {
        Vector3 anchor = Vector(input.GetProperty("anchor"), 32768);
        Vector3 direction = Vector(input.GetProperty("uDirection"), 1);
        var tile = Components(input.GetProperty("tileSize"), 2, 1, 32768);
        var offset = input.TryGetProperty("offset", out var o) ? Components(o, 2, -1024, 1024) : new float[2];
        var angle = input.TryGetProperty("rotationDegrees", out var degrees) ? degrees.GetDouble() : 0;
        if (!double.IsFinite(angle) || Math.Abs(angle) > 360 || direction.LengthSquared() < 1e-8f)
            throw Invalid("投影旋转或 U 方向无效。");
        var u = Vector3.Normalize(direction);
        var normalPart = Vector3.Dot(u, normal);
        if (Math.Abs(normalPart) > 0.001) throw Invalid("U 方向必须沿着选面。");
        u = Vector3.Normalize(u - normal * normalPart);
        var v = Vector3.Normalize(Vector3.Cross(u, normal));
        var (sin, cos) = double.SinCosPi(angle / 180);
        return new(anchor, (float)cos * u + (float)sin * v, (float)cos * v - (float)sin * u,
            tile[0], tile[1], new(offset[0], offset[1]));
    }

    private static Projection Fit(Vector3[] points, Vector2[] uv)
    {
        var edges = points.Select(p => p - points[0]).ToArray();
        var i = Enumerable.Range(1, edges.Length - 1).MaxBy(i => edges[i].LengthSquared());
        var j = Enumerable.Range(1, edges.Length - 1).MaxBy(j => Vector3.Cross(edges[i], edges[j]).LengthSquared());
        var a = edges[i];
        var b = edges[j];
        double aa = Dot(a, a), bb = Dot(b, b), ab = Dot(a, b), det = aa * bb - ab * ab;
        if (det <= 1e-10) throw Unsupported("无法从退化面拟合原 UV。");
        var dualA = (float)(bb / det) * a - (float)(ab / det) * b;
        var dualB = (float)(aa / det) * b - (float)(ab / det) * a;
        var d1 = uv[i] - uv[0];
        var d2 = uv[j] - uv[0];
        var u = d1.X * dualA + d2.X * dualB;
        var v = d1.Y * dualA + d2.Y * dualB;
        float sizeU = u.Length(), sizeV = v.Length();
        if (!float.IsFinite(sizeU) || !float.IsFinite(sizeV) || sizeU < 1e-8f || sizeV < 1e-8f ||
            Vector3.Cross(u / sizeU, v / sizeV).LengthSquared() < 1e-8f)
            throw Unsupported("原 UV 缺少二维覆盖，请提供投影。");
        return new(points[0], u / sizeU, v / sizeV, 1d / sizeU, 1d / sizeV, uv[0]);
    }

    private static Vector3 Normal(Selection target, MeshFace face) => Vector3.Normalize(Vector3.TransformNormal(face.Normal, target.Pose));
    private static bool InRange(Vector3 v, float limit) => Math.Abs(v.X) <= limit && Math.Abs(v.Y) <= limit && Math.Abs(v.Z) <= limit;
    private static double Dot(Vector3 a, Vector3 b) => (double)a.X * b.X + (double)a.Y * b.Y + (double)a.Z * b.Z;
    // Hammer stores scale in world units per texel, and the fourth axis component in texels.
    private static Vector4 Axis(Vector3 axis, Vector3 anchor, double tile, float offset, int pixels)
        => new(axis, (float)((offset - Dot(anchor, axis) / tile) * pixels));
    private static double Evaluate(Vector3 point, Vector4 axis, float scale, int pixels)
        => (Dot(point, new(axis.X, axis.Y, axis.Z)) / scale + axis.W) / pixels;
    private static float[] Values(Vector4 v) => [v.X, v.Y, v.Z, v.W];
    private static Vector3 Vector(JsonElement input, float limit)
    {
        var v = Components(input, 3, -limit, limit);
        return new(v[0], v[1], v[2]);
    }
    private static float[] Components(JsonElement input, int length, float min, float max)
    {
        var values = input.EnumerateArray().Select(x => x.GetSingle()).ToArray();
        if (values.Length != length || values.Any(v => !float.IsFinite(v) || v < min || v > max))
            throw Invalid("投影坐标或比例超出支持范围。");
        return values;
    }
    private static object? Field(Element e, string key) => e.TryGetValue(key, out var value) ? value : null;
    private static QueryException Invalid(string message) => new("INVALID_ARGUMENT", message);
    private static QueryException Unsupported(string message) => new("MESH_SURFACE_NOT_SUPPORTED", message);
}
