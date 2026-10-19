namespace Cs2MapAdapter;

internal static class MapSummary
{
    internal static object Create(MapDocument document, string source)
    {
        var data = document.Data;
        var views = MapQueries.Entities(document).Select(entity => MapQueries.View(document, entity)).ToArray();
        return new
        {
            schemaVersion = 1,
            source,
            fileSha256 = document.FileHash,
            bytes = document.Bytes.Length,
            header = document.Header,
            candidateRoundtripSupported = document.Header.CanWrite,
            rootId = data.Root?.ID,
            elements = data.AllElements.Count,
            prefixAttributes = data.PrefixAttributes.Count,
            elementClasses = data.AllElements.GroupBy(x => x.Stub ? "<external-stub>" : x.ClassName).OrderBy(x => x.Key, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count()),
            entityCount = views.Length,
            entityClasses = views.GroupBy(x => x.ClassName ?? "<missing-classname>").OrderBy(x => x.Key, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count()),
            entities = views,
            limitations = new[] { "坐标是元素局部坐标，未换算父级变换或 prefab。", "解析成功不等于 Hammer 或游戏验收通过。" }
        };
    }
}
