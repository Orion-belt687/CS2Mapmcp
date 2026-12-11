using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class Streetscape
{
    internal const string Water = "materials/de_aztec/hr_aztec/hr_aztec_water_shallow.vmat";
    internal const string Ladder = "materials/tools/toolsinvisibleladder.vmat";
    internal const string Clip = "materials/tools/toolsclip.vmat";
    internal const string Fountain = "particles/maps/de_inferno/inferno_fountain_top_spout.vpcf";
    private const string PipePrefix = "models/generic/gutter_kit_01/gk01_pipe_01_";
    private const string TrainLadderPrefix = "models/props/de_train/hr_train_s2/train_steel/train_ladder_a_";
    private const string CobbleRailingPrefix = "models/de_cbble/cbble_metal_railing/cbble_metal_railing_";
    internal delegate Element Box(Vector3 center, Vector3 size, QAngle angles, string material);
    internal delegate Element Prop(string model, Vector3 origin, QAngle angles, Vector3 scale, bool solid);
    private const float Degrees = 180 / MathF.PI;

    private static QueryException Invalid(string message) => new("INVALID_ARGUMENT", message);
    private static Vector3 Vector(JsonElement op, string key) => PointFields.Vector(op.GetProperty(key));
    private static float Number(JsonElement op, string key) => op.GetProperty(key).GetSingle();

    private static Vector3 Outward(JsonElement op)
    {
        var normal = Vector(op, "outward");
        if (normal.Z != 0 || MathF.Abs(normal.LengthSquared() - 1) > 0.0001f)
            throw Invalid("outward 须为水平单位向量。");
        return Vector3.Normalize(normal);
    }

    internal static Element Entity(MapDocument doc, Element node, Func<Guid> id, string className)
    {
        node["hitNormal"] = Vector3.UnitZ;
        node["isProceduralEntity"] = false;
        node["connectionsData"] = new ElementArray();
        var properties = new Element(doc.Data, "", id(), "EditGameClassProps");
        properties["classname"] = className;
        node["entity_properties"] = properties;
        var plugs = new Element(doc.Data, "", id(), "DmePlugList");
        plugs["names"] = new StringArray();
        plugs["dataTypes"] = new IntArray();
        plugs["plugTypes"] = new IntArray();
        plugs["descriptions"] = new StringArray();
        node["relayPlugData"] = plugs;
        return properties;
    }

    internal static object Drainpipe(Element root, JsonElement op, Func<string, Vector3, QAngle, Vector3, Element> prop)
    {
        var outlet = Vector(op, "outlet");
        var foot = Vector(op, "foot");
        var offset = new Vector3(outlet.X - foot.X, outlet.Y - foot.Y, 0);
        var low = new Vector3(foot.X, foot.Y, Number(op, "offsetBaseZ"));
        var high = low + offset + Vector3.UnitZ * 16;
        if (MathF.Abs(offset.Length() - 6) > 0.001f || low.Z - foot.Z is < 4 or > 512 ||
            outlet.Z - high.Z is < 4 or > 512 || Vector3.Abs(outlet).Length() > 32768 || Vector3.Abs(foot).Length() > 32768)
            throw Invalid("当前管件使用 6 单位偏置和 16 单位高弯头，上下直管各须为 4–512 单位。");
        var direction = new QAngle { Yaw = MathF.Atan2(offset.Y, offset.X) * Degrees };
        var pieces = new List<object>();
        void Piece(string name, Vector3 start, Vector3 end, float zScale, QAngle angles)
        {
            var model = PipePrefix + name + ".vmdl";
            var piece = prop(model, start, angles, new Vector3(1, 1, zScale));
            root.GetArray<Element>("children")!.Add(piece);
            pieces.Add(new { model, objectId = piece.ID, start = LayoutEdits.Vector(start), end = LayoutEdits.Vector(end), zScale });
        }
        Piece("cap_a", foot + Vector3.UnitZ, foot + Vector3.UnitZ, 1, new QAngle());
        Piece("128_a", foot + Vector3.UnitZ, low, (low.Z - foot.Z - 1) / 128, new QAngle());
        Piece("transition_01_a", low, high, 1, direction);
        Piece("128_a", high, outlet, (outlet.Z - high.Z) / 128, new QAngle());
        return new { kind = "prop_static", pieces, joints = new[] { LayoutEdits.Vector(low), LayoutEdits.Vector(high) } };
    }

    private static object NativeRailing(Element root, Vector3[] points, Prop prop)
    {
        var children = root.GetArray<Element>("children")!;
        if (points.Length is < 2 or > 5 || points.Any(p => Vector3.Abs(p).X > 32766 ||
            Vector3.Abs(p).Y > 32766 || p.Z < -32768 || p.Z > 32715))
            throw Invalid("原生扶手需要 2–5 个地图范围内的底线端点。");
        var sloped = points.Zip(points.Skip(1)).Where(s => s.First.Z != s.Second.Z).ToArray();
        if (sloped.Length > 1) throw Invalid("Cobblestone 扶手套件支持一个斜段及相连的水平转角。");
        const float nativeRise = 30;
        const float nativeRun = 52;
        int slopeCount = sloped.Length == 0 ? 1 :
            Math.Max(1, (int)MathF.Round(MathF.Abs(sloped[0].Second.Z - sloped[0].First.Z) / nativeRise));
        float heightScale = sloped.Length == 0 ? 1 : MathF.Abs(sloped[0].Second.Z - sloped[0].First.Z) / (nativeRise * slopeCount);
        if (heightScale is < 0.8f or > 1.25f) throw Invalid("该斜段与原生扶手的 30 单位坡升不匹配。");
        var posts = new HashSet<Vector3>();
        var slopePosts = new HashSet<Vector3>();
        var modelParts = new List<object>();
        void Add(string suffix, Vector3 origin, float yaw, float scaleX, Vector3 from, Vector3 to)
        {
            var model = CobbleRailingPrefix + suffix + ".vmdl";
            var scale = new Vector3(scaleX, 1, heightScale);
            var part = prop(model, origin, new QAngle { Yaw = yaw }, scale, true);
            children.Add(part);
            modelParts.Add(new { model, objectId = part.ID, origin = LayoutEdits.Vector(origin), yaw,
                scale = LayoutEdits.Vector(scale), start = LayoutEdits.Vector(from), end = LayoutEdits.Vector(to) });
        }
        foreach (var (first, second) in points.Zip(points.Skip(1)))
        {
            var start = first;
            var end = second;
            if (start.Z > end.Z) (start, end) = (end, start);
            var delta = end - start;
            var run = new Vector2(delta.X, delta.Y).Length();
            if (run is < 12 or > 640) throw Invalid("原生扶手每段水平长度须为 12–640 单位。");
            var yaw = MathF.Atan2(delta.Y, delta.X) * Degrees;
            if (delta.Z > 0)
            {
                var scale = run / (nativeRun * slopeCount);
                if (scale is < 0.65f or > 1.35f) throw Invalid("该斜段与原生扶手的 52 单位水平跨距不匹配。");
                for (int i = 0; i < slopeCount; i++)
                {
                    var from = Vector3.Lerp(start, end, (float)i / slopeCount);
                    var to = Vector3.Lerp(start, end, (float)(i + 1) / slopeCount);
                    Add("stairs_01", from, yaw, scale, from, to);
                }
                slopePosts.Add(start);
                slopePosts.Add(end);
                continue;
            }
            var count = Math.Max(1, (int)MathF.Round(run / 64));
            var span = run / count;
            var nativeSpan = span <= 24 ? 16 : span <= 48 ? 32 : 64;
            var section = nativeSpan.ToString(System.Globalization.CultureInfo.InvariantCulture);
            for (int i = 0; i < count; i++)
            {
                var from = Vector3.Lerp(start, end, (float)i / count);
                var to = Vector3.Lerp(start, end, (float)(i + 1) / count);
                // The stock horizontal panel extends along local -X from its end pole.
                Add(section, to, yaw, span / nativeSpan, from, to);
                posts.Add(from);
                posts.Add(to);
            }
        }
        foreach (var post in posts.Where(p => !slopePosts.Contains(p))) Add("pole", post, 0, 1, post, post);
        return new { kind = "prop_static", assetKit = "cbble_metal_railing", modelParts, points = points.Select(LayoutEdits.Vector) };
    }

    internal static object Build(MapDocument doc, Element root, JsonElement op, Func<Guid> id, Box box, Prop prop)
    {
        var children = root.GetArray<Element>("children")!;
        var material = op.TryGetProperty("material", out var materialValue) ? materialValue.GetString() : null;
        Element Part(Vector3 origin, Vector3 size, QAngle angles, string? surface = null)
        {
            var rotation = WorldGeometry.Rotation(angles);
            var half = size / 2;
            var worldHalf = Vector3.Abs(Vector3.Transform(Vector3.UnitX * half.X, rotation))
                + Vector3.Abs(Vector3.Transform(Vector3.UnitY * half.Y, rotation))
                + Vector3.Abs(Vector3.Transform(Vector3.UnitZ * half.Z, rotation));
            var extent = Vector3.Abs(origin) + worldHalf;
            if (!LayoutEdits.Vector(extent).All(n => n <= 32768)) throw Invalid("生成部件超出 ±32768 Hammer 单位。");
            var part = box(origin, size, angles, surface ?? material ?? throw Invalid("需要网格材质。"));
            children.Add(part);
            return part;
        }
        if (op.GetProperty("type").GetString() == "create_water_surface")
        {
            var min = Vector(op, "min");
            var max = Vector(op, "max");
            if (material != Water || min.Z >= max.Z) throw Invalid("需要已核实的浅水材质和水位以上的正深度。");
            var waterCenter = (min + max) / 2;
            root["origin"] = waterCenter;
            var properties = Entity(doc, root, id, "func_water");
            properties["targetname"] = "";
            var mesh = Part(waterCenter, max - min, new QAngle());
            return new { entityId = root.ID, meshId = mesh.ID, className = "func_water", material,
                min = LayoutEdits.Vector(min), max = LayoutEdits.Vector(max), waterLevel = max.Z, depth = max.Z - min.Z };
        }

        root["deformationMode"] = 1;
        if (op.GetProperty("type").GetString() == "place_railing_run")
        {
            var points = op.GetProperty("points").EnumerateArray().Select(PointFields.Vector).ToArray();
            if (op.TryGetProperty("assetKit", out var kit))
            {
                if (kit.GetString() != "cbble_metal_railing") throw Invalid("扶手套件未登记。");
                return NativeRailing(root, points, prop);
            }
            var height = Number(op, "height");
            var thickness = Number(op, "thickness");
            var spacing = Number(op, "maxPostSpacing");
            var posts = new HashSet<Vector3>();
            var rails = new List<Guid>();
            void Post(Vector3 p)
            {
                if (posts.Add(p)) Part(p + Vector3.UnitZ * (height / 2), new(thickness, thickness, height), new QAngle());
            }
            for (int i = 1; i < points.Length; i++)
            {
                var start = points[i - 1];
                var end = points[i];
                var line = end - start;
                var run = new Vector2(line.X, line.Y).Length();
                if (run < thickness || MathF.Abs(line.Z) > run || line.Length() > 768)
                    throw Invalid("栏杆每段须具有水平投影，坡度不超过 1:1 且长度不超过 768。");
                var yaw = MathF.Atan2(line.Y, line.X) * Degrees;
                var pitch = -MathF.Atan2(line.Z, run) * Degrees;
                var rail = Part((start + end) / 2 + Vector3.UnitZ * height,
                    new(line.Length() + thickness, thickness, thickness), new QAngle { Pitch = pitch, Yaw = yaw });
                rails.Add(rail.ID);
                var bays = (int)MathF.Ceiling(run / spacing);
                for (var j = 0; j < bays; j++) Post(Vector3.Lerp(start, end, (float)j / bays));
                Post(end);
            }
            return new { kind = "mesh", railIds = rails, uprightPostCount = posts.Count, material,
                handrailPoints = points.Select(p => LayoutEdits.Vector(p + Vector3.UnitZ * height)).ToArray(), maxSlope = 1 };
        }

        var outward = Outward(op);
        var across = Vector3.Cross(Vector3.UnitZ, outward);
        var yawOutward = MathF.Atan2(outward.Y, outward.X) * Degrees;
        var angles = new QAngle { Yaw = yawOutward };
        var width = Number(op, "width");
        if (op.GetProperty("type").GetString() == "fit_window_trim")
        {
            var bottom = Vector(op, "bottomCenter");
            var height = Number(op, "height");
            var border = Number(op, "frameWidth");
            var depth = Number(op, "frameDepth");
            var projection = Number(op, "sillProjection");
            var drop = Number(op, "sillDrop");
            var thickness = Number(op, "sillThickness");
            if (2 * border >= MathF.Min(width, height) || drop > projection)
                throw Invalid("边框须留出净窗洞，窗台坡降不可大于外挑。");
            var face = bottom + outward * (depth / 2);
            foreach (var side in new[] { -1, 1 })
                Part(face + across * (side * (width - border) / 2) + Vector3.UnitZ * (height / 2),
                    new(depth, border, height), angles);
            foreach (var z in new[] { border / 2, height - border / 2 })
                Part(face + Vector3.UnitZ * z, new(depth, width - 2 * border, border), angles);
            var frame = children.Select(part => part.ID).ToArray();
            var pitch = MathF.Atan2(drop, projection) * Degrees;
            var sillAngles = new QAngle { Pitch = pitch, Yaw = yawOutward };
            var sillNormal = Vector3.Transform(Vector3.UnitZ, WorldGeometry.Rotation(sillAngles));
            var edge = bottom + outward * projection - Vector3.UnitZ * drop;
            var sill = Part((bottom + edge) / 2 - sillNormal * (thickness / 2),
                new(MathF.Sqrt(projection * projection + drop * drop), width + 2 * border, thickness), sillAngles);
            return new { kind = "mesh", frameIds = frame, sillId = sill.ID, material,
                clearWidth = width - 2 * border, clearHeight = height - 2 * border,
                outward = LayoutEdits.Vector(outward), sillBack = LayoutEdits.Vector(bottom), sillFront = LayoutEdits.Vector(edge) };
        }

        var foot = Vector(op, "bottom");
        var top = Number(op, "topZ");
        var climb = top - foot.Z;
        var standOff = Number(op, "standOff");
        if (climb < 32 || climb > 512) throw Invalid("梯子高度须在 32–512 Hammer 单位内。");
        var center = foot + outward * standOff;
        var surface = center + outward * 2;
        if (op.TryGetProperty("visualAsset", out var asset))
        {
            if (asset.GetString() != "train_ladder_a" || climb % 32 != 0)
                throw Invalid("Train 原生梯段需要 32 的倍数高度。");
            var modelParts = new List<object>();
            for (float bottomZ = foot.Z; bottomZ < top;)
            {
                var remaining = top - bottomZ;
                var length = remaining >= 128 ? 128 : remaining >= 64 ? 64 : 32;
                var model = TrainLadderPrefix + length.ToString(System.Globalization.CultureInfo.InvariantCulture) + "_01.vmdl";
                var origin = new Vector3(surface.X, surface.Y, bottomZ);
                var piece = prop(model, origin, angles, Vector3.One, false);
                children.Add(piece);
                modelParts.Add(new { model, objectId = piece.ID, origin = LayoutEdits.Vector(origin), topZ = bottomZ + length });
                bottomZ += length;
            }
            var climbBrush = Part(surface - outward + Vector3.UnitZ * (climb / 2), new(2, width, climb), angles, Clip);
            BoxGeometry.SetFaceMaterial(climbBrush, Vector3.UnitX, Ladder);
            return new { visualKind = "prop_static", visualAsset = "train_ladder_a", modelParts, climbMeshId = climbBrush.ID,
                ladderMaterial = Ladder, clipMaterial = Clip, climbBottom = LayoutEdits.Vector(surface),
                climbTop = LayoutEdits.Vector(surface + Vector3.UnitZ * climb), outward = LayoutEdits.Vector(outward) };
        }
        var rungSpacing = Number(op, "rungSpacing");
        foreach (var side in new[] { -1, 1 })
            Part(center + across * (side * (width - 3) / 2) + Vector3.UnitZ * (climb / 2),
                new(3, 3, climb), angles);
        var rungs = (int)MathF.Ceiling(climb / rungSpacing);
        for (var i = 0; i < rungs; i++)
            Part(center + Vector3.UnitZ * ((i + 0.5f) * climb / rungs), new(3, width - 6, 2), angles);
        var visual = children.Select(part => part.ID).ToArray();
        var brush = Part(surface - outward + Vector3.UnitZ * (climb / 2), new(2, width, climb), angles, Clip);
        BoxGeometry.SetFaceMaterial(brush, Vector3.UnitX, Ladder);
        return new { visualKind = "mesh", visualIds = visual, climbMeshId = brush.ID, ladderMaterial = Ladder, clipMaterial = Clip,
            climbBottom = LayoutEdits.Vector(surface), climbTop = LayoutEdits.Vector(surface + Vector3.UnitZ * climb),
            outward = LayoutEdits.Vector(outward), rungCount = rungs, material };
    }
}
