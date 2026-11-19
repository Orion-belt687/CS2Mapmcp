using System.Globalization;
using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record SmartPropPreview(Guid ObjectId, string Asset, float[] Start, float[] End,
    float Length, float Yaw, float LocatorDeltaMaxY, float? PreviousLength = null);

internal static class LinearSmartProp
{
    internal const string Asset = "models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart";
    private const string Railing = "models/generic/trimkit_01/trimkit_01_railing_generic.vsmart";
    internal sealed record Profile(string Asset, float DefaultLength, float Min, float Max, int Path, string Locator, string[] Classes);
    private static readonly string[] EvaluationClasses = [
        "CSmartPropElement_FitOnLine", "CSmartPropElement_Group", "CSmartPropElement_Model",
        "CSmartPropFilter_VariableValue", "CSmartPropOperation_CreateSizer", "CSmartPropOperation_Rotate",
        "CSmartPropOperation_SetTintColor", "CSmartPropOperation_Translate", "CSmartPropRoot"
    ];
    private static readonly Profile GutterProfile = new(Asset, 128, 64, 640, 409, "", EvaluationClasses);
    private static readonly Profile RailingProfile = new(Railing, 32, 64, 320, 586, "sizer_width", [
        "CSmartPropElement_FitOnLine", "CSmartPropElement_Group", "CSmartPropElement_Model",
        "CSmartPropElement_ModifyState", "CSmartPropElement_PickOne", "CSmartPropElement_SmartProp",
        "CSmartPropFilter_VariableValue", "CSmartPropOperation_CreateLocator", "CSmartPropOperation_CreateSizer",
        "CSmartPropOperation_RestoreState", "CSmartPropOperation_Rotate", "CSmartPropOperation_SaveState",
        "CSmartPropOperation_SetVariable", "CSmartPropOperation_Translate", "CSmartPropRoot"
    ]);
    private static Profile Select(string? asset) => asset switch
    {
        Asset => GutterProfile, Railing => RailingProfile, _ => throw Unsupported("仅支持已登记的同高直段资产。")
    };

    private static object? Field(Element e, string key) => !e.Stub && e.TryGetValue(key, out var value) ? value : null;
    private static QueryException Unsupported(string message) => new("SMARTPROP_UNSUPPORTED", message);
    private static bool InBounds(Vector3 point) =>
        Math.Abs(point.X) <= 32768 && Math.Abs(point.Y) <= 32768 && Math.Abs(point.Z) <= 32768;

    private static void CheckLength(Profile profile, float length)
    {
        if (!float.IsFinite(length) || length < profile.Min || length > profile.Max)
            throw new QueryException("SMARTPROP_LENGTH_INVALID", $"该资产长度须在 {profile.Min}–{profile.Max} Hammer 单位内。");
    }

    internal static (Vector3 Start, QAngle Angles, float Length, Profile Profile) Placement(JsonElement operation)
    {
        var profile = Select(operation.GetProperty("asset").GetString());
        var start = PointFields.Vector(operation.GetProperty("start"));
        var end = PointFields.Vector(operation.GetProperty("end"));
        var line = end - start;
        var length = line.Length();
        CheckLength(profile, length);
        if (!InBounds(start) || !InBounds(end) || line.Z != 0)
            throw new QueryException("INVALID_ARGUMENT", "直段两端须同高，坐标在 ±32768 Hammer 单位内。");
        // A Source yaw rotates the asset's +Y line, leaving +Z fixed.
        float yaw = MathF.Atan2(-line.X, line.Y) * (180 / MathF.PI);
        return (start, new QAngle { Yaw = yaw }, length, profile);
    }

