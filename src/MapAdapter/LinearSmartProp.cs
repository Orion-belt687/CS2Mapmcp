using System.Globalization;
using System.Numerics;
using System.Text.Json;
using System.Text.Json.Serialization;
using Datamodel;
using static Cs2MapAdapter.SmartPropInstance;

namespace Cs2MapAdapter;

internal sealed record SmartPropPreview(Guid ObjectId, string Asset, float[] Start, float[] End,
    float Length, float Yaw, float LocatorDeltaMaxY, float? PreviousLength = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] float? Roll = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] float? MaxRisePerUnit = null);

internal static class LinearSmartProp
{
    private static bool InBounds(Vector3 point) =>
        Math.Abs(point.X) <= 32768 && Math.Abs(point.Y) <= 32768 && Math.Abs(point.Z) <= 32768;

    private static bool SupportsLine(SmartPropProfile? profile) =>
        profile is { Frame: { LengthAxis: "+Y", Slope.Via: "roll" } } && profile.Fits.Contains("line") &&
        profile.Controls.GetValueOrDefault("length") is { Field: "m_vDeltaMax", Component: 1, ElementPath.Length: > 0 };

    private static SmartPropProfile Select(string? asset, bool legacy)
    {
        var profile = SmartPropProfiles.Find(asset);
        if (profile is null)
            throw new QueryException(legacy ? "SMARTPROP_UNSUPPORTED" : "SMARTPROP_PROFILE_NOT_FOUND",
                "该资产没有可用的 SmartProp 档案。");
        if (!SupportsLine(profile) || legacy && !profile.LegacyLinear)
            throw Unsupported("该操作需要已登记的直段资产。");
        return profile;
    }

    private static void CheckLength(SmartPropControl control, float length)
    {
        if (!float.IsFinite(length) || length < control.Min || length > control.Max)
            throw new QueryException("SMARTPROP_LENGTH_INVALID", $"该资产长度须在 {control.Min}–{control.Max} Hammer 单位内。");
    }

    private static (Vector3 Start, QAngle Angles, float Length) Fit(JsonElement endpoints, SmartPropProfile profile)
    {
        var start = PointFields.Vector(endpoints.GetProperty("start"));
        var end = PointFields.Vector(endpoints.GetProperty("end"));
        var line = end - start;
        var length = line.Length();
        CheckLength(profile.Controls["length"], length);
        var run = new Vector2(line.X, line.Y).Length();
        var maxSlope = profile.Frame.Slope.MaxRisePerUnit;
        if (!InBounds(start) || !InBounds(end) || run == 0 || MathF.Abs(line.Z) > run * maxSlope)
            throw new QueryException("INVALID_ARGUMENT", $"该资产允许的升降量为水平长度 × {maxSlope}，坐标须在 ±32768 内。");
        // Keep the locator on local +Y; tilt along that line using roll.
        float yaw = MathF.Atan2(-line.X, line.Y) * (180 / MathF.PI);
        float roll = MathF.Atan2(line.Z, run) * (180 / MathF.PI);
        return (start, new QAngle { Yaw = yaw, Roll = roll }, length);
    }

    internal static (Vector3 Start, QAngle Angles, float Length, SmartPropProfile Profile) Placement(JsonElement operation)
    {
        var legacy = operation.GetProperty("type").GetString() == "place_linear_smartprop";
        var profile = Select(operation.GetProperty("asset").GetString(), legacy);
        var endpoints = legacy ? operation : operation.GetProperty("fit");
        if (!legacy && endpoints.GetProperty("kind").GetString() != "line")
            throw Unsupported("当前支持 line 拟合。");
        var (start, angles, length) = Fit(endpoints, profile);
        return (start, angles, length, profile);
    }

    internal static SmartPropPreview Initialize(MapDocument doc, Element node, SmartPropProfile profile, float length,
        Func<Guid> id, ulong locatorRef)
    {
        var control = profile.Controls["length"];
        var delta = new float[3];
        delta[control.Component] = length - control.DefaultValue;
        var spec = new SmartPropSpec(profile.Asset, (Vector3)node["origin"]!, (QAngle)node["angles"]!, Vector3.One,
            profile.ClassNames, [], [new(control.ElementPath, [new(control.Locator, locatorRef, new float[3], delta)])], []);
        Write(doc, node, spec, id);
        return Describe(node, profile, length);
    }

    private static bool IsWorldChild(MapDocument doc, Element node) =>
        PointCreation.World(doc).GetArray<Element>("children")!.Count(e => e?.ID == node.ID) == 1;

