using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record SmartPropLocator(string Name, ulong ReferenceId, float[] DeltaMin, float[] DeltaMax);
internal sealed record SmartPropConfiguration(int[] ElementPath, SmartPropLocator[] Locators,
    int RandomSeed = int.MinValue, int ChoiceValue = int.MinValue);
internal sealed record SmartPropParameter(int Id, string Name, object Value);
internal sealed record SmartPropSpec(string Asset, Vector3 Origin, QAngle Angles, Vector3 Scales, string[] ClassNames,
    SmartPropParameter[] Parameters, SmartPropConfiguration[] Configurations, Element[] ShapeReferences);
internal sealed record PointSmartPropPreview(Guid ObjectId, string Asset, float[] Origin, float[] Angles);

internal static class SmartPropInstance
{
    internal static object? Field(Element e, string key) => !e.Stub && e.TryGetValue(key, out var value) ? value : null;
    internal static QueryException Unsupported(string message) => new("SMARTPROP_UNSUPPORTED", message);
    internal static Element RequireElement(Element owner, string field) =>
        Field(owner, field) is Element { Stub: false, ClassName: "DmElement" } child
            ? child : throw Unsupported($"缺少或无法识别 {field}。");

    internal static Element Read(MapDocument doc, Guid objectId) =>
        doc.Data.AllElements.FirstOrDefault(e => !e.Stub && e.ClassName == "CMapSmartProp" && e.ID == objectId)
            ?? throw new QueryException("SMARTPROP_NOT_FOUND", "找不到指定的 SmartProp。");

    internal static bool IsWorldChild(MapDocument doc, Element node) =>
        PointCreation.World(doc).GetArray<Element>("children")!.Count(e => e?.ID == node.ID) == 1;

    internal static void RequireMovable(Element node)
    {
        if (!Equals(Field(node, "transformLocked"), false) || Equals(Field(node, "constrainToPrefab"), true) ||
            Field(node, "transformPin") is Element pin && !Equals(Field(pin, "targetReferenceID"), 0UL))
            throw Unsupported("SmartProp 或路径的变换受锁定、Prefab 或定位约束。");
    }

    internal static IList<Element> RequireConfiguration(Element node, SmartPropProfile profile)
    {
        var data = RequireElement(node, "nodeData");
        var version = RequireElement(data, "evaluationVersion");
        if (!Equals(Field(version, "m_nDefinitionVersion"), 0) ||
            Field(version, "m_ClassNames") is not IList<string> classes || classes.Count > 512 ||
            Field(version, "m_ClassVersions") is not IList<int> versions ||
            versions.Count != classes.Count || versions.Any(v => v != 0) ||
            Field(data, "configuration") is not IList<Element> entries || entries.Count > 128)
            throw Unsupported("配置版本不符合已验证的本机样本。");
        // Hammer can rebuild the evaluation class list on save. Keep the observed list unchanged.
        var classSet = classes.ToHashSet(StringComparer.Ordinal);
        if (classSet.Count != classes.Count || classSet.Any(string.IsNullOrEmpty) || !classSet.IsSupersetOf(profile.ClassNames))
            throw Unsupported("求值类列表缺少档案所需类型或包含重复项。");
        return entries;
    }

    internal static (Element Node, PointSmartPropPreview Preview) PlacePoint(MapDocument doc, JsonElement operation,
        Func<Vector3, QAngle, Element> create, Func<Guid> id)
    {
        var profile = SmartPropProfiles.Find(operation.GetProperty("asset").GetString()) ??
            throw new QueryException("SMARTPROP_PROFILE_NOT_FOUND", "该资产没有可用的 SmartProp 档案。");
        if (!profile.Fits.Contains("point")) throw Unsupported("该资产未登记 point 拟合。");
        var fit = operation.GetProperty("fit");
        var origin = PointFields.Vector(fit.GetProperty("origin"));
        var angles = fit.TryGetProperty("angles", out var value) ? PointFields.Angles(value) : new QAngle();
        if (!PathGeometry.InBounds(origin)) throw new QueryException("INVALID_ARGUMENT", "点放置超出地图坐标范围。");
        var node = create(origin, angles);
        Write(doc, node, new(profile.Asset, origin, angles, Vector3.One, profile.ClassNames, [], [], []), id);
        return (node, new(node.ID, profile.Asset, LayoutEdits.Vector(origin), [angles.Pitch, angles.Yaw, angles.Roll]));
    }

