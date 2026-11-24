using System.Globalization;
using System.Numerics;
using System.Text.Json;
using Datamodel;
using DM = Datamodel.Datamodel;

namespace Cs2MapAdapter;

internal sealed record MeshIdentity(Guid[] Ids, int NodeId, string ReferenceId);
internal static class BoxGeometry
{
    internal const int ElementCount = 20;
    internal static DM LoadMeshTemplate()
    {
        using var stream = typeof(BoxGeometry).Assembly.GetManifestResourceStream("MapAdapter.BoxMesh.kv2")!;
        return DM.Load(stream, Datamodel.Codecs.DeferredMode.Disabled);
    }
    internal static bool Supports(string? cls) => cls is "func_button" or "trigger_multiple" or "trigger_hurt" or "trigger_soundscape"
        or "func_brush" or "func_movelinear" or "func_buyzone" or "func_bomb_target" or "post_processing_volume";

    internal static Vector3 Size(JsonElement op)
    {
        var size = PointFields.Vector(op.GetProperty("size"));
        var origin = PointFields.Vector(op.GetProperty("origin"));
        var lo = origin - size / 2; var hi = origin + size / 2;
        if (size.X is < 0.125f or > 32768 || size.Y is < 0.125f or > 32768 || size.Z is < 0.125f or > 32768
            || lo.X >= hi.X || lo.Y >= hi.Y || lo.Z >= hi.Z)
            throw new QueryException("INVALID_SIZE", "长方体尺寸无效或角点超出 float32 有效精度。");
        return size;
    }

    internal static Element Create(MapDocument doc, PointPlan plan)
    {
        var op = plan.Operation;
        var className = op.GetProperty("className").GetString();
        var material = className switch
        {
            "func_button" or "func_brush" => "materials/dev/reflectivity_30.vmat",
            "func_movelinear" => "materials/tools/toolsinvisible.vmat",
            "post_processing_volume" => "materials/tools_postprocess_volume.vmat",
            _ => "materials/tools/toolstrigger.vmat"
        };
        if (op.TryGetProperty("material", out var requested))
        {
            var name = requested.GetString()!;
            var valid = className == "func_brush" && name == "materials/tools/toolsblockbullets_cs.vmat" ||
                className == "func_button" && name == "materials/tools/toolsinvisible.vmat" &&
                WorldGeometry.Materials(doc).Contains(name);
            if (!valid) throw new QueryException("MATERIAL_NOT_FOUND", "请求的刷体材质不在该实体的支持范围内。");
            material = name;
        }
        return Create(doc, plan.Mesh!, op, material, plan.RandomSeed, new QAngle());
    }

