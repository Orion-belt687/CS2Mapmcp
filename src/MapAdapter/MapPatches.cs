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
        void IncludeSelectedMaterials(MapDocument map)
        {
            if (input.TryGetProperty("materialHashes", out var hashes))
                foreach (var entry in hashes.EnumerateObject()) map.SelectedMaterialHashes.Add(entry.Name, entry.Value.GetString()!);
        }
        var editType = action is "edit-plan" or "edit-apply"
            ? input.GetProperty("operation").GetProperty("type").GetString() : null;
        bool creating = editType is "create_point_entity" or "create_entity";
        var baseline = Path.Combine(directory, "baseline.vmap");
        if (action is "patch-plan" or "edit-plan")
        {
            using var doc = MapDocument.Read(source);
            IncludeSelectedMaterials(doc);
            object preview;
            if (creating)
                preview = PointCreation.Plan(doc, input);
            else if (editType == "compose" && BatchEdits.Requested(input.GetProperty("operation")))
                preview = BatchEdits.Build(doc, input, false);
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
            else { PointFields.LegacyCtPreview(doc, input, out var patchPreview); preview = patchPreview; }
            using (var output = new FileStream(baseline, FileMode.CreateNew, FileAccess.Write, FileShare.None)) output.Write(doc.Bytes);
            Require(Hash(source) == doc.FileHash, "MAP_CHANGED", "生成计划期间源图已变化。");
            return preview;
        }
        using var original = MapDocument.Read(baseline);
        IncludeSelectedMaterials(original);
        Require(original.FileHash == input.GetProperty("snapshotId").GetString(), "BASELINE_CHANGED", "基准副本与计划不符。");
        Require(Hash(source) == original.FileHash, "MAP_CHANGED", "源图已变化，请重新生成计划。");
        if (editType == "compose" && BatchEdits.Requested(input.GetProperty("operation")))
        {
            var batchBaseline = SemanticSnapshot.Capture(original.Data);
            var batch = BatchEdits.Build(original, input, true);
            var after = SemanticSnapshot.Capture(original.Data);
            var diff = SemanticSnapshot.Compare(batchBaseline, after);
            Require(!diff.Equal, "NO_CHANGE", "批量计划没有产生地图差异。");
            using var verified = SaveVerified(original, after, source, directory, "candidate.pending.vmap");
            JsonFiles.WriteNew(Path.Combine(directory, "semantic-diff.json"), diff);
            File.Move(Path.Combine(directory, "candidate.pending.vmap"), Path.Combine(directory, "candidate.vmap"));
            return new { batch.SchemaVersion, batch.Operation, batch.Steps, batch.Aliases, changeCount = diff.Changes.Count,
                status = "candidate_ready", sourceSnapshotId = original.FileHash, candidateSnapshotId = verified.FileHash,
                sourceUnchanged = true, hammer = "not_run", compile = "not_run", gameplay = "not_run" };
        }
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
                && plan.TargetMemberIds.SequenceEqual(saved.TargetMemberIds)
                && JsonElement.DeepEquals(JsonSerializer.SerializeToElement(plan.Wedges), JsonSerializer.SerializeToElement(saved.Wedges))
                && JsonElement.DeepEquals(JsonSerializer.SerializeToElement(plan.Stairs), JsonSerializer.SerializeToElement(saved.Stairs))
                && JsonElement.DeepEquals(JsonSerializer.SerializeToElement(plan.Face), JsonSerializer.SerializeToElement(saved.Face)),
                "PLAN_INVALID", "几何计划与基准图身份不符。");
            var after = SemanticSnapshot.Capture(original.Data);
            var changes = SemanticSnapshot.Compare(initial, after);
            PointCreation.VerifyAppend(plan.ParentId, plan.OriginalInstanceId is Guid originalId ? [originalId, plan.RootId] : [plan.RootId], ids, initial, changes);
            using var verified = SaveVerified(original, after, source, directory);
            JsonFiles.WriteNew(Path.Combine(directory, "semantic-diff.json"), changes);
            return new { plan.SchemaVersion, plan.Operation, plan.ParentId, plan.RootId, plan.MemberIds, plan.TargetMemberCount, plan.TargetMemberIds, plan.OriginalInstanceId, plan.Seed, plan.Wedges, plan.Stairs, plan.Face,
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
            target = PointFields.LegacyCtPreview(original, input, out patch);
            Require(PointFields.Vector(input.GetProperty("oldOrigin")) == new Vector3(patch.OldOrigin[0], patch.OldOrigin[1], patch.OldOrigin[2]), "PLAN_INVALID", "计划原值与基准不符。");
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
