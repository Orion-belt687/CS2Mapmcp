using System.Numerics;
using System.Text.Json;
using System.Text.Json.Serialization;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record StairBounds(float[] Min, float[] Max);
internal sealed record StairStepPreview(int Index, Guid MeshId, StairBounds LocalBounds, StairBounds WorldBounds);
internal sealed record StairPreview(float[] Foot, float[] Landing, float[][] LandingEdge, float FirstTreadZ,
    float TotalRun, float TotalRise, float RiserHeight, StairBounds WorldBounds, StairStepPreview[] Steps,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Joined,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SideMaterial);

internal sealed record StairGeometry(int StepCount, double Depth, double Width, double Rise, float Yaw,
    string Material, bool JoinSteps, string? SideMaterial)
{
    // Use the same coordinate envelope as the wedge generator. In this range float32 can still
    // represent the minimum supported dimension, with room for the rounding of rotated corners.
    private const float CoordinateLimit = 32768;
    private const float CornerTolerance = 1f / 128;

    internal static StairGeometry Parse(JsonElement operation, HashSet<string> availableMaterials)
    {
        var count = operation.GetProperty("stepCount").GetInt32();
        if (count is < 2 or > 16) throw new QueryException("INVALID_ARGUMENT", "楼梯须为 2–16 级。");
        bool hasRiser = operation.TryGetProperty("riserHeight", out var riser);
        bool hasTotal = operation.TryGetProperty("totalRise", out var total);
        if (hasRiser == hasTotal) throw new QueryException("INVALID_ARGUMENT", "riserHeight 和 totalRise 须且只能提供一个。");
        double rise = hasRiser ? riser.GetDouble() : total.GetDouble() / count;
        double depth = operation.GetProperty("treadDepth").GetDouble();
        double width = operation.GetProperty("width").GetDouble();
        if (new[] { depth, width, rise, rise * count }.Any(n => !double.IsFinite(n) || n is < 0.125 or > 32768))
            throw InvalidSize("踏步深度、宽度、级高和总高须在 0.125–32768 单位内。");
        var yaw = operation.GetProperty("yaw").GetDouble();
        if (!double.IsFinite(yaw) || yaw is < -180 or > 180)
            throw new QueryException("INVALID_ARGUMENT", "楼梯 yaw 须在 -180 到 180 度之间。");
        bool joinSteps = operation.TryGetProperty("joinSteps", out var join) && join.GetBoolean();
        string? sideMaterial = operation.TryGetProperty("sideMaterial", out var side) ? side.GetString() : null;
        if (sideMaterial is not null)
        {
            if (!joinSteps) throw new QueryException("INVALID_ARGUMENT", "sideMaterial 需要 joinSteps=true。");
            if (!availableMaterials.Contains(sideMaterial))
                throw new QueryException("MATERIAL_NOT_FOUND", "请从 map_geometry_catalog 选择楼梯侧边材质。");
            if (BoxGeometry.TexturePixels(sideMaterial) == 0)
                throw new QueryException("MATERIAL_NOT_SUPPORTED", "侧面共用投影需要已知贴图尺寸的开发材质。");
        }
        return new(count, depth, width, rise, (float)yaw, operation.GetProperty("material").GetString()!, joinSteps, sideMaterial);
    }

    internal StairPreview Build(MapDocument doc, Element group, Func<JsonElement, Element> createBox, Action<Element> discardBox)
    {
        var placement = SpatialQuery.Transform(group)!.Value;
        var children = group.GetArray<Element>("children")!;
        var steps = new List<StairStepPreview>();
        SpatialQuery.Box? extent = null;
        float previousTop = placement.Translation.Z;
        Vector3[]? previousEnd = null;
        var halfWidth = (float)(Width / 2);
        Vector3 World(Vector3 p) => Vector3.Transform(p, placement);
        for (int index = 1; index <= StepCount; index++)
        {
            float height = (float)(index * Rise);
            var center = new Vector3((float)((index - 0.5) * Depth), 0, height / 2);
            var size = new Vector3((float)Depth, (float)Width, height);
            var min = new Vector3((float)((index - 1) * Depth), -halfWidth, 0);
            var max = new Vector3((float)(index * Depth), halfWidth, height);
            var worldCenter = World(center);
            var cornerOffsets = Corners(-size / 2, size / 2);
            // The stored mesh has its own float32 world center and the group's yaw. Check the
            // actual corner placement against the requested extent, before allocating its identity.
            var placedCorners = cornerOffsets.Select(offset => Vector3.TransformNormal(offset, placement) + worldCenter).ToArray();
            var requested = Corners(min, max).Select(World).ToArray();
            if (placedCorners.Distinct().Count() != 8 || placedCorners.Where((p, i) => !WithinEnvelope(p) ||
                !WithinEnvelope(requested[i]) || Vector3.Distance(p, requested[i]) > CornerTolerance).Any())
                throw InvalidSize("踏步角点超出 ±32768 单位或无法以足够精度表示。");
            // Corner order is X, Y, Z. Check the two shared bottom endpoints of consecutive boxes.
            if (previousEnd is not null && (Vector3.Distance(previousEnd[0], placedCorners[0]) > CornerTolerance ||
                Vector3.Distance(previousEnd[1], placedCorners[2]) > CornerTolerance))
                throw InvalidSize("相邻踏步的公共边无法对齐。");
            previousEnd = [placedCorners[4], placedCorners[6]];
            float top = placedCorners[1].Z;
            if (top <= previousTop) throw InvalidSize("世界坐标中的相邻踏面高差坍缩。");
            previousTop = top;
            var part = JsonSerializer.SerializeToElement(new { origin = LayoutEdits.Vector(center), size = LayoutEdits.Vector(size), material = Material });
            var mesh = createBox(part);
            if (!JoinSteps)
            {
                mesh["origin"] = worldCenter;
                mesh["angles"] = new QAngle { Yaw = Yaw };
            }
            children.Add(mesh);
            var bounds = JoinSteps ? new SpatialQuery.Box(placedCorners.Aggregate(Vector3.Min), placedCorners.Aggregate(Vector3.Max))
                : SpatialQuery.MeshBounds(mesh, SpatialQuery.Transform(mesh)!.Value)!;
            extent = extent?.Union(bounds) ?? bounds;
            steps.Add(new(index, mesh.ID, Bounds(min, max), Bounds(bounds.Min, bounds.Max)));
        }
        if (JoinSteps)
        {
            MeshContact.JoinStairSteps(doc, children.ToArray(), SideMaterial);
            var kept = children[0];
            foreach (var redundant in children.Skip(1).ToArray())
            {
                children.Remove(redundant);
                discardBox(redundant);
            }
            kept["origin"] = World((Vector3)kept["origin"]!);
            kept["angles"] = new QAngle { Yaw = Yaw };
            var bounds = SpatialQuery.MeshBounds(kept, SpatialQuery.Transform(kept)!.Value)!;
            if (Vector3.Distance(bounds.Min, extent!.Min) > CornerTolerance || Vector3.Distance(bounds.Max, extent.Max) > CornerTolerance)
                throw InvalidSize("拼接后外壳的世界边界与踏步计划不符。");
            extent = bounds;
            steps = steps.Select(step => step with { MeshId = kept.ID }).ToList();
        }
        float run = (float)(StepCount * Depth), total = (float)(StepCount * Rise);
        return new(LayoutEdits.Vector(placement.Translation), LayoutEdits.Vector(World(new(run, 0, total))),
            [LayoutEdits.Vector(World(new(run, -halfWidth, total))), LayoutEdits.Vector(World(new(run, halfWidth, total)))],
            steps[0].WorldBounds.Max[2], run, total, (float)Rise, Bounds(extent!.Min, extent.Max), steps.ToArray(),
            JoinSteps ? true : null, SideMaterial);
    }

    private static IEnumerable<Vector3> Corners(Vector3 min, Vector3 max) =>
        from x in new[] { min.X, max.X } from y in new[] { min.Y, max.Y } from z in new[] { min.Z, max.Z } select new Vector3(x, y, z);
    private static bool WithinEnvelope(Vector3 p) => MathF.Abs(p.X) <= CoordinateLimit && MathF.Abs(p.Y) <= CoordinateLimit && MathF.Abs(p.Z) <= CoordinateLimit;
    private static StairBounds Bounds(Vector3 min, Vector3 max) => new(LayoutEdits.Vector(min), LayoutEdits.Vector(max));
    private static QueryException InvalidSize(string message) => new("INVALID_SIZE", message);
}
