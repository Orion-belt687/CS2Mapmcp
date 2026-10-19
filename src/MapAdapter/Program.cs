using System.Text.Json;
using Cs2MapAdapter;

try
{
    if (args.Length == 1 && args[0] == "--help")
    {
        Console.WriteLine("MapAdapter inspect|roundtrip --config config/p0.local.json\nMapAdapter self-test|capabilities\nMapAdapter summary|find|get --map <absolute.vmap> --query <JSON>");
        return 0;
    }

    object result;
    int exitCode;
    if (args is ["capabilities"])
    {
        result = new { schemaVersion = 1, queries = new[] { "summary", "find", "get" } };
        exitCode = 0;
    }
    else if (args is [var query, "--map", var mapPath, "--query", var queryJson] && query is "summary" or "find" or "get")
    {
        result = MapQueries.Run(query, mapPath, queryJson);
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
    Console.Error.WriteLine(error.ToString());
    Console.WriteLine(JsonSerializer.Serialize(new { status = "error", code = error is QueryException queryError ? queryError.Code : error is ArgumentException or JsonException ? "INVALID_ARGUMENT" : "INTERNAL_ERROR", message = error.Message }, JsonFiles.Options));
    return 1;
}
