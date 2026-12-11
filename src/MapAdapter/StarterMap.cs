using System.Text.Json;
using System.Text.RegularExpressions;
using Datamodel;
using DM = Datamodel.Datamodel;

namespace Cs2MapAdapter;

// Deliberate NEW-map export: retain the native root closure after removing its
// scene children. The source file is never changed or replaced.
internal static class StarterMap
{
    internal static object Create(string source, string directory, string json)
    {
        using var request = JsonDocument.Parse(json);
        var input = request.RootElement;
        var planId = input.GetProperty("planId").GetGuid();
        directory = Path.GetFullPath(directory);
        var expectedDirectory = Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), ".local", "p7", "creation", planId.ToString()));
        if (!string.Equals(directory, expectedDirectory, StringComparison.OrdinalIgnoreCase))
            throw new QueryException("PATH_NOT_ALLOWED", "新图目录与计划编号不符。");
        SourceTransactions.NoLinks(directory);
        SourceTransactions.NoLinks(source);
        using var original = MapDocument.Read(source);
        if (!original.Header.CanWrite) throw new QueryException("FORMAT_NOT_WRITABLE", "预设新图仅支持 binary 9 / vmap 40。");
        if (original.FileHash != input.GetProperty("snapshotId").GetString()) throw new QueryException("MAP_CHANGED", "模板已变化。");
        MapDocument.ValidateGraphForSave(original.Data);
        var world = PointCreation.World(original);
        var children = world.GetArray<Element>("children")!;
        var removedChildren = children.Count;
        // Native visibility and selection metadata can also own scene nodes.
        // Clear those references during this explicit new-scene export; merely
        // emptying world.children would import the old objects again.
        var sceneNodes = original.Data.AllElements.Where(element => element != original.Data.Root && element != world &&
            element.ClassName.StartsWith("CMap", StringComparison.Ordinal) &&
            element.ClassName is not ("CMapSelectionSet" or "CMapVariableSet")).Select(element => element.ID).ToHashSet();
        foreach (var element in original.Data.AllElements.Where(element => !element.Stub))
            foreach (var attribute in element.ToArray())
            {
                if (attribute.Value is Element link && sceneNodes.Contains(link.ID)) element[attribute.Key] = null;
                else if (attribute.Value is ElementArray links)
                    for (var index = links.Count - 1; index >= 0; index--)
                        if (links[index] is { } member && sceneNodes.Contains(member.ID)) links.RemoveAt(index);
            }
        children.Clear();
        using var exported = new DM("vmap", 40);
        exported.Root = exported.ImportElement(original.Data.Root!, DM.ImportRecursionMode.Recursive, DM.ImportOverwriteMode.None);
        foreach (var attribute in original.Data.PrefixAttributes)
        {
            if (attribute.Value is Element or IEnumerable<Element>)
                throw new QueryException("MAP_NOT_SUPPORTED", "新图模板前缀含元素引用，须先准备专用模板。");
            exported.PrefixAttributes[attribute.Key] = attribute.Value;
            if (original.Data.PrefixAttributes.GetOverrideType(attribute.Key) is { } tag)
                exported.PrefixAttributes.SetOverrideType(attribute.Key, tag);
        }
        var seed = Path.Combine(directory, "starter-seed.vmap");
        using (var output = new FileStream(seed, FileMode.CreateNew, FileAccess.Write, FileShare.None)) exported.Save(output, "binary", 9);
        using var map = MapDocument.Read(seed);
        if (MapQueries.Entities(map).Length != 0)
            throw new QueryException("TEMPLATE_NOT_EMPTY", "移除场景 children 后仍有实体引用，请使用专用空白模板。");
        foreach (var resource in input.GetProperty("materialHashes").EnumerateObject())
            map.SelectedMaterialHashes[resource.Name] = resource.Value.GetString()!;
        var operation = input.GetProperty("operation");
        var batchInput = JsonSerializer.SerializeToElement(new { snapshotId = map.FileHash, operation }, JsonFiles.Options);
        var batch = BatchEdits.Build(map, batchInput, false);
        if (input.TryGetProperty("scriptAsset", out var script))
        {
            var asset = script.GetString()!;
            if (!Regex.IsMatch(asset, @"\Amaps/scripts/[a-z0-9_]+\.vjs\z")) throw new QueryException("INVALID_ARGUMENT", "预设脚本路径无效。");
            var entity = map.Data.AllElements.Single(element => element.ID == batch.Aliases["script"]);
            MapQueries.Properties(entity)!["cs_script"] = asset;
        }
        var expected = SemanticSnapshot.Capture(map.Data);
        var candidate = Path.Combine(directory, "candidate.vmap");
        map.SaveCopy(candidate);
        using var reread = MapDocument.Read(candidate);
        if (!SemanticSnapshot.Compare(expected, SemanticSnapshot.Capture(reread.Data)).Equal)
            throw new QueryException("UNEXPECTED_DIFF", "预设新图保存后语义差异不符。");
        if (SourceTransactions.HashFile(source) != original.FileHash) throw new QueryException("MAP_CHANGED", "生成预设新图期间模板已变化。");
        return new { candidateSnapshotId = reread.FileHash, removedTemplateChildren = removedChildren, aliases = batch.Aliases,
            entities = MapQueries.Entities(reread).Length, scope = "new_map_root_export", sourceUnchanged = true };
    }
}