    internal static SmartPropPreview Initialize(MapDocument doc, Element node, Profile profile, float length, Func<Guid> id, ulong locatorRef)
    {
        Element New(string name) => new(doc.Data, name, id(), "DmElement");
        node["lightingGroup"] = "";
        node["precomputeLightProbes"] = true;
        node["detailGeometry"] = false;
        node["smartPropFilename"] = profile.Asset;
        node["tintColor"] = new Datamodel.Color(255, 255, 255, 255);
        node["evaluationLocked"] = false;
        node["constrainToPrefab"] = false;
        node["shapeReferences"] = new ElementArray();
        node["alpha"] = 255;
        node["cullDistance"] = 0f;
        node["fadeStartDistance"] = -1f;
        node["lightingOriginName"] = "";
        node["disableShadows"] = 0;
        node["bakedLigthtingMode"] = -1;
        node["lightmapScaleBias"] = 0;
        node["bakeLightingDoubleSided"] = false;
        node["emissiveLightingEnabled"] = true;
        node["emissiveLightingBoost"] = 1f;
        node["emissiveLightingMode"] = 0;
        node["collisionMode"] = -1;
        node["collisionPropertyOverride"] = "";
        node["isVisOccluder"] = false;
        node["renderToCubeMaps"] = true;
        node["disabledInLowQuality"] = false;
        node["bakeToWorld"] = false;
        node["disableMerging"] = false;
        node["renderWithDynamic"] = false;

        var data = New("nodeData");
        var version = New("evaluationVersion");
        var parameters = New("parameters");
        var configEntry = New("array_0");
        var config = New("value");
        var locatorEntry = New("array_0");
        var locator = New("value");
        node["nodeData"] = data;
        data["evaluationVersion"] = version;
        version["m_nDefinitionVersion"] = 0;
        version["m_ClassNames"] = new StringArray(profile.Classes);
        version["m_ClassVersions"] = new IntArray(Enumerable.Repeat(0, profile.Classes.Length));
        data["parameters"] = parameters;
        parameters["values"] = new ElementArray();
        data["configuration"] = new ElementArray { configEntry };
        configEntry["value"] = config;
        config["elementPath"] = new IntArray { profile.Path };
        config["randomSeed"] = int.MinValue;
        config["choiceValue"] = int.MinValue;
        config["m_LocatorConfig"] = new ElementArray { locatorEntry };
        locatorEntry["value"] = locator;
        locator["m_LocatorName"] = profile.Locator;
        locator["m_vDeltaMin"] = new FloatArray { 0, 0, 0 };
        locator["m_vDeltaMax"] = new FloatArray { 0, length - profile.DefaultLength, 0 };
        locator["m_nReferenceID"] = locatorRef;
        return Describe(node, profile, length);
    }

    private static (Element Node, Element Locator, float Length, Profile Profile) Read(MapDocument doc, Guid objectId)
    {
        var world = PointCreation.World(doc);
        var candidates = world.GetArray<Element>("children")!.Where(e => e?.ID == objectId).ToArray();
        if (candidates is not [{ ClassName: "CMapSmartProp", Stub: false } node])
            throw new QueryException("SMARTPROP_NOT_FOUND", "找不到指定的 world 直属 SmartProp。");
        var profile = Select(Field(node, "smartPropFilename") as string);
        if (!Equals(Field(node, "evaluationLocked"), false) ||
            !Equals(Field(node, "scales"), Vector3.One) || Field(node, "angles") is not QAngle { Pitch: 0, Roll: 0 } ||
            Field(node, "shapeReferences") is not IList<Element> { Count: 0 } ||
            Field(node, "children") is not IList<Element> { Count: 0 })
            throw Unsupported("需要无外接形状、未缩放、未锁定的直段。");
        Element Get(Element owner, string field) => Field(owner, field) is Element { Stub: false, ClassName: "DmElement" } el
            ? el : throw Unsupported($"缺少 {field}。");
        var data = Get(node, "nodeData");
        var version = Get(data, "evaluationVersion");
        if (!Equals(Field(version, "m_nDefinitionVersion"), 0) ||
            Field(version, "m_ClassNames") is not IEnumerable<string> classes || !profile.Classes.SequenceEqual(classes) ||
            Field(version, "m_ClassVersions") is not IList<int> versions || versions.Count != profile.Classes.Length || versions.Any(v => v != 0) ||
            Field(data, "configuration") is not IList<Element> entries || entries.Count > 128)
            throw Unsupported("配置版本不符合已验证的本机样本。");
        var sizers = entries.Where(e => e is { Stub: false } &&
            Field(Get(e, "value"), "elementPath") is IEnumerable<int> path && path.SequenceEqual([profile.Path])).ToArray();
        if (sizers.Length != 1 || profile == RailingProfile && entries.Count != 1)
            throw Unsupported("需要唯一的直段定位器。带额外嵌套控件的栏杆不支持改长。");
        var config = Get(sizers[0], "value");
        if (Field(config, "m_LocatorConfig") is not IList<Element> { Count: 1 } locators)
            throw Unsupported("需要唯一的檐沟端点配置。");
        var locator = Get(locators[0], "value");
        if (!Equals(Field(locator, "m_LocatorName"), profile.Locator) ||
            Field(locator, "m_nReferenceID") is not ulong locatorRef || locatorRef == 0 ||
            Field(locator, "m_vDeltaMin") is not IList<float> { Count: 3 } min || min.Any(n => !(Math.Abs(n) <= 0.001f)) ||
            Field(locator, "m_vDeltaMax") is not IList<float> { Count: 3 } max ||
            !(Math.Abs(max[0]) <= 0.001f) || !(Math.Abs(max[2]) <= 0.001f))
            throw Unsupported("定位器需要固定起点，并沿局部 +Y 调整末端。");
        var length = profile.DefaultLength + max[1];
        CheckLength(profile, length);
        return (node, locator, length, profile);
    }

