using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record WiringDetails(PointPlan? Point, Guid SourceEntityId, Guid ConnectionId, Guid? OldTargetId,
    string? OldTargetName, Guid? TargetEntityId, string? TargetName, string? ScriptAsset, string Parameter,
    int OutgoingBefore, int OutgoingAfter, Guid[] ExistingIncoming);
internal static class WiringEdits
{
    internal static bool Handles(string? type) => type is "add_connection" or "remove_connection" or "retarget_connection" or "compose";
    private static void Check(bool ok, string code, string reason)
    {
        if (!ok) throw new QueryException(code, reason);
    }
    private static string? Text(Element? e, string field) =>
        e is { Stub: false } && e.TryGetValue(field, out var v) ? v as string : null;
    private static string Field(Guid id, string key) => JsonSerializer.Serialize(new[] { "element", id.ToString(), "attribute", key });

    private static (JsonElement Edge, PointPlan Point, Guid[] ExistingIncoming) CreateAndMount(
        MapDocument doc, JsonElement op, PointPlan? savedPoint, SemanticSnapshot before,
        HashSet<Guid> added, Dictionary<string, string> allowed)
    {
        var steps = op.GetProperty("steps");
        Check(steps.GetArrayLength() == 3, "INVALID_ARGUMENT", "组合计划需要三个有序步骤。");
        var create = steps[0];
        var mount = steps[1];
        var edge = steps[2];
        var alias = create.GetProperty("alias").GetString();
        Check(create.GetProperty("type").GetString() == "create_point_entity" && mount.GetProperty("type").GetString() == "set_script_asset"
            && edge.GetProperty("type").GetString() is "add_connection" or "retarget_connection" && !string.IsNullOrEmpty(alias)
            && mount.GetProperty("entityAlias").GetString() == alias && edge.GetProperty("targetAlias").GetString() == alias,
            "ALIAS_INVALID", "挂载和连线必须引用本计划前一步创建的节点。");
        var pointOp = JsonSerializer.SerializeToElement(new { type = "create_point_entity", className = "point_script", coordinateSpace = "local",
            targetName = create.GetProperty("targetName").GetString(), origin = create.GetProperty("origin") });
        var point = savedPoint ?? PointCreation.Plan(doc, JsonSerializer.SerializeToElement(new { snapshotId = doc.FileHash, operation = pointOp }));
        Check(JsonElement.DeepEquals(point.Operation, pointOp), "PLAN_INVALID", "点实体操作与组合计划不符。");
        PointCreation.Apply(doc, JsonSerializer.SerializeToElement(point, JsonFiles.Options));
        added.UnionWith(point.Ids.All());
        var key = Field(point.WorldId, "children");
        var expected = JsonNode.Parse(before.Fields[key])!;
        expected["value"]!.AsArray().Add(SemanticSnapshot.CanonicalValue(doc.Data.AllElements[point.Ids.Entity]));
        allowed[key] = expected.ToJsonString();
        var props = doc.Data.AllElements[point.Ids.Properties]!;
        props["cs_script"] = mount.GetProperty("newAsset").GetString()!;
        var existingIncoming = MapQueries.Entities(doc).SelectMany(e => e.TryGetValue("connectionsData", out var raw) && raw is IEnumerable<Element> links
            ? links : Enumerable.Empty<Element>()).Where(c => Text(c, "targetName") == Text(props, "targetname")
            && c.TryGetValue("targetType", out var t) && t is 7).Select(c => c.ID).ToArray();
        return (edge, point, existingIncoming);
    }

