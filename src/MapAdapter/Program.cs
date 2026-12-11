using System.Text.Json;
using Cs2MapAdapter;

// The Node bridge decodes redirected stdout/stderr as UTF-8 on every host.
Console.OutputEncoding = new System.Text.UTF8Encoding(encoderShouldEmitUTF8Identifier: false);

try
{
    if (args.Length == 1 && args[0] == "--help")
    {
        Console.WriteLine("MapAdapter sample-seed --map <native.vmap> --directory <existing .local/p9/subdirectory> (local A0 new-map export)");
        Console.WriteLine("MapAdapter inspect|roundtrip --config config/p0.local.json\nMapAdapter self-test|capabilities\nMapAdapter summary|find|get|connections|geometry|mesh|mesh-contact|smartprop|overview --map <absolute.vmap> --query <JSON>\nMapAdapter patch-plan|patch-apply|edit-plan|edit-apply|source-commit|source-restore --map <absolute.vmap> --directory <.local/p2/operation> --query <JSON>\nMapAdapter text-commit|text-restore --map <absolute.ts/js/cfg/json> --directory <.local/p2/text/operation> --query <JSON>");
        return 0;
    }

    object result;
    int exitCode;
    if (args is ["sample-seed", "--map", var seedSource, "--directory", var seedDirectory])
    {
        result = SampleSeed.Create(seedSource, seedDirectory);
        exitCode = 0;
    }
    else if (args is ["check-editor-closed"])
    {
        SourceTransactions.EditorClosed();
        result = new { editorClosed = true };
        exitCode = 0;
    }
    else if (args is ["capabilities"])
    {
        result = new { schemaVersion = 1, queries = new[] { "summary", "find", "get", "connections", "geometry", "mesh", "mesh-contact", "smartprop", "overview" }, patches = new[] { "patch-plan", "patch-apply" }, edits = new[] { "edit-plan", "edit-apply" }, sourceWrites = new[] { "source-commit", "source-restore" }, textWrites = new[] { "text-commit", "text-restore" }, textBatchWrites = new[] { "text-batch-commit", "text-batch-restore", "text-batch-recover" } };
        exitCode = 0;
    }
    else if (args is [var query, "--map", var mapPath, "--query", var queryJson] && query is "summary" or "find" or "get" or "connections" or "geometry" or "mesh" or "mesh-contact" or "smartprop" or "overview")
    {
        result = query == "connections" ? MapConnections.Run(mapPath, queryJson) : MapQueries.Run(query, mapPath, queryJson);
        exitCode = 0;
    }
    else if (args is [var patchAction, "--map", var patchMap, "--directory", var directory, "--query", var patchJson] && patchAction is "patch-plan" or "patch-apply" or "edit-plan" or "edit-apply")
    {
        if (patchJson == "-" && patchAction is "edit-plan" or "edit-apply")
        {
            Console.InputEncoding = System.Text.Encoding.UTF8;
            patchJson = Console.In.ReadToEnd();
        }
        result = MapPatches.Run(patchAction, patchMap, directory, patchJson);
        exitCode = 0;
    }
    else if (args is ["starter-create", "--map", var starterMap, "--directory", var starterDirectory, "--query", var starterJson])
    {
        if (starterJson == "-") { Console.InputEncoding = System.Text.Encoding.UTF8; starterJson = Console.In.ReadToEnd(); }
        result = StarterMap.Create(starterMap, starterDirectory, starterJson);
        exitCode = 0;
    }
    else if (args is ["commit-preview", "--map", var previewMap, "--directory", var previewDirectory, "--query", var previewJson])
    {
        result = CandidatePromotion.Preview(previewMap, previewDirectory, previewJson);
        exitCode = 0;
    }
    else if (args is [var writeAction, "--map", var writeMap, "--directory", var writeDirectory, "--query", var writeJson] && writeAction is "source-commit" or "source-restore" or "text-commit" or "text-restore")
    {
        result = SourceTransactions.Run(writeAction, writeMap, writeDirectory, writeJson);
        exitCode = 0;
    }
    else if (args is [var batchAction, "--directory", var batchDirectory, "--query", var batchJson] && batchAction is "text-batch-commit" or "text-batch-restore" or "text-batch-recover")
    {
        result = TextBatchTransactions.Run(batchAction[11..], batchDirectory, batchJson);
        exitCode = 0;
    }
    else if (args is ["self-test"])
        (result, exitCode) = FixtureCheck.Run();
    else if (args is [var action, "--config", var configPath] && action is "inspect" or "roundtrip")
    {
        var configuration = ProjectConfiguration.Load(configPath);
        if (action == "inspect")
        {
            result = P0Experiment.Inspect(configuration);
            exitCode = 0;
        }
        else (result, exitCode) = P0Experiment.Roundtrip(configuration);
    }
    else throw new ArgumentException("用法：inspect|roundtrip --config config/p0.local.json，或 self-test。使用 --help 查看说明。");

    Console.WriteLine(JsonSerializer.Serialize(result, JsonFiles.Options));
    return exitCode;
}
catch (Exception error)
{
    var code = error is QueryException queryError ? queryError.Code
        : error is ArgumentException or JsonException ? "INVALID_ARGUMENT" : "INTERNAL_ERROR";
    // Handled validation failures retain their code/message without a stack.
    // Unexpected failures still include the full diagnostic on stderr.
    if (error is QueryException or ArgumentException or JsonException)
        Console.Error.WriteLine($"[validation] {code}: {error.Message.ReplaceLineEndings(" ")}");
    else Console.Error.WriteLine(error.ToString());
    Console.WriteLine(JsonSerializer.Serialize(new { status = "error", code, message = error.Message }, JsonFiles.Options));
    return 1;
}
