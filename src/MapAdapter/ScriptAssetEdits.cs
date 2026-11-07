using System.Text.Json;
using System.Text.RegularExpressions;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record ScriptAssetOperation(string Type, Guid EntityId, string OldAsset, string NewAsset);
internal sealed record ScriptAssetPreview(int SchemaVersion, string SnapshotId, ScriptAssetOperation Operation,
    string TargetName, Guid PropertiesId);

internal static class ScriptAssetEdits
{
    internal static bool Requested(JsonElement input) =>
        input.GetProperty("operation").GetProperty("type").GetString() == "set_script_asset";

    internal static (Element Properties, ScriptAssetPreview Preview) Resolve(MapDocument doc, JsonElement input)
    {
        ConnectionEdits.ValidateDocument(doc, input);
        var op = input.GetProperty("operation").Deserialize<ScriptAssetOperation>(JsonFiles.Options);
        if (op is not { Type: "set_script_asset", NewAsset.Length: > 0 and <= 1024 }
            || !Regex.IsMatch(op.NewAsset, @"\A(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.vjs\z"))
            throw new QueryException("INVALID_ARGUMENT", "目标须为项目内的 .vjs 资源名。");
        var entities = MapQueries.Entities(doc);
        var entity = entities.FirstOrDefault(e => e.ID == op.EntityId)
            ?? throw new QueryException("ENTITY_NOT_FOUND", "没有找到指定实体。");
        var props = MapQueries.Properties(entity);
        if (props is not { Stub: false, ClassName: "EditGameClassProps" }
            || !props.TryGetValue("classname", out var cls) || !Equals(cls, "point_script")
            || !props.TryGetValue("cs_script", out var raw) || raw is not string old)
            throw new QueryException("ENTITY_NOT_SUPPORTED", "仅支持已有字符串 cs_script 的 point_script。");
        if (old != op.OldAsset) throw new QueryException("OLD_VALUE_MISMATCH", "脚本挂载与预期原值不符。");
        if (old == op.NewAsset) throw new QueryException("NO_CHANGE", "脚本资源相同。");
        if (!ConnectionEdits.HasSingleReference(doc, props.ID))
            throw new QueryException("SHARED_PROPERTIES", "实体属性表被多个位置引用。");
        if (!props.TryGetValue("targetname", out var target) || target is not string name
            || !Regex.IsMatch(name, @"\A[A-Za-z0-9_-]+\z")
            || entities.Count(e => MapQueries.Properties(e) is { Stub: false } p && p.TryGetValue("targetname", out var t)
                && string.Equals(t as string, name, StringComparison.OrdinalIgnoreCase)) != 1)
            throw new QueryException("TARGET_NOT_SUPPORTED", "需要唯一的普通实体名称以核对入边。");
        return (props, new(2, doc.FileHash, op, name, props.ID));
    }
}
