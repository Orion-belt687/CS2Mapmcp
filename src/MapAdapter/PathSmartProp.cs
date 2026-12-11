using System.Globalization;
using System.Numerics;
using System.Text.Json;
using Datamodel;
using static Cs2MapAdapter.SmartPropInstance;

namespace Cs2MapAdapter;

internal sealed record PathSmartPropPreview(Guid ObjectId, string Asset, Guid PathId, Guid[] NodeIds,
    string ReferenceId, float[][] Points, float? MaxDeviation, bool UsesTrace);

internal static class PathSmartProp
{
    private sealed record Binding(Element Path, Element[] Nodes, Element Reference);

    internal static (Element Node, PathSmartPropPreview Preview) Place(MapDocument doc, JsonElement operation,
        Func<string, Vector3, QAngle, Element> create, Func<Guid> id)
    {
        var profile = SmartPropProfiles.Find(operation.GetProperty("asset").GetString()) ??
            throw new QueryException("SMARTPROP_PROFILE_NOT_FOUND", "该资产没有可用的 SmartProp 档案。");
        if (!profile.Fits.Contains("path") || string.IsNullOrEmpty(profile.PathReference))
            throw Unsupported("该资产未登记原生路径输入。");

        var geometry = PathGeometry.Read(operation.GetProperty("fit").GetProperty("path"));
        var path = create("CMapPath", geometry.Points[0], new QAngle());
        InitializeEntity(doc, path, "path_generic", id);
        path["interpolationType"] = 1;
        path["closedLoop"] = false;
        path["particleSnapshotSpacing"] = 16f;
        var nodes = new List<Element>(geometry.Points.Length);
        foreach (var point in geometry.Points)
        {
            var child = create("CMapPathNode", point, new QAngle());
            InitializeEntity(doc, child, "path_node_generic", id);
            child["pathNodeName"] = "";
            child["inTangent"] = Vector3.Zero;
            child["outTangent"] = Vector3.Zero;
            child["inTangentType"] = 1;
            child["outTangentType"] = 1;
            nodes.Add(child);
        }
        path["children"] = new ElementArray(nodes);
        PointCreation.World(doc).GetArray<Element>("children")!.Add(path);

        var wrapper = new Element(doc.Data, "arrayElement_0", id(), "DmElement");
        var reference = new Element(doc.Data, "value", id(), "DmElement");
        wrapper["value"] = reference;
        reference["referenceName"] = profile.PathReference;
        reference["targetReferenceID"] = path["referenceID"];
        var node = create("CMapSmartProp", geometry.Points[0], new QAngle());
        Write(doc, node, new(profile.Asset, geometry.Points[0], new QAngle(), Vector3.One,
            profile.ClassNames, [], [], [wrapper]), id);
        return (node, Describe(node, profile, new(path, nodes.ToArray(), reference), geometry.MaxDeviation));
    }

    private static void InitializeEntity(MapDocument doc, Element element, string className, Func<Guid> id)
    {
        var props = new Element(doc.Data, "", id(), "EditGameClassProps");
        props["classname"] = className;
        element["entity_properties"] = props;
        var plugs = new Element(doc.Data, "", id(), "DmePlugList");
        plugs["names"] = new StringArray();
        plugs["dataTypes"] = new IntArray();
        plugs["plugTypes"] = new IntArray();
        plugs["descriptions"] = new StringArray();
        element["relayPlugData"] = plugs;
        element["connectionsData"] = new ElementArray();
        element["hitNormal"] = Vector3.UnitZ;
        element["isProceduralEntity"] = false;
    }

    private static Binding ReadBinding(MapDocument doc, Element node, SmartPropProfile profile)
    {
        if (!IsWorldChild(doc, node) || Field(node, "shapeReferences") is not IList<Element> { Count: 1 } refs ||
            refs[0] is not { Stub: false, ClassName: "DmElement" } wrapper)
            throw Unsupported("需要 world 直属且只绑定一条原生路径的 SmartProp。");
        var target = RequireElement(wrapper, "value");
        if (!Equals(Field(target, "referenceName"), profile.PathReference) ||
            Field(target, "targetReferenceID") is not ulong reference || reference == 0)
            throw Unsupported("路径绑定的名称或 referenceID 不符合档案。");
        var paths = PointCreation.World(doc).GetArray<Element>("children")!.Where(e =>
            e is { Stub: false, ClassName: "CMapPath" } && Equals(Field(e, "referenceID"), reference)).ToArray();
        if (paths.Length != 1 || Field(paths[0], "children") is not IList<Element> { Count: >= 2 and <= 64 } nodes ||
            nodes.Any(e => e is not { Stub: false, ClassName: "CMapPathNode" } ||
                Field(e, "origin") is not Vector3 p || !PathGeometry.InBounds(p)))
            throw Unsupported("路径对象或采样节点缺失、重复或超出支持范围。");
        return new(paths[0], nodes.ToArray(), target);
    }