    internal static object Reshape(MapDocument doc, Element mesh, JsonElement op)
    {
        QueryException Unsupported() => new("BOX_NOT_SUPPORTED", "需要与已验证模板拓扑一致的单材质、中心对称世界长方体。");
        if (mesh.ClassName != "CMapMesh" || mesh["meshData"] is not Element data ||
            SpatialQuery.Transform(mesh) is not Matrix4x4 matrix || op.GetProperty("anchor").GetString() != "center") throw Unsupported();
        using var template = LoadMeshTemplate();
        var reference = (Element)template.Root!["meshData"]!;
        foreach (var pair in reference.Where(a => a.Value is IEnumerable<int>))
            if (!data.TryGetValue(pair.Key, out var v) || v is not IEnumerable<int> indices ||
                !indices.SequenceEqual((IEnumerable<int>)pair.Value!)) throw Unsupported();
        Element Position(Element polygon)
        {
            if (polygon["vertexData"] is not Element vd || vd["streams"] is not IEnumerable<Element> streams)
                throw Unsupported();
            return streams.SingleOrDefault(s => s.Name == "position:0") ?? throw Unsupported();
        }
        var signs = Position(reference).GetArray<Vector3>("data")!;
        var vertices = Position(data).GetArray<Vector3>("data") ?? throw Unsupported();
        var materials = data.GetArray<string>("materials");
        if (vertices.Count != signs.Count || materials?.Count != 1) throw Unsupported();
        var half = Vector3.Abs(vertices[0]);
        if (!(half.X > 0 && half.Y > 0 && half.Z > 0) || vertices.Where((v,i) => v != signs[i]*half).Any()) throw Unsupported();
        var before = SpatialQuery.MeshBounds(mesh, matrix) ?? throw Unsupported();
        var oldMaterial = materials[0];
        var size = half * 2;
        if (op.TryGetProperty("size", out var dimensions))
        {
            size = PointFields.Vector(dimensions);
            if (size.X is < 0.125f or > 32768 || size.Y is < 0.125f or > 32768 || size.Z is < 0.125f or > 32768)
                throw new QueryException("INVALID_SIZE", "边长范围为 0.125–32768。");
        }
        if (op.TryGetProperty("material", out var material))
        {
            var name = material.GetString()!;
            if (!WorldGeometry.Materials(doc).Contains(name)) throw new QueryException("MATERIAL_NOT_FOUND", "请选择目录材质。");
            materials[0] = name;
        }
        var templateUvs = Stream<Vector2>(reference, "faceVertexData", "texcoord:0");
        var legacyUvs = Stream<Vector2>(data, "faceVertexData", "texcoord:0").SequenceEqual(templateUvs);
        ResizeFaces(data, signs, vertices, half, size / 2, legacyUvs, oldMaterial, materials[0]);
        var after = SpatialQuery.MeshBounds(mesh, matrix) ?? throw Unsupported();
        var vec = LayoutEdits.Vector;
        return new { oldSize = vec(half*2), size = vec(size), oldMaterial, material = materials[0], faces = "all",
            oldBounds = new { min = vec(before.Min), max = vec(before.Max) }, bounds = new { min = vec(after.Min), max = vec(after.Max) } };
    }

    internal static Element Create(MapDocument doc, MeshIdentity identity, JsonElement op, string material, int seed, QAngle angles)
        => CreateFromMeshTemplate(doc, identity, PointFields.Vector(op.GetProperty("origin")), material, seed, angles, data =>
        {
            var vertices = Stream<Vector3>(data, "vertexData", "position:0");
            ResizeFaces(data, vertices.ToArray(), vertices, Vector3.One, Size(op) / 2, true, material, material);
        });

    internal static void SetFaceMaterial(Element mesh, Vector3 normal, string material)
    {
        var data = (Element)mesh["meshData"]!;
        var faceEdges = data.GetArray<int>("faceEdgeIndices")!;
        var corners = data.GetArray<int>("edgeVertexDataIndices")!;
        var normals = Stream<Vector3>(data, "faceVertexData", "normal:0");
        var face = Enumerable.Range(0, faceEdges.Count).Single(i => normals[corners[faceEdges[i]]] == normal);
        var materials = data.GetArray<string>("materials")!;
        Stream<int>(data, "faceData", "materialindex:0")[face] = materials.Count;
        materials.Add(material);
    }

    internal static Element CreateFromMeshTemplate(MapDocument doc, MeshIdentity identity, Vector3 origin,
        string material, int seed, QAngle angles, Action<Element> writeMeshData)
    {
        using var template = LoadMeshTemplate();
        var elements = template.AllElements.OrderBy(e => e.ID).ToArray();
        if (elements.Length != ElementCount) throw new InvalidDataException("长方体模板版本不匹配。");
        var mesh = template.Root!;
        var data = (Element)mesh["meshData"]!;
        writeMeshData(data);
        data.GetArray<string>("materials")![0] = material;
        mesh["origin"] = origin;
        mesh["nodeID"] = identity.NodeId;
        mesh["referenceID"] = ulong.Parse(identity.ReferenceId, CultureInfo.InvariantCulture);
        mesh["angles"] = angles;
        mesh["randomSeed"] = seed;
        for (int i = 0; i < elements.Length; i++) elements[i].ID = identity.Ids[i];
        return doc.Data.ImportElement(mesh, DM.ImportRecursionMode.Recursive, DM.ImportOverwriteMode.None)
            ?? throw new QueryException("MESH_IMPORT_FAILED", "无法导入网格。");
    }

