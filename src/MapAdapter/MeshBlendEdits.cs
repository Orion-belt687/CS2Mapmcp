using System.Numerics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class MeshBlendEdits
{
    private const string Blend = "VertexPaintBlendParams";
    private const string Tint = "VertexPaintTintColor";
    private const string Lighting = "PerVertexLighting";

    // Verified against the compiled VMAT's shader, layers, and representative texture size.
    private static readonly Dictionary<string, (string Hash, int Pixels)> Profiles = new(StringComparer.Ordinal)
    {
        ["materials/cs_italy/plaster/italy_plaster_damaged_blend_01.vmat"] =
            ("2FE85DDD45F102A36BBA6B7ED4CC8A6596091D884B6E5D0FC181A015F27D3EB2", 2048),
        ["materials/de_train/hr_train_s2/hrts2_blend_stucco01-grime.vmat"] =
            ("2A5ADC513522384BC950754D03A41360EE89E0D1D38E399A67DAC5771DF17C2E", 4096),
    };

    internal static int? MaterialPixels(MapDocument doc, string material) =>
        Profiles.TryGetValue(material, out var profile) &&
        doc.SelectedMaterialHashes.TryGetValue(material, out var hash) && hash == profile.Hash
            ? profile.Pixels : null;

    private sealed record Patch(MeshFace Face, int Corner, int Level);
    private static QueryException Unsupported(string message) => new("MESH_BLEND_UNSUPPORTED", message);
    private static object? Field(Element e, string key) => e.TryGetValue(key, out var value) ? value : null;
    private static T[] Samples<T>(Element stream) => Field(stream, "data") is IEnumerable<T> values
        ? values.ToArray() : throw Unsupported($"无法读取 {stream.Name} 数据。");

    internal static (Guid, object) Apply(MapDocument doc, JsonElement op)
    {
        var material = op.GetProperty("material").GetString()!;
        if (MaterialPixels(doc, material) is null)
            throw new QueryException("BLEND_MATERIAL_UNVERIFIED", "材质及其编译资源哈希须符合混合材质登记，并通过 selectedMaterials 绑定。");
        var meshId = op.GetProperty("meshId").GetGuid();
        var elements = doc.Data.AllElements.Where(e => !e.Stub).ToArray();
        var mesh = elements.SingleOrDefault(e => e.ID == meshId && e.ClassName == "CMapMesh")
            ?? throw new QueryException("MESH_NOT_FOUND", "找不到指定 CMapMesh。");
        MeshInspection.ReadMesh(doc, mesh, out var faces, out var topologyHash);
        if (!string.Equals(topologyHash, op.GetProperty("topologyHash").GetString(), StringComparison.OrdinalIgnoreCase))
            throw new QueryException("MESH_TOPOLOGY_CHANGED", "面拓扑已变化，请重新检查网格。");
        var faceIds = op.GetProperty("faceIds").EnumerateArray().Select(v => v.GetInt32()).ToHashSet();
        if (faceIds.Count is < 1 or > 8 || faceIds.Any(id => id < 0 || id >= faces.Count))
            throw Unsupported("一次选择 1 至 8 个有效面。");
        var owners = MeshSurfaceEdits.IndexReferences(doc, elements);
        MeshSurfaceEdits.StaticPose(mesh, owners);

        void RequireOwner(Element child, Element owner, string field)
        {
            if (!owners.TryGetValue(child.ID, out var parents) || parents.Count != 1 || parents[0] != (owner, field))
                throw Unsupported($"不能修改共享的 {field} 数据。");
        }
        Element Owned(Element owner, string field)
        {
            var child = Field(owner, field) as Element ?? throw Unsupported($"缺少 {field}。");
            RequireOwner(child, owner, field);
            return child;
        }
        Element? FindStream(Element domain, string semantic)
        {
            var found = Streams(domain).Where(s => s.Name == semantic + ":0").ToArray();
            if (found.Length > 1) throw Unsupported($"重复的数据流 {semantic}。");
            if (found.Length == 0) return null;
            RequireOwner(found[0], domain, "streams");
            return found[0];
        }
        Element RequiredStream(Element domain, string semantic) =>
            FindStream(domain, semantic) ?? throw Unsupported($"缺少数据流 {semantic}。");
        var used = elements.Select(e => e.ID).ToHashSet();
        Element New(string name, string type, string role)
        {
            var id = new Guid(SHA256.HashData(Encoding.UTF8.GetBytes($"{meshId}:paint_mesh_blend:{role}")).AsSpan(0, 16));
            if (!used.Add(id)) throw Unsupported("混合数据 ID 已被占用。");
            return new Element(doc.Data, name, id, type);
        }
        Element AddStream(Element domain, string role, string semantic, string standard, int location, int flags, object values)
        {
            var stream = New(semantic + ":0", "CDmePolygonMeshDataStream", role);
            stream["standardAttributeName"] = standard;
            stream["semanticName"] = semantic;
            stream["semanticIndex"] = 0;
            stream["vertexBufferLocation"] = location;
            stream["dataStateFlags"] = flags;
            stream["subdivisionBinding"] = null;
            stream["data"] = values;
            Streams(domain).Add(stream);
            return stream;
        }
        void Bind(Element stream, int dataType, int index, int source)
        {
            if (Field(stream, "subdivisionBinding") is not null) throw Unsupported("原数据流已有细分绑定。");
            var binding = New("subdivisionBinding", "CDmePolygonMeshSubdivisiondataBinding", stream.Name + ":binding");
            binding["targetDataType"] = dataType;
            binding["targetStreamIndex"] = index;
            binding["streamSourceType"] = source;
            stream["subdivisionBinding"] = binding;
        }

        var data = Owned(mesh, "meshData");
        var corners = Owned(data, "faceVertexData");
        var sub = Owned(data, "subdivisionData");
        var levels = sub.GetArray<int>("subdivisionLevels") ?? throw Unsupported("缺少细分级别。");
        var allCorners = faces.SelectMany(f => f.Corners).ToArray();
        if (Field(corners, "size") is not int cornerCount || levels.Count != cornerCount ||
            !allCorners.Order().SequenceEqual(Enumerable.Range(0, cornerCount)))
            throw Unsupported("要求互不共享且连续的面角索引。");
        var selected = faces.Where(f => faceIds.Contains(f.Id)).ToArray();
        int? requestedLevel = op.TryGetProperty("subdivisionLevel", out var level) ? level.GetInt32() : null;
        bool initialize = levels.All(l => l == 0);
        if (initialize && requestedLevel is not (>= 1 and <= 5))
            throw Unsupported("首次涂刷须指定 subdivisionLevel（1 至 5）。");
        if (!initialize && selected.Any(f => f.Corners.Any(c => levels[c] == 0 ||
                requestedLevel.HasValue && levels[c] != requestedLevel.Value)))
            throw Unsupported("已有细分时只能重涂已有细分面并保留级别。");
        if (!initialize && selected.Any(f => f.Material != material))
            throw Unsupported("已有细分时须使用选面当前的混合材质。");
        if (initialize)
            foreach (var c in selected.SelectMany(f => f.Corners)) levels[c] = requestedLevel!.Value;

        var patches = new List<Patch>();
        foreach (var face in faces)
        {
            var faceLevel = levels[face.Corners[0]];
            if (faceLevel == 0 && face.Corners.All(c => levels[c] == 0)) continue;
            if (face.Corners.Length != 4 || faceLevel is < 1 or > 5 || face.Corners.Any(c => levels[c] != faceLevel) ||
                !PlanarConvex(face))
                throw Unsupported("只支持级别一致的平面凸四边面细分。");
            for (int i = 0; i < 4; i++) patches.Add(new(face, i, faceLevel));
        }
        patches.Sort((a, b) => a.Face.Corners[a.Corner].CompareTo(b.Face.Corners[b.Corner]));
        int count = patches.Sum(p => GridWidth(p.Level) * GridWidth(p.Level));
        if (count > 16_384) throw Unsupported("细分网格超过 16,384 个采样点。");

        var brush = op.GetProperty("brush");
        var start = ReadPoint(brush.GetProperty("start"));
        var end = brush.TryGetProperty("end", out var endPoint) ? ReadPoint(endPoint) : start;
        float radius = brush.GetProperty("radius").GetSingle();
        float hardness = brush.GetProperty("hardness").GetSingle();
        float strength = brush.GetProperty("strength").GetSingle();
        var mode = brush.TryGetProperty("mode", out var modeValue) ? modeValue.GetString() : "paint";

        var subUv = FindStream(sub, "texcoord");
        var displacement = FindStream(sub, "displacement");
        var existingBlend = FindStream(corners, Blend);
        var baseWeights = existingBlend is null ? new Vector4[cornerCount] : Samples<Vector4>(existingBlend);
        var refinedBlend = FindStream(sub, Blend);
        var oldUv = subUv is null ? [] : Samples<Vector2>(subUv);
        var oldDisplacement = displacement is null ? [] : Samples<Vector3>(displacement);
        if (baseWeights.Length != cornerCount || (initialize
            ? (Streams(sub).Count != 0 && (Streams(sub).Count != 2 || subUv is null || displacement is null)) ||
                oldUv.Length != 0 || oldDisplacement.Length != 0 || existingBlend is not null
            : existingBlend is null || refinedBlend is null || oldUv.Length != count ||
                oldDisplacement.Length != count || oldDisplacement.Any(v => v != Vector3.Zero)))
            throw Unsupported("细分数据与已验证的平面布局不一致。");
        var denseWeights = refinedBlend is null ? new Vector4[count] : Samples<Vector4>(refinedBlend);
        if (denseWeights.Length != count) throw Unsupported("细分混合数据长度不匹配。");
        if (!initialize)
        {
            var binding = Owned(existingBlend!, "subdivisionBinding");
            var vectorStreams = Streams(sub).Where(s => Field(s, "data") is IEnumerable<Vector4>).ToArray();
            if (Field(binding, "targetDataType") is not 3 || Field(binding, "streamSourceType") is not 0 ||
                Field(binding, "targetStreamIndex") is not int index || index < 0 ||
                index >= vectorStreams.Length || vectorStreams[index] != refinedBlend)
                throw Unsupported("细分混合数据绑定不匹配。");
        }

        var sampledUv = new Vector2[count];
        var affected = new Dictionary<int, (int Count, float Min, float Max)>();
        int offset = 0;
        foreach (var patch in patches)
        {
            var face = patch.Face;
            int c = patch.Corner, next = (c + 1) % 4, prev = (c + 3) % 4;
            int width = GridWidth(patch.Level);
            var uvCenter = face.Uv.Aggregate(Vector2.Zero, (a, b) => a + b) / 4;
            var center = face.Vertices.Aggregate(Vector3.Zero, (a, b) => a + b) / 4;
            for (int row = 0; row < width; row++)
            for (int col = 0; col < width; col++, offset++)
            {
                float u = col / (float)(width - 1), v = row / (float)(width - 1);
                var uv = Vector2.Lerp(Vector2.Lerp(face.Uv[c], (face.Uv[c] + face.Uv[next]) / 2, u),
                    Vector2.Lerp((face.Uv[c] + face.Uv[prev]) / 2, uvCenter, u), v);
                sampledUv[offset] = uv;
                if (!initialize && !(Vector2.DistanceSquared(uv, oldUv[offset]) <= 1e-6f))
                    throw Unsupported("已有细分 UV 不符合已验证的采样顺序。");
                if (!faceIds.Contains(face.Id)) continue;
                var point = Vector3.Lerp(Vector3.Lerp(face.Vertices[c], (face.Vertices[c] + face.Vertices[next]) / 2, u),
                    Vector3.Lerp((face.Vertices[c] + face.Vertices[prev]) / 2, center, u), v);
                float influence = Falloff(point, start, end, radius, hardness);
                var weights = denseWeights[offset];
                if (influence > 0)
                {
                    weights.X = mode switch
                    {
                        "erase" => weights.X * (1 - influence * strength),
                        "replace" => float.Lerp(weights.X, strength, influence),
                        _ => float.Lerp(weights.X, 1, influence * strength),
                    };
                    if (weights.X != denseWeights[offset].X)
                    {
                        var stats = affected.GetValueOrDefault(face.Id, (Count: 0, Min: 1f, Max: 0f));
                        affected[face.Id] = (stats.Count + 1, MathF.Min(stats.Min, weights.X), MathF.Max(stats.Max, weights.X));
                    }
                    denseWeights[offset] = weights;
                }
                if (u == 0 && v == 0 && influence > 0) baseWeights[face.Corners[c]].X = weights.X;
            }
        }
        if (affected.Count == 0) throw new QueryException("NO_CHANGE", "笔刷没有改变任何细分采样点。");

        var changedMaterialIds = selected.Where(f => f.Material != material).Select(f => f.Id).ToArray();
        if (changedMaterialIds.Length != 0)
        {
            var selection = new[] { new { meshId, topologyHash, faceIds = changedMaterialIds } };
            MeshSurfaceEdits.Apply(doc, JsonSerializer.SerializeToElement(new { selection, material }));
        }
        if (initialize)
        {
            var vertexDomain = Owned(data, "vertexData");
            var tint = FindStream(corners, Tint) ?? AddStream(corners, "base-tint", Tint, "", 1, 1,
                Fill(new Vector4Array(), Enumerable.Repeat(Vector4.One, cornerCount)));
            var lighting = RequiredStream(corners, Lighting);
            existingBlend = AddStream(corners, "base-blend", Blend, "", 1, 1, new Vector4Array());
            var tintValues = Samples<Vector4>(tint);
            var lightingValues = Samples<Vector4>(lighting);
            if (tintValues.Length != cornerCount || lightingValues.Length != cornerCount ||
                tintValues.Any(v => v != Vector4.One) || lightingValues.Any(v => v != new Vector4(1, 1, 1, 0)))
                throw Unsupported("初次细分要求默认顶点色与光照数据。");
            subUv ??= AddStream(sub, "dense-uv", "texcoord", "texcoord", 0, 1, new Vector2Array());
            displacement ??= AddStream(sub, "dense-displacement", "displacement", "displacement", 0, 3, new Vector3Array());
            subUv["dataStateFlags"] = 1;
            subUv["data"] = Fill(new Vector2Array(), sampledUv);
            displacement["dataStateFlags"] = 3;
            displacement["data"] = Fill(new Vector3Array(), Enumerable.Repeat(Vector3.Zero, count));
            AddStream(sub, "dense-tint", Tint, "", 0, 1, Fill(new Vector4Array(), Enumerable.Repeat(Vector4.One, count)));
            refinedBlend = AddStream(sub, "dense-blend", Blend, "", 0, 1, new Vector4Array());
            AddStream(sub, "dense-lighting", Lighting, "", 0, 1, Fill(new Vector4Array(), Enumerable.Repeat(new Vector4(1, 1, 1, 0), count)));
            Bind(RequiredStream(vertexDomain, "position"), -1, -1, 1);
            Bind(RequiredStream(corners, "texcoord"), 1, 0, 0);
            Bind(RequiredStream(corners, "normal"), -1, -1, 2);
            Bind(RequiredStream(corners, "tangent"), -1, -1, 3);
            Bind(tint, 3, 0, 0);
            Bind(existingBlend, 3, 1, 0);
            Bind(lighting, 3, 2, 0);
        }
        existingBlend!["data"] = Fill(new Vector4Array(), baseWeights);
        refinedBlend!["data"] = Fill(new Vector4Array(), denseWeights);
        return (meshId, new { material, shader = "csgo_environment_blend.vfx", channel = "layer2/X", sampleCount = count,
            faces = selected.Select(f => new { faceId = f.Id, subdivisionLevel = levels[f.Corners[0]],
                editedSamples = affected.GetValueOrDefault(f.Id).Count,
                changedWeightRange = affected.TryGetValue(f.Id, out var stats) ? new[] { stats.Min, stats.Max } : null }) });
    }

    private static IList<Element> Streams(Element domain) =>
        domain.GetArray<Element>("streams") ?? throw Unsupported("缺少数据流列表。");
    private static IList<T> Fill<T>(IList<T> array, IEnumerable<T> values)
    {
        foreach (var value in values) array.Add(value);
        return array;
    }
    private static int GridWidth(int level) => (1 << (level - 1)) + 1;
    private static Vector3 ReadPoint(JsonElement value)
    {
        var v = value.EnumerateArray().Select(x => x.GetSingle()).ToArray();
        return new(v[0], v[1], v[2]);
    }
    private static bool PlanarConvex(MeshFace face)
    {
        var v = face.Vertices;
        return v.All(p => MathF.Abs(Vector3.Dot(p - v[0], face.Normal)) < 0.01f) &&
            Enumerable.Range(0, 4).All(i => Vector3.Dot(Vector3.Cross(
                v[(i + 1) % 4] - v[i], v[(i + 2) % 4] - v[(i + 1) % 4]), face.Normal) > 0);
    }
    private static float Falloff(Vector3 point, Vector3 start, Vector3 end, float radius, float hardness)
    {
        var stroke = end - start;
        var t = stroke == Vector3.Zero ? 0 : Math.Clamp(Vector3.Dot(point - start, stroke) / stroke.LengthSquared(), 0, 1);
        var distance = Vector3.Distance(point, start + stroke * t);
        if (distance >= radius) return 0;
        if (distance <= radius * hardness) return 1;
        float fade = (radius - distance) / (radius * (1 - hardness));
        return fade * fade * (3 - 2 * fade);
    }
}
