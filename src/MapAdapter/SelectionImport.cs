using System.Numerics;
using System.Text.Json;
using System.Text.RegularExpressions;
using Datamodel;
using static Cs2MapAdapter.LayoutEdits;

namespace Cs2MapAdapter;

internal static class SelectionImport
{
    private static QueryException Block(string message) => new("IMPORT_DEPENDENCY", message);

    internal static (Guid, object) Apply(MapDocument target, JsonElement op, JsonElement saved, string sourcePath)
    {
        using var source = MapDocument.Read(sourcePath);
        if (source.FileHash != op.GetProperty("sourceSnapshotId").GetString())
            throw new QueryException("IMPORT_SOURCE_CHANGED", "跨图选集的源快照已变化。");
        if (!source.Header.CanWrite) throw Block("选件源图须为 binary 9 / vmap 40。");
        MapDocument.ValidateGraphForSave(source.Data);
        var sourceWorld = PointCreation.World(source);
        var world = PointCreation.World(target);
        var sourceChildren = sourceWorld.GetArray<Element>("children")!;
        var selection = op.GetProperty("objectIds").EnumerateArray().Select(id => id.GetGuid()).ToArray();
        if (selection.Length is < 1 or > 32 || selection.Distinct().Count() != selection.Length)
            throw Block("请选择 1–32 个不同的源图直属对象。");
        var roots = selection.Select(id => sourceChildren.SingleOrDefault(e => e.ID == id && Node(e)) ??
            throw Block($"源对象 {id} 缺失、位于非直属父级或类型不支持。")).ToArray();
        var members = Members(roots);
        var references = members.Values.Select(e => Field(e, "referenceID")).OfType<ulong>().Where(n => n != 0).ToHashSet();
        foreach (var member in members.Values)
            foreach (var field in member)
            {
                foreach (var link in Links(field.Value))
                    if (!members.ContainsKey(link.ID))
                        throw Block($"对象 {member.ID}.{field.Key} → {link.ID} 未进入选集。");
                if (field.Key != "referenceID" && (field.Value is ulong n && (references.Contains(n) || field.Key == "targetReferenceID" && n != 0)
                    || field.Value is IEnumerable<ulong> array && array.Any(references.Contains)))
                    throw Block($"对象 {member.ID}.{field.Key} 的数值引用无法迁移。");
            }

        var targetNames = MapQueries.Entities(target).Select(MapQueries.Properties)
            .OfType<Element>().Select(p => Field(p, "targetname")).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
        var sourceNames = MapQueries.Entities(source).Select(MapQueries.Properties).OfType<Element>()
            .ToLookup(p => Field(p, "targetname") as string ?? "", StringComparer.OrdinalIgnoreCase);
        var suffix = op.TryGetProperty("nameSuffix", out var rename) ? rename.GetString()! : "";
        var names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var entities = members.Values.Where(e => e.ClassName == "CMapEntity").ToArray();
        var properties = entities.Select(e => MapQueries.Properties(e) ?? throw Block($"实体 {e.ID} 缺少属性。")).ToArray();
        foreach (var p in properties)
        {
            if (Field(p, "targetname") is not string { Length: > 0 } old) continue;
            var next = old + suffix;
            if (sourceNames[old].Count() != 1 || !names.TryAdd(old, next) ||
                !Regex.IsMatch(next, @"\A[A-Za-z0-9_-]{1,128}\z") || !targetNames.Add(next))
                throw Block($"实体属性 {p.ID} 的名称冲突或不受支持：{old} → {next}。");
        }
        var links = NameReferences(source, members, names, "import_selection").Where(link => members.ContainsKey(link.Owner.ID)).ToArray();
        foreach (var link in links)
            if (!names.ContainsKey(link.Name))
                throw Block($"引用 {link.Owner.ID}.{link.Key} → {link.Name} 缺少源对象。");
        var scripts = new Dictionary<string, string[]>();
        var required = op.TryGetProperty("scriptEntityNames", out var scriptNames) ? scriptNames : default;
        foreach (var p in properties)
        {
            if (Field(p, "parentname") is string { Length: > 0 } parent &&
                (Field(p, "parentAttachmentName") is string { Length: > 0 } || !Equals(Field(p, "useLocalOffset"), "0")))
                throw Block($"实体属性 {p.ID} 的父级 {parent} 带有未知附件或局部偏移。");
            if (Field(p, "vscripts") is string { Length: > 0 }) throw Block($"实体属性 {p.ID} 使用未支持的 vscripts。");
            if (Field(p, "cs_script") is not string { Length: > 0 } asset) continue;
            if (suffix.Length > 0 || required.ValueKind == JsonValueKind.Undefined || !required.TryGetProperty(asset, out var audited))
                throw Block($"脚本 {asset} 需要审阅实体名称并保留源名称。");
            var deps = audited.EnumerateArray().Select(value => value.GetString()!).ToArray();
            foreach (var name in deps)
                if (!names.ContainsKey(name)) throw Block($"脚本 {asset} 引用的实体 {name} 未进入选集。");
            scripts[asset] = deps;
        }
        if (required.ValueKind != JsonValueKind.Undefined && required.EnumerateObject().Any(pair => !scripts.ContainsKey(pair.Name)))
            throw Block("scriptEntityNames 含有不在选集中的脚本。");

        var seed = saved.ValueKind == JsonValueKind.Undefined ? Guid.NewGuid() : saved.GetProperty("seed").GetGuid();
        var delta = PointFields.Vector(op.GetProperty("translation"));
        var copies = Copy(target, members, seed);
        foreach (var member in members.Values.Where(Node))
        {
            if (Field(member, "origin") is not Vector3 position) throw Block($"对象 {member.ID} 缺少坐标。");
            var translated = position + delta;
            if (Vector(translated).Any(n => !(MathF.Abs(n) <= 32768))) throw Block($"对象 {member.ID} 的目标位置超出地图范围。");
            copies[member.ID]["origin"] = translated;
        }
        foreach (var p in properties)
            if (Field(p, "targetname") is string { Length: > 0 } old) copies[p.ID]["targetname"] = names[old];
        foreach (var link in links) copies[link.Owner.ID][link.Key] = names[link.Name];
        foreach (var root in roots) world.GetArray<Element>("children")!.Add(copies[root.ID]);
        var models = properties.Where(p => Field(p, "model") is string { Length: > 0 })
            .Select(p => new { entityClass = Field(p, "classname"), model = Field(p, "model") }).Distinct().ToArray();
        var materials = members.Values.Where(e => e.ClassName == "CDmePolygonMesh")
            .SelectMany(e => e.GetArray<string>("materials") ?? []).Distinct().ToArray();
        var soundEvents = properties.SelectMany(p => p.Where(a =>
            a.Key is "soundName" or "noise1" or "noise2" or "startsound" or "stopsound" && a.Value is string { Length: > 0 })
            .Select(a => (string)a.Value!)).Distinct().ToArray();
        var imported = copies[roots[0].ID].ID;
        return (imported, new { seed, sourceSnapshotId = source.FileHash, sourceWorldId = sourceWorld.ID, targetWorldId = world.ID,
            sourceRootIds = selection, copies = copies.ToDictionary(pair => pair.Key, pair => pair.Value.ID), names,
            entities = entities.Select(e => new { sourceId = e.ID, objectId = copies[e.ID].ID, origin = Vector((Vector3)copies[e.ID]["origin"]!) }).ToArray(),
            links = links.Select(l => new { owner = l.Owner.ID, importedOwner = copies[l.Owner.ID].ID, field = l.Key,
                before = l.Name, after = names[l.Name], output = Field(l.Owner, "outputName"), input = Field(l.Owner, "inputName"),
                parameter = Field(l.Owner, "overrideParam") }).ToArray(), scripts, models, materials, soundEvents });
    }
}
