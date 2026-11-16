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
    internal static bool Supports(string? cls) => cls is "func_button" or "trigger_multiple" or "trigger_hurt"
        or "func_brush" or "func_buyzone" or "func_bomb_target";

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
        var material = op.GetProperty("className").GetString() is "func_button" or "func_brush"
            ? "materials/dev/reflectivity_30.vmat" : "materials/tools/toolstrigger.vmat";
        return Create(doc, plan.Mesh!, op, material, plan.RandomSeed, new QAngle());
    }

    internal static object Reshape(MapDocument doc, Element mesh, JsonElement op)
    {
        QueryException Unsupported() => new("BOX_NOT_SUPPORTED", "需要与已验证模板拓扑一致的单材质、中心对称世界长方体。");
        if (mesh.ClassName != "CMapMesh" || mesh["meshData"] is not Element data ||
            SpatialQuery.Transform(mesh) is not Matrix4x4 matrix || op.GetProperty("anchor").GetString() != "center") throw Unsupported();
        using var stream = typeof(BoxGeometry).Assembly.GetManifestResourceStream("MapAdapter.BoxMesh.kv2")!;
        using var template = DM.Load(stream, Datamodel.Codecs.DeferredMode.Disabled);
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
            for (int i = 0; i < vertices.Count; i++) vertices[i] = signs[i] * (size / 2);
        }
        if (op.TryGetProperty("material", out var material))
        {
            var name = material.GetString()!;
            if (!WorldGeometry.Materials(doc).Contains(name)) throw new QueryException("MATERIAL_NOT_FOUND", "请选择目录材质。");
            materials[0] = name;
        }
        var after = SpatialQuery.MeshBounds(mesh, matrix) ?? throw Unsupported();
        var vec = LayoutEdits.Vector;
        return new { oldSize = vec(half*2), size = vec(size), oldMaterial, material = materials[0], faces = "all",
            oldBounds = new { min = vec(before.Min), max = vec(before.Max) }, bounds = new { min = vec(after.Min), max = vec(after.Max) } };
    }

    internal static Element Create(MapDocument doc, MeshIdentity identity, JsonElement op, string material, int seed, QAngle angles)
    {
        using var stream = typeof(BoxGeometry).Assembly.GetManifestResourceStream("MapAdapter.BoxMesh.kv2")!;
        using var template = DM.Load(stream, Datamodel.Codecs.DeferredMode.Disabled);
        var elements = template.AllElements.OrderBy(e => e.ID).ToArray();
        if (elements.Length != ElementCount) throw new InvalidDataException("长方体模板版本不匹配。");
        var mesh = template.Root!;
        var half = Size(op) / 2;
        var vertices = elements.Single(e => e.Name == "position:0").GetArray<Vector3>("data")!;
        for (int i = 0; i < vertices.Count; i++) vertices[i] *= half;
        var data = (Element)mesh["meshData"]!;
        data.GetArray<string>("materials")![0] = material;
        mesh["origin"] = PointFields.Vector(op.GetProperty("origin"));
        mesh["nodeID"] = identity.NodeId;
        mesh["referenceID"] = ulong.Parse(identity.ReferenceId, CultureInfo.InvariantCulture);
        mesh["angles"] = angles;
        mesh["randomSeed"] = seed;
        for (int i = 0; i < elements.Length; i++) elements[i].ID = identity.Ids[i];
        return doc.Data.ImportElement(mesh, DM.ImportRecursionMode.Recursive, DM.ImportOverwriteMode.None)
            ?? throw new QueryException("MESH_IMPORT_FAILED", "无法导入长方体网格。");
    }
}
