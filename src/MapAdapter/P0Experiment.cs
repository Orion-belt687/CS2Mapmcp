namespace Cs2MapAdapter;

internal static class P0Experiment
{
    internal static object Inspect(ProjectConfiguration configuration)
    {
        using var document = MapDocument.Read(configuration.MapPath);
        return MapSummary.Create(document, configuration.MapPath);
    }

    internal static (object Result, int ExitCode) Roundtrip(ProjectConfiguration configuration)
    {
        using var original = MapDocument.Read(configuration.MapPath);
        if (!original.Header.CanWrite) throw new NotSupportedException("该格式未进入 P0 写入白名单，未生成任何地图副本。");
        MapDocument.ValidateGraphForSave(original.Data);
        var before = SemanticSnapshot.Capture(original.Data);
        var outputDirectory = JsonFiles.NewRunDirectory(configuration.WorkspaceRoot, "p0");
        var baselinePath = Path.Combine(outputDirectory, "baseline.vmap");
        var candidatePath = Path.Combine(outputDirectory, "mcp_lab_roundtrip.vmap");
        using (var backup = new FileStream(baselinePath, FileMode.CreateNew, FileAccess.Write, FileShare.None)) backup.Write(original.Bytes);
        original.SaveCopy(candidatePath);
        using var candidate = MapDocument.Read(candidatePath);
        var after = SemanticSnapshot.Capture(candidate.Data);
        var difference = SemanticSnapshot.Compare(before, after);
        using var currentSource = MapDocument.Read(configuration.MapPath);
        var sourceUnchanged = original.FileHash == currentSource.FileHash;
        var programmaticPassed = difference.Equal && sourceUnchanged && original.Header == candidate.Header;
        JsonFiles.WriteNew(Path.Combine(outputDirectory, "source.semantic.json"), before);
        JsonFiles.WriteNew(Path.Combine(outputDirectory, "roundtrip.semantic.json"), after);
        JsonFiles.WriteNew(Path.Combine(outputDirectory, "semantic-diff.json"), difference);
        JsonFiles.WriteNew(Path.Combine(outputDirectory, "map-summary.json"), MapSummary.Create(original, configuration.MapPath));
        var report = new
        {
            schemaVersion = 1,
            status = programmaticPassed ? "programmatic_pass_hammer_pending" : "failed",
            createdAtUtc = DateTimeOffset.UtcNow,
            dependency = "KeyValues2 1.0.0",
            source = configuration.MapPath,
            sourceSha256Before = original.FileHash,
            sourceSha256After = currentSource.FileHash,
            candidateSha256 = candidate.FileHash,
            byteIdentical = original.FileHash == candidate.FileHash,
            sourceUnchanged,
            headerPreserved = original.Header == candidate.Header,
            semanticEqual = difference.Equal,
            semanticChanges = difference.Changes.Count,
            comparedFields = before.Fields.Count,
            elementsBefore = original.Data.AllElements.Count,
            elementsAfter = candidate.Data.AllElements.Count,
            prefixAttributesBefore = original.Data.PrefixAttributes.Count,
            prefixAttributesAfter = candidate.Data.PrefixAttributes.Count,
            outputDirectory,
            baselinePath,
            candidatePath,
            hammerOpen = "not_run",
            hammerSave = "not_run",
            candidateCompile = "not_run",
            candidateGameplay = "not_run"
        };
        JsonFiles.WriteNew(Path.Combine(outputDirectory, "report.json"), report);
        Console.Error.WriteLine($"P0 报告：{Path.Combine(outputDirectory, "report.json")}");
        return (report, programmaticPassed ? 0 : 2);
    }
}
