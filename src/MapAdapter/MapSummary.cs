using System.Numerics;
using Datamodel;

namespace Cs2MapAdapter;

internal static class MapSummary
{
    internal static object Create(MapDocument document, string source)
    {
        var data = document.Data;
        var entities = data.AllElements.Where(x => !x.Stub && x.ClassName == "CMapEntity").ToArray();
        var views = entities.Select(entity =>
        {
            var properties = entity.TryGetValue("entity_properties", out var value) ? value as Element : null;
            string? Property(string name) => properties is not null && properties.TryGetValue(name, out var result) ? result as string : null;
            var origin = entity.TryGetValue("origin", out var position) && position is Vector3 vector ? new[] { vector.X, vector.Y, vector.Z } : null;
            var angles = entity.TryGetValue("angles", out var rotation) && rotation is QAngle angle ? new[] { angle.Pitch, angle.Yaw, angle.Roll } : null;
            return new
            {
                entityId = entity.ID,
                className = Property("classname"),
                targetName = Property("targetname"),
                origin,
                angles,
                coordinateSpace = "local",
                parentIds = data.AllElements.Where(parent => !parent.Stub && parent.TryGetValue("children", out var children) && children is IEnumerable<Element> elements && elements.Any(child => child is not null && child.ID == entity.ID)).Select(parent => parent.ID).ToArray()
            };
        }).ToArray();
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
            entityClasses = views.GroupBy(x => x.className ?? "<missing-classname>").OrderBy(x => x.Key, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count()),
            entities = views,
            limitations = new[] { "坐标是元素局部坐标，未换算父级变换或 prefab。", "解析成功不等于 Hammer 或游戏验收通过。" }
        };
    }
}
