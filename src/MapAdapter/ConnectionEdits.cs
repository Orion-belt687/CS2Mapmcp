using System.Text.Json;
using System.Text.RegularExpressions;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record ConnectionOperation(string Type, Guid SourceEntityId, Guid ConnectionId, string OldParam, string NewParam);
internal sealed record ConnectionEditPreview(int SchemaVersion, string SnapshotId, ConnectionOperation Operation, string? SourceName,
    string Output, Guid TargetEntityId, string TargetName, string ScriptAsset, string Input);

internal static class ConnectionEdits
{
    private static string? Text(Element? element, string key) =>
        element is { Stub: false } && element.TryGetValue(key, out var value) ? value as string : null;

    // A shared DMX element would change every link to it even with a single attribute diff.
    private static int References(AttributeList attributes, Guid id) => attributes.Sum(a => a.Value switch
    {
        Element e when e.ID == id => 1,
        IEnumerable<Element> items => items.Count(e => e?.ID == id),
        _ => 0
    });

    internal static bool HasSingleReference(MapDocument doc, Guid id) =>
        References(doc.Data.PrefixAttributes, id) + doc.Data.AllElements.Where(e => !e.Stub).Sum(e => References(e, id)) == 1;

    internal static void ValidateDocument(MapDocument doc, JsonElement input)
    {
        if (input.GetProperty("snapshotId").GetString() != doc.FileHash) throw new QueryException("MAP_CHANGED", "地图快照已变化。");
        if (!doc.Header.CanWrite) throw new QueryException("FORMAT_NOT_WRITABLE", "仅支持 binary 9 / vmap 40。");
        try { MapDocument.ValidateGraphForSave(doc.Data); }
        catch (NotSupportedException e) { throw new QueryException("GRAPH_NOT_WRITABLE", e.Message); }
    }

    internal static (Element Connection, ConnectionEditPreview Preview) Resolve(MapDocument doc, JsonElement input)
    {
        ValidateDocument(doc, input);
        var op = input.GetProperty("operation").Deserialize<ConnectionOperation>(JsonFiles.Options);
        if (op is not { Type: "update_connection", OldParam.Length: > 0 and <= 256, NewParam.Length: > 0 and <= 256 })
            throw new QueryException("INVALID_ARGUMENT", "仅支持替换已有脚本输入名。");
        if (op.OldParam == op.NewParam) throw new QueryException("NO_CHANGE", "新旧参数相同。");
        var entities = MapQueries.Entities(doc);
        var source = entities.FirstOrDefault(e => e.ID == op.SourceEntityId);
        if (source is null || Text(MapQueries.Properties(source), "classname") != "func_button"
            || !source.TryGetValue("connectionsData", out var raw) || raw is not IEnumerable<Element> links)
            throw new QueryException("SOURCE_NOT_SUPPORTED", "来源须为含保存连接的 func_button。");
        var c = links.FirstOrDefault(e => e.ID == op.ConnectionId);
        if (c is null || c.Stub || c.ClassName != "DmeConnectionData")
            throw new QueryException("CONNECTION_NOT_FOUND", "该按钮没有指定的保存连接。");
        if (!HasSingleReference(doc, c.ID))
            throw new QueryException("SHARED_CONNECTION", "连接元素有多个引用。");
        var target = Text(c, "targetName");
        if (Text(c, "outputName") != "OnPressed" || Text(c, "inputName") != "RunScriptInput"
            || !c.TryGetValue("targetType", out var type) || type is not 7
            || target is null || !Regex.IsMatch(target, @"\A[A-Za-z0-9_-]+\z"))
            throw new QueryException("CONNECTION_NOT_SUPPORTED", "仅支持 OnPressed 到普通名称目标的 RunScriptInput。");
        var matches = entities.Where(e => string.Equals(Text(MapQueries.Properties(e), "targetname"), target, StringComparison.OrdinalIgnoreCase)).ToArray();
        var props = matches.Length == 1 ? MapQueries.Properties(matches[0]) : null;
        if (Text(props, "targetname") != target || Text(props, "classname") != "point_script" || Text(props, "cs_script") is not { Length: > 0 } asset)
            throw new QueryException("TARGET_NOT_SUPPORTED", "目标须唯一匹配具备 cs_script 的 point_script。");
        if (Text(c, "overrideParam") != op.OldParam) throw new QueryException("OLD_VALUE_MISMATCH", "连接参数与预期原值不同。");
        return (c, new(1, doc.FileHash, op, Text(MapQueries.Properties(source), "targetname"), "OnPressed", matches[0].ID, target, asset, "RunScriptInput"));
    }
}