    internal static SmartPropPreview Resize(MapDocument doc, JsonElement operation)
    {
        var (node, locator, before, profile) = Read(doc, operation.GetProperty("objectId").GetGuid());
        var length = operation.GetProperty("length").GetSingle();
        CheckLength(profile, length);
        if (length == before) throw new QueryException("NO_CHANGE", "直段已是该长度。");
        RequireSingleOwner(doc, locator.ID);
        var resized = Describe(node, profile, length) with { PreviousLength = before };
        locator.GetArray<float>("m_vDeltaMax")![1] = length - profile.DefaultLength;
        return resized;
    }

    internal static object Inspect(MapDocument doc, JsonElement input)
    {
        if (input.GetProperty("snapshotId").GetString() != doc.FileHash)
            throw new QueryException("MAP_CHANGED", "地图快照已变化，请重新查询。");
        var (node, locator, length, profile) = Read(doc, input.GetProperty("objectId").GetGuid());
        return new { snapshotId = doc.FileHash, prop = Describe(node, profile, length), locatorId = locator.ID,
            locatorReferenceId = ((ulong)locator["m_nReferenceID"]!).ToString(CultureInfo.InvariantCulture),
            evaluationLocked = node["evaluationLocked"], parentId = PointCreation.World(doc).ID };
    }

    private static SmartPropPreview Describe(Element node, Profile profile, float length)
    {
        var start = (Vector3)node["origin"]!;
        var matrix = SpatialQuery.Transform(node) ?? throw Unsupported("缺少直段变换。");
        var end = Vector3.Transform(new Vector3(0, length, 0), matrix);
        if (!InBounds(start) || !InBounds(end)) throw Unsupported("直段端点超出地图坐标范围。");
        return new(node.ID, profile.Asset, LayoutEdits.Vector(start), LayoutEdits.Vector(end), length,
            ((QAngle)node["angles"]!).Yaw, length - profile.DefaultLength);
    }

    private static void RequireSingleOwner(MapDocument doc, Guid locatorId)
    {
        // A shared ancestor also shares the locator through its element graph.
        var references = new Dictionary<Guid, List<Guid>>();
        void Collect(AttributeList attributes, Guid owner)
        {
            foreach (var field in attributes)
            {
                var children = field.Value switch { Element e => new[] { e },
                    IEnumerable<Element> list => list, _ => [] };
                foreach (var child in children)
                {
                    if (child is null) continue;
                    if (!references.TryGetValue(child.ID, out var parents)) references[child.ID] = parents = [];
                    parents.Add(owner);
                }
            }
        }
        Collect(doc.Data.PrefixAttributes, doc.Data.PrefixElementId);
        foreach (var e in doc.Data.AllElements.Where(e => !e.Stub)) Collect(e, e.ID);
        var world = PointCreation.World(doc).ID;
        var visited = new HashSet<Guid>();
        for (var current = locatorId; current != world;)
        {
            if (!visited.Add(current) || !references.TryGetValue(current, out var parents) || parents.Count != 1)
                throw Unsupported("檐沟定位器的配置存在共享引用。");
            current = parents[0];
        }
    }
}
