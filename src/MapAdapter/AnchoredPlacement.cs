using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class AnchoredPlacement
{
    private const float FaceTolerance = 0.01f;
    internal sealed record Surface(Guid MeshId, int FaceId, Vector3 Normal, Vector3[] Vertices)
    {
        internal Vector3 RequireContact(Vector3 point)
        {
            float distance = Vector3.Dot(point - Vertices[0], Normal);
            if (Math.Abs(distance) > FaceTolerance)
                throw new QueryException("PLACEMENT_OFF_PLANE", "接触点偏离选定平面。");
            var contact = point - distance * Normal;
            for (int i = 0; i < Vertices.Length; i++)
                if (Side(i, contact) < -FaceTolerance)
                    throw new QueryException("PLACEMENT_OUTSIDE_FACE", "接触点落在所选面之外。");
            return contact;
        }

        internal float Side(int i, Vector3 point)
        {
            var a = Vertices[i];
            var edge = Vector3.Normalize(Vertices[(i + 1) % Vertices.Length] - a);
            return Vector3.Dot(Vector3.Cross(edge, point - a), Normal);
        }
    }

    internal static (Guid Root, JsonElement Detail) Apply(MapDocument doc, JsonElement operation, JsonElement saved)
    {
        if (operation.GetProperty("coordinateSpace").GetString() != "world") throw Invalid("接触位置需要世界坐标。");
        var surface = ReadSurface(doc, operation.GetProperty("surface"));
        var anchor = Vector(operation.GetProperty("modelAnchor"), 4096);
        var model = operation.GetProperty("model").GetString();
        var row = operation.GetProperty("type").GetString() == "place_prop_row";
        Vector3[] contacts;
        QAngle angles;
        double? spacing = null, endMargin = null;
        if (row)
        {
            if (Vector3.DistanceSquared(surface.Normal, Vector3.UnitZ) > 1e-8f ||
                surface.Vertices.Any(p => Math.Abs(p.Z - surface.Vertices[0].Z) > FaceTolerance))
                throw Invalid("等距排布需要水平朝上的支承面。");
            (contacts, spacing, endMargin) = RowPositions(operation, surface);
            angles = new QAngle { Yaw = Angle(operation, "yaw") };
        }
        else
        {
            contacts = [surface.RequireContact(Vector(operation.GetProperty("point"), 32768))];
            angles = FaceAngles(operation, surface.Normal);
        }
        var anchorOffset = Vector3.Transform(anchor, WorldGeometry.Rotation(angles));
        var rotation = new[] { angles.Pitch, angles.Yaw, angles.Roll };
        bool replay = saved.ValueKind != JsonValueKind.Undefined;
        var allocations = replay ? saved.GetProperty("points") : default;
        if (replay && allocations.GetArrayLength() != contacts.Length) throw PlanInvalid();
        var points = new List<PointPlan>();
        var placements = new List<object>();
        for (int i = 0; i < contacts.Length; i++)
        {
            var origin = contacts[i] - anchorOffset;
            if (!InRange(origin, 32768)) throw Invalid("模型原点超出世界坐标范围。");
            if (i > 0 && origin == contacts[i - 1] - anchorOffset) throw Invalid("两个落点无法以地图精度区分。");
            var body = Json(new { type = "create_entity", className = "prop_static", coordinateSpace = "local",
                model, origin = LayoutEdits.Vector(origin), angles = rotation });
            var request = Json(new { snapshotId = doc.FileHash, operation = body });
            var allocation = replay ? allocations[i] : Json(PointCreation.Plan(doc, request));
            if (!JsonElement.DeepEquals(body, allocation.GetProperty("operation"))) throw PlanInvalid();
            var point = PointCreation.Apply(doc, allocation);
            doc.Data.AllElements[point.Ids.Entity]!["hitNormal"] = surface.Normal;
            points.Add(point);
            placements.Add(new { objectId = point.Ids.Entity, origin = LayoutEdits.Vector(origin),
                contact = LayoutEdits.Vector(contacts[i]), angles = rotation });
        }
        return (points[0].Ids.Entity, Json(new { surface.MeshId, surface.FaceId, model,
            normal = LayoutEdits.Vector(surface.Normal), count = points.Count, spacing, endMargin, placements, points }));
    }

    internal static Surface ReadSurface(MapDocument doc, JsonElement selection)
    {
        var id = selection.GetProperty("meshId").GetGuid();
        var mesh = PointCreation.World(doc).GetArray<Element>("children")!
            .SingleOrDefault(e => e is { Stub: false, ClassName: "CMapMesh" } && e.ID == id)
            ?? throw new QueryException("MESH_NOT_FOUND", "需选择 world 直属静态网格。");
        MeshInspection.ReadMesh(doc, mesh, out var faces, out var topologyHash, allowOpen: true);
        if (topologyHash != selection.GetProperty("topologyHash").GetString())
            throw new QueryException("MESH_TOPOLOGY_CHANGED", "支承面拓扑已变化，请重新检查网格。");
        int index = selection.GetProperty("faceId").GetInt32();
        if (index < 0 || index >= faces.Count) throw Invalid("支承面 ID 超出实际面数。");
        var face = faces[index];
        if (SpatialQuery.Transform(mesh) is not Matrix4x4 pose || !Matrix4x4.Decompose(pose, out var scale, out _, out _) ||
            Vector3.DistanceSquared(scale, Vector3.One) > 1e-8f)
            throw Invalid("支承面网格需要可解析且未缩放的变换。");
        var vertices = face.Vertices.Select(p => Vector3.Transform(p, pose)).ToArray();
        var normal = Vector3.Normalize(Vector3.TransformNormal(face.Normal, pose));
        if (!InRange(normal, 1.0001f) || vertices.Any(p => !InRange(p, 32768) || Math.Abs(Vector3.Dot(p - vertices[0], normal)) > FaceTolerance) ||
            vertices.Distinct().Count() != vertices.Length)
            throw Invalid("支承面须由有限坐标组成、共面且无重复顶点。");
        var surface = new Surface(id, index, normal, vertices);
        for (int i = 0; i < vertices.Length; i++)
            if (vertices.Any(p => surface.Side(i, p) < -FaceTolerance))
                throw Invalid("首版只支持凸支承面。");
        return surface;
    }

    private static (Vector3[] Positions, double Spacing, double EndMargin) RowPositions(JsonElement operation, Surface surface)
    {
        var start = surface.RequireContact(Vector(operation.GetProperty("start"), 32768));
        var end = surface.RequireContact(Vector(operation.GetProperty("end"), 32768));
        var line = end - start;
        double length = Math.Sqrt((double)line.X * line.X + (double)line.Y * line.Y + (double)line.Z * line.Z);
        if (length < 1) throw Invalid("排布线段须至少长 1 单位。");
        bool hasSpacing = operation.TryGetProperty("spacing", out var distance);
        bool hasCount = operation.TryGetProperty("count", out var requested);
        if (hasCount == hasSpacing) throw Invalid("count 与 spacing 二选一。");
        var spacing = hasSpacing ? distance.GetDouble() : length / Math.Max(1, requested.GetInt32() - 1);
        if (!double.IsFinite(spacing) || spacing < 1 || (hasSpacing && spacing > 4096))
            throw Invalid("相邻落点间距超出支持范围。");
        var count = hasSpacing ? (int)Math.Floor(length / spacing + 1e-10) + 1 : requested.GetInt32();
        if (count is < 2 or > 16) throw Invalid("一次排布 2–16 个道具。");
        var margin = Math.Max(0, (length - (count - 1) * spacing) / 2);
        var positions = Enumerable.Range(0, count).Select(i =>
        {
            double t = Math.Clamp((margin + i * spacing) / length, 0, 1);
            return surface.RequireContact(new((float)(start.X + t * line.X), (float)(start.Y + t * line.Y),
                (float)(start.Z + t * line.Z)));
        });
        return (positions.ToArray(), spacing, margin);
    }

    private static QAngle FaceAngles(JsonElement operation, Vector3 normal)
    {
        var up = operation.TryGetProperty("up", out var input) ? Vector(input, 1) : Vector3.UnitZ;
        var tangent = up - Vector3.Dot(up, normal) * normal;
        if (tangent.LengthSquared() < 1e-8f) throw Invalid("up 不能与支承面法线平行，请指定面内上方向。");
        var z = Vector3.Normalize(tangent);
        var y = Vector3.Cross(z, normal);
        var (sin, cos) = double.SinCosPi(Angle(operation, "roll") / 180d);
        var side = (float)cos * y + (float)sin * z;
        var top = (float)cos * z - (float)sin * y;
        var basis = new Matrix4x4(normal.X, normal.Y, normal.Z, 0,
            side.X, side.Y, side.Z, 0, top.X, top.Y, top.Z, 0, 0, 0, 0, 1);
        return WorldGeometry.Angles(Quaternion.CreateFromRotationMatrix(basis));
    }

    private static float Angle(JsonElement operation, string field)
    {
        float degrees = operation.TryGetProperty(field, out var input) ? input.GetSingle() : 0;
        if (!float.IsFinite(degrees) || Math.Abs(degrees) > 180) throw Invalid("角度须在 ±180 度内。");
        return degrees;
    }

    private static Vector3 Vector(JsonElement input, float limit)
    {
        var value = PointFields.Vector(input);
        if (!InRange(value, limit)) throw Invalid("坐标超出支持范围。");
        return value;
    }

    private static bool InRange(Vector3 v, float limit) =>
        Math.Abs(v.X) <= limit && Math.Abs(v.Y) <= limit && Math.Abs(v.Z) <= limit;
    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value, JsonFiles.Options);
    private static QueryException Invalid(string text) => new("PLACEMENT_NOT_SUPPORTED", text);
    private static QueryException PlanInvalid() => new("PLAN_INVALID", "摆放步骤的身份分配或变换与计划不符。");
}