    private static (Element Locator, float Length) ReadLength(Element node, SmartPropProfile profile)
    {
        var maxSlope = profile.Frame.Slope.MaxRisePerUnit;
        if (!Equals(Field(node, "evaluationLocked"), false) || !Equals(Field(node, "scales"), Vector3.One) ||
            Field(node, "origin") is not Vector3 ||
            Field(node, "angles") is not QAngle { Pitch: 0 } angles ||
            !(MathF.Abs(angles.Roll) <= MathF.Atan(maxSlope) * (180 / MathF.PI) + (maxSlope == 0 ? 0 : 0.00001f)) ||
            Field(node, "shapeReferences") is not IList<Element> { Count: 0 } ||
            Field(node, "children") is not IList<Element> { Count: 0 })
            throw Unsupported("需要无外接形状、未缩放、未锁定的直段。");
        var data = RequireElement(node, "nodeData");
        var version = RequireElement(data, "evaluationVersion");
        if (!Equals(Field(version, "m_nDefinitionVersion"), 0) ||
            Field(version, "m_ClassNames") is not IEnumerable<string> classes || !profile.ClassNames.SequenceEqual(classes) ||
            Field(version, "m_ClassVersions") is not IList<int> versions ||
            versions.Count != profile.ClassNames.Length || versions.Any(v => v != 0) ||
            Field(data, "configuration") is not IList<Element> entries || entries.Count > 128)
            throw Unsupported("配置版本不符合已验证的本机样本。");
        var control = profile.Controls["length"];
        if (entries.Any(e => e is null || e.Stub || e.ClassName != "DmElement"))
            throw Unsupported("配置包含无法识别的元素。");
        var sizers = entries.Select(e => RequireElement(e, "value")).Where(config =>
            Field(config, "elementPath") is IEnumerable<int> path && path.SequenceEqual(control.ElementPath)).ToArray();
        if (sizers.Length != 1 || !profile.AllowAdditionalConfigurations && entries.Count != 1)
            throw Unsupported("需要唯一的直段长度配置，该资产可能含有未支持的嵌套控件。");
        if (Field(sizers[0], "m_LocatorConfig") is not IList<Element> { Count: 1 } locators ||
            locators[0] is not { Stub: false, ClassName: "DmElement" } wrapper)
            throw Unsupported("需要唯一的端点定位器。");
        var locator = RequireElement(wrapper, "value");
        if (!Equals(Field(locator, "m_LocatorName"), control.Locator) ||
            Field(locator, "m_nReferenceID") is not ulong locatorRef || locatorRef == 0 ||
            Field(locator, "m_vDeltaMin") is not IList<float> { Count: 3 } min || min.Any(n => !(Math.Abs(n) <= 0.001f)) ||
            Field(locator, control.Field) is not IList<float> { Count: 3 } max ||
            max.Where((_, i) => i != control.Component).Any(n => !(Math.Abs(n) <= 0.001f)))
            throw Unsupported("定位器须固定起点并沿已登记的局部轴调整末端。");
        var length = control.DefaultValue + max[control.Component];
        CheckLength(control, length);
        return (locator, length);
    }

    internal static SmartPropPreview Edit(MapDocument doc, JsonElement operation)
    {
        var node = Read(doc, operation.GetProperty("objectId").GetGuid());
        if (!IsWorldChild(doc, node))
            throw new QueryException("SMARTPROP_NOT_FOUND", "找不到指定的 world 直属 SmartProp。");
        var legacy = operation.GetProperty("type").GetString() == "resize_linear_smartprop";
        var profile = Select(Field(node, "smartPropFilename") as string, legacy);
        var (locator, before) = ReadLength(node, profile);
        var control = profile.Controls["length"];
        var origin = (Vector3)node["origin"]!;
        var angles = (QAngle)node["angles"]!;
        var placement = operation.TryGetProperty("length", out var value)
            ? (Start: origin, Angles: angles, Length: value.GetSingle()) : Fit(operation, profile);
        CheckLength(control, placement.Length);
        if (placement.Length == before && placement.Start == origin && placement.Angles.Equals(angles))
            throw new QueryException("NO_CHANGE", "直段的位置、朝向和长度已符合请求。");
        RequireSingleOwner(doc, locator.ID);
        if (placement.Start != origin || !placement.Angles.Equals(angles))
        {
            if (!Equals(Field(node, "transformLocked"), false) || Equals(Field(node, "constrainToPrefab"), true) ||
                Field(node, "transformPin") is Element pin && !Equals(Field(pin, "targetReferenceID"), 0UL))
                throw Unsupported("SmartProp 的变换受锁定、Prefab 或定位约束。");
            node["origin"] = placement.Start;
            node["angles"] = placement.Angles;
        }
        var resized = Describe(node, profile, placement.Length) with { PreviousLength = before };
        if (placement.Length != before)
            locator.GetArray<float>(control.Field)![control.Component] = placement.Length - control.DefaultValue;
        return resized;
    }

    internal static (SmartPropPreview Preview, Guid LocatorId, string LocatorReferenceId)? Inspect(
        MapDocument doc, Element node, SmartPropProfile? profile)
    {
        if (profile is null || !SupportsLine(profile) || !IsWorldChild(doc, node)) return null;
        try
        {
            var (locator, length) = ReadLength(node, profile);
            return (Describe(node, profile, length), locator.ID,
                ((ulong)locator["m_nReferenceID"]!).ToString(CultureInfo.InvariantCulture));
        }
        catch (QueryException ex) when (ex.Code is "SMARTPROP_UNSUPPORTED" or "SMARTPROP_LENGTH_INVALID")
        {
            return null;
        }
    }

    private static SmartPropPreview Describe(Element node, SmartPropProfile profile, float length)
    {
        if (Field(node, "origin") is not Vector3 start || SpatialQuery.Transform(node) is not { } matrix)
            throw Unsupported("缺少直段变换。");
        var end = Vector3.Transform(new Vector3(0, length, 0), matrix);
        if (!InBounds(start) || !InBounds(end)) throw Unsupported("直段端点超出地图坐标范围。");
        var angles = (QAngle)node["angles"]!;
        return new(node.ID, profile.Asset, LayoutEdits.Vector(start), LayoutEdits.Vector(end), length,
            angles.Yaw, length - profile.Controls["length"].DefaultValue, Roll: angles.Roll == 0 ? null : angles.Roll,
            MaxRisePerUnit: angles.Roll == 0 ? null : profile.Frame.Slope.MaxRisePerUnit);
    }
}
