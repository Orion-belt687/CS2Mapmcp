using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class PathPlacement
{
    private static JsonElement Json(object body) => JsonSerializer.SerializeToElement(body, JsonFiles.Options);

    internal static (Guid, JsonElement) Apply(MapDocument doc, JsonElement op, JsonElement saved)
    {
        var path = PathGeometry.Read(op.GetProperty("path"));
        var model = op.GetProperty("model").GetString()!;
        var anchor = PointFields.Vector(op.GetProperty("modelAnchor"));
        var margin = op.TryGetProperty("endMargin", out var m) ? m.GetSingle() : 0;
        var usable = path.Length - 2 * margin;
        bool hasCount = op.TryGetProperty("count", out var requested);
        bool hasSpacing = op.TryGetProperty("spacing", out var step);
        if (hasCount == hasSpacing || !float.IsFinite(usable) || margin < 0 || usable < 1)
            throw PathGeometry.Invalid("设置有效的端点余量，并在 count 和 spacing 中二选一。");
        float spacing = hasSpacing ? step.GetSingle() : usable / (requested.GetInt32() - 1);
        if (!(spacing >= 1 && spacing <= 16384)) throw PathGeometry.Invalid("路径间距无效。");
        int count = hasSpacing ? (int)Math.Floor(usable / spacing + 1e-6) + 1 : requested.GetInt32();
        if (count is < 2 or > 16) throw PathGeometry.Invalid("一次沿路径摆放 2–16 个道具。");
        float first = Math.Max(margin, (path.Length - (count - 1) * spacing) / 2);
        bool replay = saved.ValueKind != JsonValueKind.Undefined;
        var allocations = replay ? saved.GetProperty("points") : default;
        if (replay && allocations.GetArrayLength() != count) throw PathGeometry.Invalid("路径落点数与计划不符。");
        var plans = new List<PointPlan>();
        var placements = new List<object>();
        for (int i = 0; i < count; i++)
        {
            float distance = first + spacing * i;
            var (point, tangent) = path.At(distance);
            if (tangent.X * tangent.X + tangent.Y * tangent.Y < 1e-8f)
                throw PathGeometry.Invalid("路径落点的切线竖直，无法保持模型竖直并确定偏航角。");
            float yaw = MathF.Atan2(tangent.Y, tangent.X) * 180 / MathF.PI;
            var angles = new QAngle { Yaw = yaw };
            var origin = point - Vector3.Transform(anchor, WorldGeometry.Rotation(angles));
            if (!PathGeometry.InBounds(origin)) throw PathGeometry.Invalid("模型原点超出地图范围。");
            var body = Json(new { type = "create_entity", coordinateSpace = "local", className = "prop_static",
                model, origin = LayoutEdits.Vector(origin), angles = new[] { 0f, yaw, 0f } });
            var request = Json(new { snapshotId = doc.FileHash, operation = body });
            var allocation = replay ? allocations[i] : Json(PointCreation.Plan(doc, request));
            if (!JsonElement.DeepEquals(body, allocation.GetProperty("operation")))
                throw new QueryException("PLAN_INVALID", "路径摆放变换与计划不符。");
            var result = PointCreation.Apply(doc, allocation);
            plans.Add(result);
            placements.Add(new { objectId = result.Ids.Entity, distance, point = LayoutEdits.Vector(point),
                origin = LayoutEdits.Vector(origin), yaw });
        }
        return (plans[0].Ids.Entity, Json(new { model, path.Length, path.MaxDeviation, sampleCount = path.Points.Length,
            spacing, endMargin = first, placements, points = plans }));
    }
}
