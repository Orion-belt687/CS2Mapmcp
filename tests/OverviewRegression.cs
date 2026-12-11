using System.Numerics;
using System.Text.Json;
using Cs2MapAdapter;
using Datamodel;

internal static class OverviewRegression
{
    internal static void Run()
    {
        using var doc = MapDocument.Read(Path.GetFullPath("tests/fixtures/editable.vmap"));
        var children = PointCreation.World(doc).GetArray<Element>("children")!;
        children.Clear();
        var batch = BatchEdits.Build(doc, JsonSerializer.SerializeToElement(new { snapshotId = doc.FileHash,
            operation = new { type = "compose", steps = new object[] {
                new { alias = "floor", operation = new { type = "create_world_box", coordinateSpace = "local", origin = new[] { 0, 0, -16 }, size = new[] { 128, 128, 32 }, material = "materials/dev/reflectivity_30.vmat" } },
                new { alias = "spawn", operation = new { type = "create_entity", className = "info_player_counterterrorist", coordinateSpace = "local", origin = new[] { 24, 36, 8 } } },
                new { alias = "upper", operation = new { type = "create_world_box", coordinateSpace = "local", origin = new[] { 0, 0, 272 }, size = new[] { 128, 128, 32 }, material = "materials/dev/reflectivity_30.vmat" } },
            } } }, JsonFiles.Options), false);
        Element Node(string cls, Vector3 origin, float yaw = 0)
        {
            var e = new Element(doc.Data, cls, Guid.NewGuid(), cls);
            e["origin"] = origin; e["angles"] = new QAngle { Yaw = yaw }; e["scales"] = Vector3.One;
            e["children"] = new ElementArray();
            return e;
        }
        var group = Node("CMapGroup", new(100, 200, 0));
        foreach (var alias in new[] { "floor", "spawn" })
        {
            var member = children.Single(e => e.ID == batch.Aliases[alias]);
            children.Remove(member); group.GetArray<Element>("children")!.Add(member);
        }
        children.Add(group);
        var lower = Node("CMapInstance", new(1000, 2000, 0), 90); lower["target"] = group; children.Add(lower);
        var upper = Node("CMapInstance", new(3000, 2000, 256)); upper["target"] = group;
        upper["scales"] = new Vector3(2, 1, 1); children.Add(upper);
        children.Add(Node("CMapSmartProp", new(0, 0, 8)));
        children.Add(Node("CMapMesh", new(0, 100, 8))); // Missing positions must be explicit, not disappear.
        var root = Path.GetFullPath(Path.Combine(".local", "overview-fixture-" + Guid.NewGuid().ToString("N")));
        Directory.CreateDirectory(root);
        var file = Path.Combine(root, "multi-level.vmap"); doc.SaveCopy(file);
        using var reread = MapDocument.Read(file);
        JsonElement Overview(float min, float max, int limit = 2000) => JsonSerializer.SerializeToElement(MapOverview.Read(reread, file,
            JsonSerializer.SerializeToElement(new { snapshotId = reread.FileHash, zRange = new { min, max }, maxObjects = limit,
                includeSky = false, allEntities = false, spatial = new { } }, JsonFiles.Options)), JsonFiles.Options);
        var low = Overview(-16, 128);
        var high = Overview(240, 384);
        var spawn = low.GetProperty("objects").EnumerateArray().Single(o => o.GetProperty("objectId").GetGuid() == batch.Aliases["spawn"]);
        var p = spawn.GetProperty("worldOrigin").EnumerateArray().Select(v => v.GetSingle()).ToArray();
        if (!p.SequenceEqual(new float[] { 1164, 1924, 8 }) || spawn.GetProperty("instancePath")[0].GetGuid() != lower.ID)
            throw new Exception("Overview instance pivot / world coordinates differ from the analytic placement.");
        var spatial = JsonSerializer.SerializeToElement(SpatialQuery.Run(reread, file, "find",
            JsonSerializer.SerializeToElement(new { spatial = new { }, className = "info_player_counterterrorist", limit = 50 })), JsonFiles.Options);
        var match = spatial.GetProperty("objects").EnumerateArray().Single(o => o.GetProperty("instancePath")[0].GetGuid() == lower.ID);
        if (!match.GetProperty("world").GetProperty("origin").EnumerateArray().Select(v => v.GetSingle()).SequenceEqual(p))
            throw new Exception("Overview does not agree with spatial world.origin.");
        var upperSpawn = high.GetProperty("objects").EnumerateArray().Single(o => o.GetProperty("objectId").GetGuid() == batch.Aliases["spawn"]);
        if (upperSpawn.GetProperty("instancePath")[0].GetGuid() != upper.ID || upperSpawn.GetProperty("worldOrigin")[2].GetSingle() != 264)
            throw new Exception("Height selection failed to separate instance floors.");
        foreach (var item in low.GetProperty("objects").EnumerateArray())
            foreach (var face in item.GetProperty("faces").EnumerateArray())
                foreach (var point in face.GetProperty("points").EnumerateArray())
                    if (point[2].GetSingle() < -16 || point[2].GetSingle() > 128) throw new Exception("Unclipped mesh face.");
        if (!low.GetProperty("issues").TryGetProperty("smartprop_bounds_unavailable", out _) || !Overview(-16, 128, 1).GetProperty("truncated").GetBoolean())
            throw new Exception("Missing geometry / truncation was hidden.");
        var sliced = MapOverview.Clip([new(0, 0, -10), new(10, 0, 10), new(0, 10, 10)], 0, true);
        if (sliced.Length != 4 || sliced.Any(v => v.Z < 0)) throw new Exception("Height plane clipping failed.");
        File.WriteAllText(Path.GetFullPath(".local/overview-regression-latest.json"), JsonSerializer.Serialize(new { root, file, snapshotId = reread.FileHash }, JsonFiles.Options));
        Console.WriteLine("Overview: instance world origins, rotated pivot, scaling, floor separation, face clipping, unknown geometry and truncation passed.");
    }
}
