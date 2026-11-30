using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class MapQueries
{
    internal static readonly string[] Limitations = ["坐标和朝向为局部值，未换算父级或 prefab 变换。", "parentIds 仅表示直接 children 引用的父级。"];
    internal static Element[] Entities(MapDocument doc) => doc.Data.AllElements
        .Where(e => !e.Stub && e.ClassName == "CMapEntity").OrderBy(e => e.ID.ToString(), StringComparer.Ordinal).ToArray();
    internal static Element? Properties(Element e) => e.TryGetValue("entity_properties", out var p) ? p as Element : null;
    internal static EntityView View(MapDocument doc, Element e)
    {
        var properties = Properties(e);
        string? Prop(string key) => properties is not null && !properties.Stub && properties.TryGetValue(key, out var v) ? v as string : null;
        return new(e.ID, Prop("classname"), Prop("targetname"),
            e.TryGetValue("origin", out var o) && o is Vector3 v ? [v.X, v.Y, v.Z] : null,
            e.TryGetValue("angles", out var a) && a is QAngle q ? [q.Pitch, q.Yaw, q.Roll] : null,
            "local", doc.Data.AllElements.Where(p => !p.Stub && p.TryGetValue("children", out var c)
                && c is IEnumerable<Element> children && children.Any(child => child?.ID == e.ID))
                .Select(p => p.ID).OrderBy(id => id.ToString(), StringComparer.Ordinal).ToArray());
    }
    private sealed record Cursor(string SnapshotId, string Path, string? ClassName, string? TargetName, int Limit, int Offset);
    internal static object Run(string action, string path, string json)
    {
        if (!Path.IsPathFullyQualified(path) || !string.Equals(Path.GetExtension(path), ".vmap", StringComparison.OrdinalIgnoreCase))
            throw new QueryException("INVALID_ARGUMENT", "地图必须为 .vmap 绝对路径。");
        using var options = JsonDocument.Parse(json);
        var input = options.RootElement;
        if (input.ValueKind != JsonValueKind.Object) throw new QueryException("INVALID_ARGUMENT", "查询参数必须为 JSON 对象。");
        string? Text(string key) => input.TryGetProperty(key, out var v) ? v.GetString() : null;
        using var doc = Read(path);
        if (action == "overview") return MapOverview.Read(doc, path, input);
        if (action == "mesh") return MeshInspection.Read(doc, input);
        if (action == "mesh-contact") return MeshContact.Inspect(doc, input);
        if (action == "smartprop") return SmartPropInstance.Inspect(doc, input);
        void CheckSnapshot(string? snapshot)
        {
            if (snapshot != doc.FileHash) throw new QueryException("MAP_CHANGED", "地图快照已变化，请重新查询。");
        }
        if (action == "summary" && input.TryGetProperty("validateForCreation", out var validate) && validate.ValueKind == JsonValueKind.True)
            ConnectionEdits.ValidateDocument(doc, input);
        bool spatial = input.TryGetProperty("spatial", out _);
        if (spatial && action is "geometry" or "find") return SpatialQuery.Run(doc, path, action, input);
        if (action == "geometry") return WorldGeometry.Catalog(doc);
        var entities = Entities(doc);
        if (action == "summary")
            return new SummaryResult(1, doc.FileHash, doc.Header, doc.Bytes.Length, doc.Data.AllElements.Count,
                entities.Length, entities.Select(e => View(doc, e)).GroupBy(e => e.ClassName ?? "<missing-classname>")
                    .ToDictionary(g => g.Key, g => g.Count()), Limitations);
        if (action == "get")
        {
            if (Text("snapshotId") is not string snapshot) throw new QueryException("INVALID_ARGUMENT", "snapshotId 必填。");
            CheckSnapshot(snapshot);
            if (!Guid.TryParse(Text("entityId"), out var id)) throw new QueryException("INVALID_ARGUMENT", "entityId 必须为 GUID。");
            var entity = entities.FirstOrDefault(e => e.ID == id) ?? throw new QueryException("ENTITY_NOT_FOUND", "没有找到指定实体 ID。");
            Dictionary<string, System.Text.Json.Nodes.JsonNode> Attributes(Element? e) => e is null || e.Stub ? [] : e.ToDictionary(a => a.Key, a =>
            {
                var value = SemanticSnapshot.CanonicalValue(a.Value);
                value["overrideType"] = e.GetOverrideType(a.Key)?.ToString();
                return value;
            });
            var detail = new EntityResult(1, doc.FileHash, View(doc, entity), Attributes(entity), Attributes(Properties(entity)), Limitations);
            if (spatial) return new { detail.SchemaVersion, detail.SnapshotId, detail.Entity, detail.Attributes, detail.Properties,
                limitations = new[] { "entity 保存局部值；spatial 按编辑器摆放计算，未应用运行时 parentname。" }, spatial = SpatialQuery.Run(doc, path, action, input) };
            return detail;
        }
        if (action != "find") throw new QueryException("INVALID_ARGUMENT", "未知查询操作。");
        var className = Text("className");
        var targetName = Text("targetName");
        var limit = input.TryGetProperty("limit", out var l) ? l.GetInt32() : 20;
        if (limit is < 1 or > 50) throw new QueryException("INVALID_ARGUMENT", "limit 必须在 1 到 50 之间。");
        var offset = 0;
        if (Text("cursor") is string token)
        {
            if (token.Length > 8192) throw new QueryException("INVALID_CURSOR", "游标过长。");
            Cursor cursor;
            try { cursor = JsonSerializer.Deserialize<Cursor>(Convert.FromBase64String(token)) ?? throw new FormatException(); }
            catch (Exception ex) when (ex is FormatException or JsonException) { throw new QueryException("INVALID_CURSOR", "无法解析游标。"); }
            if (cursor.Path != Path.GetFullPath(path) || cursor.ClassName != className || cursor.TargetName != targetName || cursor.Limit != limit || cursor.Offset < 1)
                throw new QueryException("INVALID_CURSOR", "游标与查询条件不匹配。");
            CheckSnapshot(cursor.SnapshotId);
            offset = cursor.Offset;
        }
        var matches = entities.Select(e => View(doc, e)).Where(e => (className is null || e.ClassName == className) && (targetName is null || e.TargetName == targetName)).ToArray();
        if (offset > matches.Length) throw new QueryException("INVALID_CURSOR", "游标超出结果范围。");
        var page = matches.Skip(offset).Take(limit).ToArray();
        var next = offset + page.Length;
        return new FindResult(1, doc.FileHash, matches.Length, page, next < matches.Length
            ? Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(new Cursor(doc.FileHash, Path.GetFullPath(path), className, targetName, limit, next))) : null);
    }
    private static MapDocument Read(string path)
    {
        try { return MapDocument.Read(path); }
        catch (IOException ex) { throw new QueryException("MAP_READ_FAILED", ex.Message); }
        catch (UnauthorizedAccessException ex) { throw new QueryException("MAP_READ_FAILED", ex.Message); }
        catch (Exception ex) { throw new QueryException("MAP_PARSE_FAILED", ex.Message); }
    }
}
