using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class MapConnections
{
    internal static object Run(string path, string json)
    {
        using var input = JsonDocument.Parse(json);
        using var doc = MapDocument.Read(path);
        var q = input.RootElement;
        if (q.TryGetProperty("snapshotId", out var snap) && snap.GetString() != doc.FileHash)
            throw new QueryException("MAP_CHANGED", "地图快照已变化。");
        var entities = MapQueries.Entities(doc);
        if (entities.Length > 10000) throw new QueryException("MAP_INPUT_LIMIT", "关联查询最多读取 10000 个实体。");
        string? Text(Element? e, string key) => e is not null && e.TryGetValue(key, out var v) ? v as string : null;
        var views = entities.Select(e => new {
            entityId = e.ID, className = Text(MapQueries.Properties(e), "classname"), targetName = Text(MapQueries.Properties(e), "targetname"),
            resources = new[] { "cs_script", "vscripts", "graph_def", "model" }.Where(k => !string.IsNullOrEmpty(Text(MapQueries.Properties(e), k)))
                .ToDictionary(k => k, k => Text(MapQueries.Properties(e), k))
        }).ToArray();
        var connections = new List<object>();
        foreach (var e in entities)
        {
            if (!e.TryGetValue("connectionsData", out var raw)) continue;
            if (raw is not IEnumerable<Element> links) throw new QueryException("MAP_CONNECTION_FORMAT", "connectionsData 不是元素数组。");
            foreach (var c in links)
            {
                if (c is null || c.Stub || c.ClassName != "DmeConnectionData") throw new QueryException("MAP_CONNECTION_FORMAT", "不支持的连接元素。");
                if (connections.Count >= 20000) throw new QueryException("MAP_INPUT_LIMIT", "连接数超过 20000。");
                var target = Text(c, "targetName");
                var type = c.TryGetValue("targetType", out var t) ? t as int? : null;
                var literal = type == 7 && !string.IsNullOrEmpty(target) && !target.StartsWith('!') && !target.Contains('*') && !target.Contains('?');
                var matches = literal ? views.Where(v => v.targetName == target).Select(v => v.entityId).ToArray() : [];
                connections.Add(new { connectionId = c.ID, sourceEntityId = e.ID, output = Text(c, "outputName"), target, targetType = type,
                    input = Text(c, "inputName"), parameter = Text(c, "overrideParam"), targetEntityIds = matches,
                    resolution = !literal ? "unresolved" : matches.Length == 0 ? "not_found_in_scope" : matches.Length > 1 ? "ambiguous" : "resolved",
                    evidence = new { kind = "saved_map", elementId = c.ID, attribute = "connectionsData", sourceEntityId = e.ID },
                    attributes = c.ToDictionary(a => a.Key, a => SemanticSnapshot.CanonicalValue(a.Value)) });
            }
        }
        return new { schemaVersion = 1, snapshotId = doc.FileHash, entities = views, connections,
            limitations = new[] { "仅解析保存的 DmeConnectionData；targetType=7 的普通名称按原文匹配。", "不展开 prefab 或运行时创建实体；未匹配不等于运行时不存在。" } };
    }
}