    internal static IList<T> Stream<T>(Element data, string domain, string name)
    {
        if (data.TryGetValue(domain, out var value) && value is Element container &&
            container.TryGetValue("streams", out var raw) && raw is IEnumerable<Element> streams &&
            streams.FirstOrDefault(s => s.Name == name) is Element stream &&
            stream.TryGetValue("data", out var array) && array is IList<T> values) return values;
        throw new QueryException("BOX_NOT_SUPPORTED", $"缺少长方体数据流 {domain}.{name}。");
    }

    // The Hammer reference walls repeat the two dev textures every 64 map units.
    internal const float TileSize = 64;
    internal static int TexturePixels(string material) => material switch
    {
        "materials/dev/reflectivity_30.vmat" => 512,
        "materials/dev/dev_measuregeneric01.vmat" => 128,
        _ => 0
    };

    private static void ResizeFaces(Element data, IList<Vector3> signs, IList<Vector3> vertices,
        Vector3 oldHalf, Vector3 newHalf, bool project, string oldMaterial, string material)
    {
        var uv = Stream<Vector2>(data, "faceVertexData", "texcoord:0");
        var scales = Stream<Vector2>(data, "faceData", "textureScale:0");
        var u = Stream<Vector4>(data, "faceData", "textureAxisU:0");
        var v = Stream<Vector4>(data, "faceData", "textureAxisV:0");
        if (uv.Count != 24 || scales.Count != 6 || u.Count != 6 || v.Count != 6)
            throw new QueryException("BOX_NOT_SUPPORTED", "长方体需要六个面的投影数据和 24 个面角 UV。");
        var oldUv = uv.ToArray();
        var sizeRatio = newHalf / oldHalf;
        var pixels = TexturePixels(material);
        var oldPixels = TexturePixels(oldMaterial);
        // Both callers have verified template topology: faceDataIndices and vertexDataIndices are identity.
        var faces = data.GetArray<int>("faceEdgeIndices")!;
        var next = data.GetArray<int>("edgeNextIndices")!;
        var corners = data.GetArray<int>("edgeVertexDataIndices")!;
        var positions = data.GetArray<int>("edgeVertexIndices")!;
        for (int face = 0; face < faces.Count; face++)
        {
            if (project && pixels > 0) scales[face] = new Vector2(TileSize / pixels);
            else if (oldPixels > 0 && pixels > 0 && oldPixels != pixels) scales[face] *= (float)oldPixels / pixels;
            var edge = faces[face];
            for (int i = 0; i < 4; i++, edge = next[edge])
            {
                var sign = signs[positions[edge]];
                var corner = corners[edge];
                if (project)
                {
                    var point = new Vector4(sign * newHalf, 0);
                    uv[corner] = new Vector2(Vector4.Dot(point,u[face]), Vector4.Dot(point,v[face])) / TileSize;
                }
                else if (oldHalf != newHalf)
                {
                    // Re-evaluate the authored quad mapping around its center; keep rotation, offset and seams.
                    var right = next[edge];
                    var opposite = next[right];
                    var left = next[opposite];
                    float Weight(int neighbor)
                    {
                        var axis = Vector3.Abs(sign - signs[positions[neighbor]]) / 2;
                        return (1 - Vector3.Dot(axis,sizeRatio)) / 2;
                    }
                    float x = Weight(right), y = Weight(left);
                    uv[corner] = Vector2.Lerp(Vector2.Lerp(oldUv[corner],oldUv[corners[right]],x),
                        Vector2.Lerp(oldUv[corners[left]],oldUv[corners[opposite]],x),y);
                }
            }
        }
        for (int i = 0; i < vertices.Count; i++) vertices[i] = signs[i] * newHalf;
    }
}