    internal static (Guid ObjectId, PathSmartPropPreview Detail) Edit(MapDocument doc, JsonElement operation)
    {
        var node = Read(doc, operation.GetProperty("objectId").GetGuid());
        var profile = SmartPropProfiles.Find(Field(node, "smartPropFilename") as string);
        if (profile is null || !profile.Fits.Contains("path")) throw Unsupported("该资产未登记原生路径输入。");
        var binding = ReadBinding(doc, node, profile);
        if (!Equals(Field(node, "evaluationLocked"), false) || !Equals(Field(binding.Path, "interpolationType"), 1) ||
            !Equals(Field(binding.Path, "closedLoop"), false) || !Equals(Field(binding.Path, "scales"), Vector3.One) ||
            !Equals(Field(binding.Path, "angles"), new QAngle()) ||
            binding.Nodes.Any(e => !Equals(Field(e, "inTangent"), Vector3.Zero) || !Equals(Field(e, "outTangent"), Vector3.Zero) ||
                !Equals(Field(e, "inTangentType"), 1) || !Equals(Field(e, "outTangentType"), 1)))
            throw Unsupported("当前只编辑未锁定、开放且保持默认切线的支持路径。");
        RequireSingleOwner(doc, [binding.Reference.ID, .. binding.Nodes.Select(child => child.ID)]);
        var reference = (ulong)binding.Path["referenceID"]!;
        bool AdditionalReference(AttributeList fields, Guid owner) => fields.Any(field =>
            (owner, field.Key) != (binding.Reference.ID, "targetReferenceID") &&
            (owner, field.Key) != (binding.Path.ID, "referenceID") &&
            (field.Value is ulong value && value == reference || field.Value is IEnumerable<ulong> ids && ids.Contains(reference)));
        if (AdditionalReference(doc.Data.PrefixAttributes, doc.Data.PrefixElementId) ||
            doc.Data.AllElements.Any(e => !e.Stub && AdditionalReference(e, e.ID)))
            throw new QueryException("SMARTPROP_PATH_SHARED", "路径被多个对象引用或 referenceID 不唯一。");

        var geometry = PathGeometry.Read(operation.GetProperty("path"));
        if (geometry.Points.Length != binding.Nodes.Length)
            throw PathGeometry.Invalid("原位编辑须保持采样节点数，元素 UUID 按顺序保留。");
        if (geometry.Points.SequenceEqual(binding.Nodes.Select(e => (Vector3)e["origin"]!)))
            throw new QueryException("NO_CHANGE", "路径节点已符合请求。");
        RequireMovable(binding.Path);
        foreach (var child in binding.Nodes)
            RequireMovable(child);
        binding.Path["origin"] = geometry.Points[0];
        for (var i = 0; i < binding.Nodes.Length; i++) binding.Nodes[i]["origin"] = geometry.Points[i];
        return (node.ID, Describe(node, profile, binding, geometry.MaxDeviation));
    }

    internal static PathSmartPropPreview? Inspect(MapDocument doc, Element node, SmartPropProfile? profile)
    {
        if (profile is null || !profile.Fits.Contains("path")) return null;
        try { return Describe(node, profile, ReadBinding(doc, node, profile), null); }
        catch (QueryException ex) when (ex.Code == "SMARTPROP_UNSUPPORTED") { return null; }
    }

    private static PathSmartPropPreview Describe(Element node, SmartPropProfile profile, Binding binding, float? deviation) =>
        new(node.ID, profile.Asset, binding.Path.ID, binding.Nodes.Select(e => e.ID).ToArray(),
            ((ulong)binding.Path["referenceID"]!).ToString(CultureInfo.InvariantCulture),
            binding.Nodes.Select(e => LayoutEdits.Vector((Vector3)e["origin"]!)).ToArray(), deviation, profile.UsesTrace);
}