    internal static void Write(MapDocument doc, Element node, SmartPropSpec spec, Func<Guid> id)
    {
        Element New(string name) => new(doc.Data, name, id(), "DmElement");
        ElementArray Entries<T>(IEnumerable<T> values, Action<Element, T> write)
        {
            var entries = new ElementArray();
            foreach (var value in values)
            {
                var entry = New($"array_{entries.Count}");
                var fields = New("value");
                entry["value"] = fields;
                write(fields, value);
                entries.Add(entry);
            }
            return entries;
        }
        node["origin"] = spec.Origin;
        node["angles"] = spec.Angles;
        node["scales"] = spec.Scales;
        node["lightingGroup"] = "";
        node["precomputeLightProbes"] = true;
        node["detailGeometry"] = false;
        node["smartPropFilename"] = spec.Asset;
        node["tintColor"] = new Datamodel.Color(255, 255, 255, 255);
        node["evaluationLocked"] = false;
        node["constrainToPrefab"] = false;
        node["shapeReferences"] = new ElementArray(spec.ShapeReferences);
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
        node["nodeData"] = data;
        data["evaluationVersion"] = version;
        version["m_nDefinitionVersion"] = 0;
        version["m_ClassNames"] = new StringArray(spec.ClassNames);
        version["m_ClassVersions"] = new IntArray(Enumerable.Repeat(0, spec.ClassNames.Length));
        data["parameters"] = parameters;
        parameters["values"] = Entries(spec.Parameters, (fields, parameter) =>
        {
            fields["parameterID"] = parameter.Id;
            fields["parameterName"] = parameter.Name;
            fields["value"] = parameter.Value;
        });
        data["configuration"] = Entries(spec.Configurations, (fields, config) =>
        {
            fields["elementPath"] = new IntArray(config.ElementPath);
            fields["randomSeed"] = config.RandomSeed;
            fields["choiceValue"] = config.ChoiceValue;
            fields["m_LocatorConfig"] = Entries(config.Locators, (locator, value) =>
            {
                locator["m_LocatorName"] = value.Name;
                locator["m_vDeltaMin"] = new FloatArray(value.DeltaMin);
                locator["m_vDeltaMax"] = new FloatArray(value.DeltaMax);
                locator["m_nReferenceID"] = value.ReferenceId;
            });
        });
    }

    internal static object Inspect(MapDocument doc, JsonElement input)
    {
        if (input.GetProperty("snapshotId").GetString() != doc.FileHash)
            throw new QueryException("MAP_CHANGED", "地图快照已变化，请重新查询。");
        var node = Read(doc, input.GetProperty("objectId").GetGuid());
        var parentIds = doc.Data.AllElements.Where(e => Field(e, "children") is IEnumerable<Element> children &&
            children.Any(child => child?.ID == node.ID)).Select(e => e.ID).Order().ToArray();
        var asset = Field(node, "smartPropFilename") as string;
        var profile = SmartPropProfiles.Find(asset);
        var data = Field(node, "nodeData") as Element;
        var line = LinearSmartProp.Inspect(doc, node, profile);
        var instance = new
        {
            objectId = node.ID, asset, coordinateSpace = "local",
            origin = Field(node, "origin") is Vector3 o ? LayoutEdits.Vector(o) : null,
            angles = Field(node, "angles") is QAngle a ? new[] { a.Pitch, a.Yaw, a.Roll } : null,
            scales = Field(node, "scales") is Vector3 s ? LayoutEdits.Vector(s) : null,
            randomSeed = Field(node, "randomSeed"),
            shapeReferences = Raw(Field(node, "shapeReferences"), 0),
            evaluationVersion = Raw(data is null ? null : Field(data, "evaluationVersion"), 1),
            parameters = Raw(data is null ? null : Field(data, "parameters"), 3),
            configuration = Raw(data is null ? null : Field(data, "configuration"), 4),
            supportLevel = profile?.Level,
            parentIds
        };
        var result = new Dictionary<string, object?>
        {
            ["snapshotId"] = doc.FileHash, ["instance"] = instance,
            ["evaluationLocked"] = Field(node, "evaluationLocked"),
            ["parentId"] = parentIds.Length == 1 ? parentIds[0] : null
        };
        if (line is { } inspected)
        {
            result["prop"] = inspected.Preview;
            result["locatorId"] = inspected.LocatorId;
            result["locatorReferenceId"] = inspected.LocatorReferenceId;
        }
        if (RectSmartProp.Inspect(doc, node, profile) is { } rectangle)
            result["rect"] = rectangle;
        if (PathSmartProp.Inspect(doc, node, profile) is { } path)
            result["path"] = path;
        return result;
    }

    // Expand only within the instance's input records. Shape and external references remain IDs.
    private static object Raw(object? value, int depth) => value switch
    {
        Element { Stub: false } e when depth > 0 => new
        {
            id = e.ID, name = e.Name, className = e.ClassName,
            fields = e.ToDictionary(field => field.Key, field => Raw(field.Value, depth - 1))
        },
        IEnumerable<Element> elements => elements.Select(e => Raw(e, depth)).ToArray(),
        _ => SemanticSnapshot.CanonicalValue(value)
    };

    internal static void RequireSingleOwner(MapDocument doc, params Guid[] fieldIds)
    {
        // Sharing an ancestor also shares all its descendants.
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
        foreach (var fieldId in fieldIds)
        {
            var visited = new HashSet<Guid>();
            for (var current = fieldId; current != world;)
            {
                if (!visited.Add(current) || !references.TryGetValue(current, out var parents) || parents.Count != 1)
                    throw Unsupported("SmartProp 配置存在共享引用。");
                current = parents[0];
            }
        }
    }
}