    internal static (WiringDetails Details, SemanticSnapshot After, SemanticDifference Diff) Build(MapDocument doc, JsonElement input, bool apply)
    {
        ConnectionEdits.ValidateDocument(doc, input);
        var before = SemanticSnapshot.Capture(doc.Data);
        var op = input.GetProperty("operation");
        var edge = op;
        var saved = apply ? input.GetProperty("details").Deserialize<WiringDetails>(JsonFiles.Options)! : null;
        var allowed = new Dictionary<string, string>();
        var added = new HashSet<Guid>();
        var removed = new HashSet<Guid>();
        var world = PointCreation.World(doc);
        PointPlan? point = null;
        Guid[] existingIncoming = [];
        if (op.GetProperty("type").GetString() == "compose")
        {
            if (apply && saved!.Point is null) throw new QueryException("PLAN_INVALID", "缺少新节点身份。");
            (edge, point, existingIncoming) = CreateAndMount(doc, op, saved?.Point, before, added, allowed);
        }

        var entities = MapQueries.Entities(doc);
        Element Entity(Guid id) => entities.FirstOrDefault(e => e.ID == id) ?? throw new QueryException("ENTITY_NOT_FOUND", "地图中没有指定的实体。");
        void Direct(Element entity)
        {
            var parents = MapQueries.View(doc, entity).ParentIds;
            Check(parents.Length == 1 && parents[0] == world.ID, "HIERARCHY_NOT_SUPPORTED", "连线端点须为 world 的直属实体。");
        }
        Element NamedScript(string? name)
        {
            Check(name is not null && Regex.IsMatch(name, @"\A[A-Za-z0-9_-]+\z"), "TARGET_NOT_SUPPORTED", "目标必须是普通实体名。");
            var matches = entities.Where(e => string.Equals(Text(MapQueries.Properties(e), "targetname"), name, StringComparison.OrdinalIgnoreCase)).ToArray();
            Check(matches.Length == 1 && Text(MapQueries.Properties(matches[0]), "targetname") == name
                && Text(MapQueries.Properties(matches[0]), "classname") == "point_script", "TARGET_NOT_SUPPORTED", "目标名称必须唯一匹配脚本节点。");
            Direct(matches[0]);
            return matches[0];
        }
        var source = Entity(edge.GetProperty("sourceEntityId").GetGuid());
        Direct(source);
        Check(Text(MapQueries.Properties(source), "classname") == "func_button", "SOURCE_NOT_SUPPORTED", "来源须为 func_button。");
        var links = source.GetArray<Element>("connectionsData") ?? throw new QueryException("CONNECTION_FORMAT", "按钮缺少连接数组。");
        int count = links.Count;
        var type = edge.GetProperty("type").GetString();
        var param = edge.GetProperty("parameter").GetString()!;
        var arrayKey = Field(source.ID, "connectionsData");
        var expectedArray = JsonNode.Parse(before.Fields[arrayKey])!;
        var items = expectedArray["value"]!.AsArray();
        Element? oldTarget = null, target = null;
        string? targetName = null, oldName = null, asset = null;
        if (type != "remove_connection")
        {
            target = Entity(point?.Ids.Entity ?? edge.GetProperty("targetEntityId").GetGuid());
            targetName = Text(MapQueries.Properties(target), "targetname");
            Check(NamedScript(targetName).ID == target.ID, "TARGET_NOT_SUPPORTED", "名称与目标 UUID 不符。");
            asset = Text(MapQueries.Properties(target), "cs_script");
            Check(!string.IsNullOrEmpty(asset), "SCRIPT_ASSET_MISSING", "目标节点尚未挂载脚本。");
        }

        Guid connectionId;
        if (type == "add_connection")
        {
            connectionId = apply ? saved!.ConnectionId : Guid.NewGuid();
            Check(connectionId != Guid.Empty && connectionId != doc.Data.PrefixElementId && !doc.Data.AllElements.Any(e => e.ID == connectionId),
                "ID_CONFLICT", "新增连接 UUID 冲突。");
            // Seven typed fields from the Hammer-saved lab_button -> lab_script connection.
            var c = new Element(doc.Data, "", connectionId, "DmeConnectionData");
            c["outputName"] = "OnPressed"; c["targetType"] = 7; c["targetName"] = targetName!;
            c["inputName"] = "RunScriptInput"; c["overrideParam"] = param; c["delay"] = 0f; c["timesToFire"] = -1;
            links.Add(c);
            items.Add(SemanticSnapshot.CanonicalValue(c));
            added.Add(connectionId);
            allowed[arrayKey] = expectedArray.ToJsonString();
        }
        else
        {
            connectionId = edge.GetProperty("connectionId").GetGuid();
            var c = links.FirstOrDefault(e => e.ID == connectionId) ?? throw new QueryException("CONNECTION_NOT_FOUND", "按钮没有这条连接。");
            Check(!c.Stub && c.ClassName == "DmeConnectionData" && ConnectionEdits.HasSingleReference(doc, c.ID), "SHARED_CONNECTION", "连接格式未知或含其他引用。");
            oldName = Text(c, "targetName");
            Check(Text(c, "outputName") == "OnPressed" && Text(c, "inputName") == "RunScriptInput" && c.TryGetValue("targetType", out var t) && t is 7
                && Text(c, "overrideParam") == param && oldName == edge.GetProperty("oldTargetName").GetString(),
                "OLD_VALUE_MISMATCH", "原连接的端口、目标或参数与请求不符。");
            oldTarget = NamedScript(oldName);
            if (type == "remove_connection")
            {
                items.RemoveAt(links.IndexOf(c));
                links.Remove(c);
                doc.Data.AllElements.Remove(c, Datamodel.Datamodel.ElementList.RemoveMode.MakeNulls);
                removed.Add(c.ID);
                allowed[arrayKey] = expectedArray.ToJsonString();
            }
            else
            {
                Check(type == "retarget_connection" && oldTarget.ID != target!.ID, "NO_CHANGE", "改目标需要另一个脚本节点。");
                c["targetName"] = targetName!;
                allowed[Field(c.ID, "targetName")] = SemanticSnapshot.CanonicalValue(targetName).ToJsonString();
            }
        }
        var details = new WiringDetails(point, source.ID, connectionId, oldTarget?.ID, oldName, target?.ID, targetName, asset, param, count, links.Count, existingIncoming);
        if (apply) Check(JsonElement.DeepEquals(input.GetProperty("details"), JsonSerializer.SerializeToElement(details, JsonFiles.Options)),
            "PLAN_INVALID", "重建的节点、连接或端点与计划不符。");
        var after = SemanticSnapshot.Capture(doc.Data);
        var diff = SemanticSnapshot.Compare(before, after);
        VerifyDifference(diff, allowed, added, removed);
        return (details, after, diff);
    }
    private static void VerifyDifference(SemanticDifference diff, Dictionary<string, string> allowed,
        HashSet<Guid> added, HashSet<Guid> removed)
    {
        foreach (var change in diff.Changes)
        {
            if (allowed.Remove(change.Path, out var value))
            {
                Check(change.After == value, "UNEXPECTED_DIFF", "连接或父级数组与预期不符。");
                continue;
            }
            var path = JsonSerializer.Deserialize<string[]>(change.Path)!;
            Check(path.Length >= 3 && path[0] == "element" && Guid.TryParse(path[1], out var id)
                && (added.Contains(id) && change.Before is null || removed.Contains(id) && change.After is null),
                "UNEXPECTED_DIFF", "组合计划改变了范围外的字段。");
        }
        Check(allowed.Count == 0 && diff.Changes.Count > 0, "UNEXPECTED_DIFF", "缺少计划中的差异。");
    }
}
