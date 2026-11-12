using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class MapPatches
{
    private static float[] Components(Vector3 v) => [v.X, v.Y, v.Z];
    private static string Hash(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream));
    }
    private static void Require(bool condition, string code, string message)
    {
        if (!condition) throw new QueryException(code, message);
    }
    private static Vector3 Position(JsonElement input, string key)
    {
        Require(input.TryGetProperty(key, out var values) && values.ValueKind == JsonValueKind.Array && values.GetArrayLength() == 3,
            "INVALID_ARGUMENT", $"{key} 必须为三个有限数字。");
        var parts = values.EnumerateArray().Select(v => v.GetSingle()).ToArray();
        Require(parts.All(float.IsFinite), "INVALID_ARGUMENT", "位置必须能表示为有限 float32。");
        return new(parts[0], parts[1], parts[2]);
    }
    private static Element Validate(MapDocument doc, JsonElement input, out PatchPreview preview)
    {
        Require(input.GetProperty("snapshotId").GetString() == doc.FileHash, "MAP_CHANGED", "地图快照已变化，请重新生成计划。");
        Require(doc.Header.CanWrite, "FORMAT_NOT_WRITABLE", "仅支持 binary 9 / vmap 40。");
        Require(input.GetProperty("coordinateSpace").GetString() == "local", "INVALID_ARGUMENT", "仅支持 local 坐标。");
        Require(Guid.TryParse(input.GetProperty("entityId").GetString(), out var id), "INVALID_ARGUMENT", "实体 ID 无效。");
        var entity = MapQueries.Entities(doc).FirstOrDefault(e => e.ID == id)
            ?? throw new QueryException("ENTITY_NOT_FOUND", "没有找到指定实体。");
        var view = MapQueries.View(doc, entity);
        Require(view.ClassName == "info_player_counterterrorist", "ENTITY_NOT_SUPPORTED", "仅支持 CT 出生点。");
        Require(entity.TryGetValue("origin", out var origin) && origin is Vector3, "ENTITY_NOT_SUPPORTED", "origin 必须为已有 Vector3。");
        // P2-A accepts only a direct child of the actual root.world, never nested groups or prefabs.
        var root = doc.Data.Root;
        var world = root is not null && !root.Stub && root.ClassName == "CMapRootElement" && root.TryGetValue("world", out var w) ? w as Element : null;
        Require(world is not null && !world.Stub && world.ClassName == "CMapWorld"
            && view.ParentIds.Length == 1 && view.ParentIds[0] == world.ID,
            "HIERARCHY_NOT_SUPPORTED", "仅支持 root.world 的直接子实体；嵌套组和 prefab 暂不支持。");
        var old = (Vector3)origin!;
        var next = Position(input, "newOrigin");
        Require(Components(old).All(float.IsFinite), "ENTITY_NOT_SUPPORTED", "原位置包含非有限值。");
        Require(old != next, "NO_CHANGE", "按 float32 精度存储后位置没有变化。");
        try { MapDocument.ValidateGraphForSave(doc.Data); }
        catch (NotSupportedException ex) { throw new QueryException("GRAPH_NOT_WRITABLE", ex.Message); }
        preview = new(1, doc.FileHash, id, view.ClassName!, "local", view.ParentIds, Components(old), Components(next));
        return entity;
    }
    private static void CheckDirectory(string directory)
    {
        var full = Path.GetFullPath(directory);
        var allowed = Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), ".local", "p2")) + Path.DirectorySeparatorChar;
        Require(full.StartsWith(allowed, StringComparison.OrdinalIgnoreCase), "PATH_NOT_ALLOWED", "输出目录必须位于 .local/p2 内。");
        for (var node = new DirectoryInfo(full); node is not null; node = node.Parent)
            Require(!node.Exists || (node.Attributes & FileAttributes.ReparsePoint) == 0, "PATH_NOT_ALLOWED", "输出目录不能包含重定向链接。");
        Require(Directory.Exists(full), "PATH_NOT_ALLOWED", "操作目录不存在。");
        foreach (var file in Directory.EnumerateFileSystemEntries(full))
            Require((File.GetAttributes(file) & FileAttributes.ReparsePoint) == 0, "PATH_NOT_ALLOWED", "操作目录内不能包含链接。");
    }
    internal static object Run(string action, string source, string directory, string json)
    {
        CheckDirectory(directory);
        using var request = JsonDocument.Parse(json);
        var input = request.RootElement;
        var editType = action is "edit-plan" or "edit-apply"
            ? input.GetProperty("operation").GetProperty("type").GetString() : null;
        bool creating = editType is "create_point_entity" or "create_entity";
        var baseline = Path.Combine(directory, "baseline.vmap");
        if (action is "patch-plan" or "edit-plan")
        {
            using var doc = MapDocument.Read(source);
            object preview;
            if (creating)
                preview = PointCreation.Plan(doc, input);
            else if (WiringEdits.Handles(editType))
                preview = new { schemaVersion = 9, snapshotId = doc.FileHash, operation = input.GetProperty("operation").Clone(), details = WiringEdits.Build(doc, input, false).Details };
            else if (WorldGeometry.Handles(editType))
                preview = WorldGeometry.Build(doc, input, Guid.NewGuid()).Plan;
            else if (editType == "update_entity")
            {
                var (_, diff) = PointFields.Update(doc, input);
                preview = new { schemaVersion = 5, snapshotId = doc.FileHash, operation = input.GetProperty("operation").Clone(), diff.Changes };
            }
            else if (action == "edit-plan") preview = ScriptAssetEdits.Requested(input)
                ? ScriptAssetEdits.Resolve(doc, input).Preview : ConnectionEdits.Resolve(doc, input).Preview;
            else { Validate(doc, input, out var patchPreview); preview = patchPreview; }
            using (var output = new FileStream(baseline, FileMode.CreateNew, FileAccess.Write, FileShare.None)) output.Write(doc.Bytes);
            Require(Hash(source) == doc.FileHash, "MAP_CHANGED", "生成计划期间源图已变化。");
            return preview;
        }
        using var original = MapDocument.Read(baseline);
        Require(original.FileHash == input.GetProperty("snapshotId").GetString(), "BASELINE_CHANGED", "基准副本与计划不符。");
        Require(Hash(source) == original.FileHash, "MAP_CHANGED", "源图已变化，请重新生成计划。");
        if (WiringEdits.Handles(editType))
        {
            Require(input.GetProperty("schemaVersion").GetInt32() == 9, "PLAN_INVALID", "连接计划版本不符。");
            var (details, after, diff) = WiringEdits.Build(original, input, true);
            using var verified = SaveVerified(original, after, source, directory, "candidate.pending.vmap");
            JsonFiles.WriteNew(Path.Combine(directory, "semantic-diff.json"), diff);
            File.Move(Path.Combine(directory, "candidate.pending.vmap"), Path.Combine(directory, "candidate.vmap"));
            return new { schemaVersion = 9, operation = input.GetProperty("operation").Clone(), details, changeCount = diff.Changes.Count,
                status = "candidate_ready", sourceSnapshotId = original.FileHash, candidateSnapshotId = verified.FileHash,
                sourceUnchanged = true, hammer = "not_run", compile = "not_run", gameplay = "not_run" };
        }
        if (WorldGeometry.Handles(editType))
        {
            var saved = input.Deserialize<GeometryPlan>(JsonFiles.Options) ?? throw new QueryException("PLAN_INVALID", "缺少几何计划。");
            var initial = SemanticSnapshot.Capture(original.Data);
            var (plan, ids) = WorldGeometry.Build(original, input, saved.Seed);
            Require(plan.SchemaVersion == saved.SchemaVersion && plan.ParentId == saved.ParentId && plan.RootId == saved.RootId
                && plan.OriginalInstanceId == saved.OriginalInstanceId && plan.MemberIds.SequenceEqual(saved.MemberIds) && plan.TargetMemberCount == saved.TargetMemberCount
                && plan.TargetMemberIds.SequenceEqual(saved.TargetMemberIds),
                "PLAN_INVALID", "几何计划与基准图身份不符。");
            var after = SemanticSnapshot.Capture(original.Data);
            var changes = SemanticSnapshot.Compare(initial, after);
            PointCreation.VerifyAppend(plan.ParentId, plan.OriginalInstanceId is Guid originalId ? [originalId, plan.RootId] : [plan.RootId], ids, initial, changes);
            using var verified = SaveVerified(original, after, source, directory);
            JsonFiles.WriteNew(Path.Combine(directory, "semantic-diff.json"), changes);
            return new { plan.SchemaVersion, plan.Operation, plan.ParentId, plan.RootId, plan.MemberIds, plan.TargetMemberCount, plan.TargetMemberIds, plan.OriginalInstanceId, plan.Seed,
                status = "candidate_ready", sourceSnapshotId = original.FileHash, candidateSnapshotId = verified.FileHash,
                changeCount = changes.Changes.Count, sourceUnchanged = true, hammer = "not_run", compile = "not_run", gameplay = "not_run" };
        }
        if (editType == "update_entity")
        {
            var (after, diff) = PointFields.Update(original, input);
            Require(input.GetProperty("schemaVersion").GetInt32() == 5 &&
                diff.Changes.SequenceEqual(input.GetProperty("changes").Deserialize<FieldDifference[]>(JsonFiles.Options) ?? []),
                "PLAN_INVALID", "计划字段差异与基准地图不符。");
            using var verified = SaveVerified(original, after, source, directory);
            JsonFiles.WriteNew(Path.Combine(directory, "semantic-diff.json"), diff);
            return new { schemaVersion = 5, status = "candidate_ready", sourceSnapshotId = original.FileHash,
                candidateSnapshotId = verified.FileHash, operation = input.GetProperty("operation").Clone(), diff.Changes,
                sourceUnchanged = true, hammer = "not_run", compile = "not_run", gameplay = "not_run" };
        }
        if (creating)
        {
            var initial = SemanticSnapshot.Capture(original.Data);
            var plan = PointCreation.Apply(original, input);
            var planned = SemanticSnapshot.Capture(original.Data);
            var changes = SemanticSnapshot.Compare(initial, planned);
            PointCreation.VerifyDifference(plan, initial, changes);
            using var verified = SaveVerified(original, planned, source, directory);
            JsonFiles.WriteNew(Path.Combine(directory, "semantic-diff.json"), changes);
            return new { plan.SchemaVersion, status = "candidate_ready", sourceSnapshotId = original.FileHash,
                candidateSnapshotId = verified.FileHash, plan.Operation, plan.Ids, plan.WorldId, plan.NodeId, plan.ReferenceId, plan.Mesh,
                changeCount = changes.Changes.Count, sourceUnchanged = true, hammer = "not_run", compile = "not_run", gameplay = "not_run" };
        }
        object value;
        object? operation = null;
        int version = 1;
        PatchPreview? patch = null;
        Element target;
        string field;
        if (action == "edit-apply" && ScriptAssetEdits.Requested(input))
        {
            var resolved = ScriptAssetEdits.Resolve(original, input);
            var edit = resolved.Preview;
            Require(edit == input.Deserialize<ScriptAssetPreview>(JsonFiles.Options), "PLAN_INVALID", "脚本挂载与计划不符。");
            target = resolved.Properties;
            field = "cs_script";
            value = edit.Operation.NewAsset;
            operation = edit.Operation;
            version = edit.SchemaVersion;
        }
        else if (action == "edit-apply")
        {
            var resolved = ConnectionEdits.Resolve(original, input);
            target = resolved.Connection;
            var edit = resolved.Preview;
            operation = edit.Operation;
            field = "overrideParam";
            Require(edit == input.Deserialize<ConnectionEditPreview>(JsonFiles.Options), "PLAN_INVALID", "基准连线与计划不符。");
            value = edit.Operation.NewParam;
        }
        else
        {
            target = Validate(original, input, out patch);
            Require(Position(input, "oldOrigin") == new Vector3(patch.OldOrigin[0], patch.OldOrigin[1], patch.OldOrigin[2]), "PLAN_INVALID", "计划原值与基准不符。");
            field = "origin";
            value = new Vector3(patch.NewOrigin[0], patch.NewOrigin[1], patch.NewOrigin[2]);
        }
        var before = SemanticSnapshot.Capture(original.Data);
        target[field] = value;
        var expected = SemanticSnapshot.Capture(original.Data);
        var expectedDiff = SemanticSnapshot.Compare(before, expected);
        var expectedPath = JsonSerializer.Serialize(new[] { "element", target.ID.ToString(), "attribute", field });
        Require(expectedDiff.Changes.Count == 1 && expectedDiff.Changes[0].Path == expectedPath,
            "UNEXPECTED_DIFF", "内存图修改超出计划字段范围。");
        using var reread = SaveVerified(original, expected, source, directory);
        var difference = expectedDiff;
        JsonFiles.WriteNew(Path.Combine(directory, "semantic-diff.json"), difference);
        if (operation is not null) return new { schemaVersion = version, status = "candidate_ready", sourceSnapshotId = original.FileHash,
            candidateSnapshotId = reread.FileHash, operation, sourceUnchanged = true, difference.Changes,
            hammer = "not_run", compile = "not_run", gameplay = "not_run" };
        var actual = MapQueries.Entities(reread).Single(e => e.ID == patch!.EntityId);
        return new PatchCandidate(1, "candidate_ready", original.FileHash, reread.FileHash, patch!.EntityId,
            Components((Vector3)actual["origin"]!), true, difference.Changes, "not_run", "not_run", "not_run");
    }

    private static MapDocument SaveVerified(MapDocument original, SemanticSnapshot expected, string source, string directory, string filename = "candidate.vmap")
    {
        var candidate = Path.Combine(directory, filename);
        original.SaveCopy(candidate);
        var reread = MapDocument.Read(candidate);
        try
        {
            Require(reread.Header == original.Header && SemanticSnapshot.Compare(expected, SemanticSnapshot.Capture(reread.Data)).Equal,
                "UNEXPECTED_DIFF", "候选保存后出现计划外差异。");
            Require(Hash(source) == original.FileHash, "MAP_CHANGED", "生成候选期间源图已变化。");
            return reread;
        }
        catch { reread.Dispose(); throw; }
    }
}
