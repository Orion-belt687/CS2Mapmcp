using Datamodel;
using DM = Datamodel.Datamodel;

namespace Cs2MapAdapter;

// Local A0 experiment only. Export the chosen root closure into a NEW map, never edit the source.
internal static class SampleSeed
{
    internal static object Create(string source, string directory)
    {
        var target = Path.GetFullPath(directory);
        var allowed = Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), ".local", "p9")) + Path.DirectorySeparatorChar;
        if (!target.StartsWith(allowed, StringComparison.OrdinalIgnoreCase) || !Directory.Exists(target))
            throw new QueryException("PATH_NOT_ALLOWED", "实验种子只写入已有的 .local/p9 子目录。");
        for (var parent = new DirectoryInfo(target); parent is not null; parent = parent.Parent)
            if ((parent.Attributes & FileAttributes.ReparsePoint) != 0) throw new QueryException("PATH_NOT_ALLOWED", "不接受链接目录。");
        using var original = MapDocument.Read(source);
        if (!original.Header.CanWrite) throw new QueryException("MAP_NOT_SUPPORTED", "种子来源须为 binary 9 / vmap 40。");
        using var seed = new DM("vmap", 40);
        seed.Root = seed.ImportElement(original.Data.Root!, DM.ImportRecursionMode.Recursive, DM.ImportOverwriteMode.None);
        foreach (var attr in original.Data.PrefixAttributes)
        {
            if (attr.Value is Element or IEnumerable<Element>) throw new QueryException("MAP_NOT_SUPPORTED", "种子前缀含元素引用。");
            seed.PrefixAttributes[attr.Key] = attr.Value;
        }
        var excluded = original.Data.AllElements.Where(e => !seed.AllElements.Any(n => n.ID == e.ID))
            .Select(e => new { id = e.ID, e.ClassName, e.Name, attributes = e.Select(a => a.Key).ToArray() }).ToArray();
        // The only excluded native toolscene member must be redundant preview metadata.
        if (excluded.Length != 1 || excluded[0].ClassName != "$prefix_element$" || excluded[0].attributes.Length != 3 ||
            excluded[0].attributes.Except(new[] { "asset_preview_thumbnail", "asset_preview_thumbnail_format", "map_asset_references" }).Any())
            throw new QueryException("MAP_NOT_SUPPORTED", "模板包含预期之外的非根闭包成员，拒绝导出。");
        var metadata = original.Data.AllElements.Single(e => e.ID == excluded[0].id);
        foreach (var attr in metadata)
            if (!original.Data.PrefixAttributes.TryGetValue(attr.Key, out var prefixValue) ||
                SemanticSnapshot.CanonicalValue(attr.Value).ToJsonString() != SemanticSnapshot.CanonicalValue(prefixValue).ToJsonString())
                throw new QueryException("MAP_NOT_SUPPORTED", "非闭包预览元数据与实际前缀不同，拒绝导出。");
        MapDocument.ValidateGraphForSave(seed);
        var expected = SemanticSnapshot.Capture(seed);
        var path = Path.Combine(target, "seed.vmap");
        using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None)) seed.Save(output, "binary", 9);
        using var reread = MapDocument.Read(path);
        var difference = SemanticSnapshot.Compare(expected, SemanticSnapshot.Capture(reread.Data));
        if (!difference.Equal) throw new QueryException("UNEXPECTED_DIFF", "新图根闭包往返不一致。");
        var report = new { status = "new_seed_exported", source, sourceSnapshotId = original.FileHash, path,
            snapshotId = reread.FileHash, excluded, semanticEqual = true,
            scope = "新图导出：保留根引用闭包和前缀；明确不导入冗余预览元数据，不属于原图无损往返。" };
        JsonFiles.WriteNew(Path.Combine(target, "seed-export.json"), report);
        return report;
    }
}
