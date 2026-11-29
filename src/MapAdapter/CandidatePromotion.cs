using System.Text.Json;

namespace Cs2MapAdapter;

internal static class CandidatePromotion
{
    private static void Need(bool condition, string code, string message)
    {
        if (!condition) throw new QueryException(code, message);
    }

    internal static object Preview(string source, string directory, string json)
    {
        using var request = JsonDocument.Parse(json);
        var input = request.RootElement;
        var planId = input.GetProperty("planId").GetString()!;
        Need(Guid.TryParse(planId, out _), "INVALID_ARGUMENT", "planId 无效。");
        directory = Path.GetFullPath(directory);
        var expected = Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), ".local", "p2", "promotions", planId));
        Need(string.Equals(directory, expected, StringComparison.OrdinalIgnoreCase), "PATH_NOT_ALLOWED", "提升目录与计划编号不符。");
        source = Path.GetFullPath(source);
        foreach (var file in new[] { source, directory, Path.Combine(directory, "baseline.vmap"), Path.Combine(directory, "candidate.vmap") })
            SourceTransactions.NoLinks(file);
        using var baseline = MapDocument.Read(Path.Combine(directory, "baseline.vmap"));
        using var candidate = MapDocument.Read(Path.Combine(directory, "candidate.vmap"));
        Need(baseline.Header.CanWrite && candidate.Header == baseline.Header, "FORMAT_NOT_WRITABLE", "提升仅支持 binary 9 / vmap 40。");
        Need(baseline.FileHash == input.GetProperty("sourceSnapshotId").GetString(), "BASELINE_CHANGED", "提升基准快照不符。");
        Need(candidate.FileHash == input.GetProperty("candidateSnapshotId").GetString(), "CANDIDATE_CHANGED", "提升候选快照不符。");
        SemanticDifference difference;
        try
        {
            MapDocument.ValidateGraphForSave(baseline.Data);
            MapDocument.ValidateGraphForSave(candidate.Data);
            difference = SemanticSnapshot.Compare(SemanticSnapshot.Capture(baseline.Data), SemanticSnapshot.Capture(candidate.Data));
        }
        catch (NotSupportedException error) { throw new QueryException("GRAPH_NOT_WRITABLE", error.Message); }
        Need(!difference.Equal, "NO_CHANGE", "最终候选与链根源图没有语义差异。");
        var artifact = Path.Combine(directory, "semantic-diff.json");
        SourceTransactions.NoLinks(artifact);
        using (var output = new FileStream(artifact, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            JsonSerializer.Serialize(output, difference, JsonFiles.Options);
            output.Flush(flushToDisk: true);
        }
        Need(SourceTransactions.HashFile(source) == baseline.FileHash, "MAP_CHANGED", "生成提升预览期间源图已变化。");
        var beforeIds = baseline.Data.AllElements.Select(element => element.ID).ToHashSet();
        var afterIds = candidate.Data.AllElements.Select(element => element.ID).ToHashSet();
        return new
        {
            schemaVersion = 1, sourceSnapshotId = baseline.FileHash, candidateSnapshotId = candidate.FileHash,
            changeCount = difference.Changes.Count, difference.BeforeSha256, difference.AfterSha256,
            addedElements = afterIds.Except(beforeIds).Count(), removedElements = beforeIds.Except(afterIds).Count(),
            sample = difference.Changes.Take(20).Select(change => new
            {
                change.Path, before = change.Before?[..Math.Min(change.Before.Length, 512)],
                after = change.After?[..Math.Min(change.After.Length, 512)],
                valueTruncated = change.Before?.Length > 512 || change.After?.Length > 512
            }).ToArray(),
            truncated = difference.Changes.Count > 20, artifactPath = artifact, artifactSha256 = SourceTransactions.HashFile(artifact)
        };
    }
}
