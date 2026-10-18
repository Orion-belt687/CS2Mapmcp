namespace Cs2MapAdapter;

internal static class FixtureCheck
{
    internal static (object Result, int ExitCode) Run()
    {
        var workspace = Directory.GetCurrentDirectory();
        if (!File.Exists(Path.Combine(workspace, "tests", "fixtures", "graph.vmap")))
            throw new InvalidOperationException("请在项目根目录运行 self-test。");
        // One fixture covers cycles, shared references, unknown fields, prefix, arrays and float bits.
        using var fixture = MapDocument.Read(Path.Combine(workspace, "tests", "fixtures", "graph.vmap"));
        var before = SemanticSnapshot.Capture(fixture.Data);
        var directory = JsonFiles.NewRunDirectory(workspace, "checks");
        var binaryPath = Path.Combine(directory, "graph.vmap");
        using (var output = new FileStream(binaryPath, FileMode.CreateNew)) fixture.Data.Save(output, "binary", 9);
        using var restored = MapDocument.Read(binaryPath);
        var difference = SemanticSnapshot.Compare(before, SemanticSnapshot.Capture(restored.Data));
        var equal = difference.Equal;
        JsonFiles.WriteNew(Path.Combine(directory, "semantic-diff.json"), difference);
        var restoredRoot = restored.Data.Root ?? throw new InvalidDataException("样例缺少根元素。");
        restoredRoot["unknown_tag"] = "deliberately-changed";
        var changed = !SemanticSnapshot.Compare(before, SemanticSnapshot.Capture(restored.Data)).Equal;
        var childArray = restoredRoot.GetArray<Datamodel.Element>("children") ?? throw new InvalidDataException("样例缺少 children 数组。");
        childArray.Add(null!);
        var rejectsNullElementArray = false;
        try { MapDocument.ValidateGraphForSave(restored.Data); }
        catch (NotSupportedException) { rejectsNullElementArray = true; }
        var passed = equal && changed && rejectsNullElementArray;
        var result = new { status = passed ? "passed" : "failed", graphRoundtrip = equal, detectsAttributeChange = changed, rejectsNullElementArray, outputDirectory = directory };
        JsonFiles.WriteNew(Path.Combine(directory, "check.json"), result);
        return (result, passed ? 0 : 2);
    }
}
