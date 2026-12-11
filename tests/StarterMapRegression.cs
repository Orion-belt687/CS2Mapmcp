using System.Text.Json;
using Cs2MapAdapter;
using Datamodel;

internal static class StarterMapRegression
{
    internal static void Run()
    {
        var workspace = Directory.GetCurrentDirectory();
        var run = Path.Combine(workspace, ".local", "starter-reference-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(run);
        using var template = MapDocument.Read(Path.Combine(workspace, "tests", "fixtures", "editable.vmap"));
        var old = MapQueries.Entities(template)[0];
        var visibility = new Element(template.Data, "editor links", Guid.NewGuid(), "CVisibilityMgr");
        visibility["nodes"] = new ElementArray { old };
        template.Data.Root!["visibility"] = visibility;
        template.Data.Root["selected_node"] = old;
        template.Data.Root["unknown_root_metadata"] = "must survive new-map export";
        var source = Path.Combine(run, "template.vmap");
        template.SaveCopy(source);
        var snapshot = SourceTransactions.HashFile(source);
        var planId = Guid.NewGuid();
        var directory = Path.Combine(workspace, ".local", "p7", "creation", planId.ToString());
        Directory.CreateDirectory(directory);
        StarterMap.Create(source, directory, JsonSerializer.Serialize(new
        {
            planId, snapshotId = snapshot, materialHashes = new Dictionary<string, string>(),
            operation = new { type = "compose", steps = new[] { new { alias = "spawn", operation = new
                { type = "create_entity", className = "info_player_counterterrorist", coordinateSpace = "local", origin = new[] { 0, 0, 8 } } } } }
        }, JsonFiles.Options));
        using var created = MapDocument.Read(Path.Combine(directory, "candidate.vmap"));
        if (MapQueries.Entities(created).Length != 1 || created.Data.AllElements.Any(element => element.ID == old.ID) ||
            !Equals(created.Data.Root!["unknown_root_metadata"], "must survive new-map export") || SourceTransactions.HashFile(source) != snapshot)
            throw new Exception("New-map export retained an old visibility/selection scene reference or changed template metadata/source.");
        Console.WriteLine("Starter new-scene export clears visibility/selection references and preserves unrelated root metadata.");
    }
}
