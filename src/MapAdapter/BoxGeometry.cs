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
