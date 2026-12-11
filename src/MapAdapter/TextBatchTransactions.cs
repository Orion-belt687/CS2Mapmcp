using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;

namespace Cs2MapAdapter;

internal static class TextBatchTransactions
{
    private sealed record Member(string FileId, string PlanId, string SourcePath, string SourceSnapshotId, string CandidateSnapshotId);
    private sealed record Manifest(int SchemaVersion, string ProjectId, string BatchId, string CreatedAtUtc, Member[] Members);
    private sealed record Journal(int SchemaVersion, string BatchId, string ManifestHash, string Status, string Action, int Completed, string UpdatedAtUtc);
    private static void Need(bool condition, string code, string message) { if (!condition) throw new QueryException(code, message); }
    private static string Hash(byte[]? bytes) => bytes is null ? "absent" : Convert.ToHexString(SHA256.HashData(bytes));
    private static string State(string file) => File.Exists(file) ? Hash(Read(file)) : "absent";
    private static byte[] Read(string file)
    {
        Links(file); using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        Need(stream.Length <= 256 * 1024, "TEXT_INPUT_LIMIT", "批次单文件超过限制。");
        using var buffer = new MemoryStream(); stream.CopyTo(buffer);
        Need(buffer.Length <= 256 * 1024, "TEXT_INPUT_LIMIT", "批次单文件超过限制。"); return buffer.ToArray();
    }
    private static void Links(string file)
    {
        for (string? current = Path.GetFullPath(file); current is not null; current = Path.GetDirectoryName(current))
            if (File.Exists(current) || Directory.Exists(current)) Need((File.GetAttributes(current) & FileAttributes.ReparsePoint) == 0, "PATH_NOT_ALLOWED", "批次路径不允许链接。");
    }
    private static void Stopped()
    {
        foreach (var name in new[] { "cs2", "hammer", "csgocfg" }) foreach (var process in Process.GetProcessesByName(name))
            using (process) throw new QueryException("EDITOR_RUNNING", "CS2/Workshop 仍在运行，拒绝批次写入。");
    }
    private static void NewFile(string file, byte[] bytes)
    {
        Links(file); using var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        stream.Write(bytes); stream.Flush(true);
    }
    internal static object Run(string action, string directory, string query)
    {
        Need(OperatingSystem.IsWindows(), "PLATFORM_NOT_SUPPORTED", "批次写入当前仅验证 Windows。");
        using var request = JsonDocument.Parse(query); var input = request.RootElement;
        var batchId = input.GetProperty("batchId").GetString()!;
        Need(Guid.TryParse(batchId, out _), "INVALID_ARGUMENT", "batchId 无效。");
        directory = Path.GetFullPath(directory);
        Need(directory.Equals(Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), ".local/p2/text-batches", batchId)), StringComparison.OrdinalIgnoreCase), "PATH_NOT_ALLOWED", "批次目录无效。");
        Links(directory); Need(input.GetProperty("editorClosed").GetBoolean(), "EDITOR_CONFIRMATION_REQUIRED", "需确认编辑器已关闭。"); Stopped();
        var manifestBytes = Read(Path.Combine(directory, "manifest.json")); var manifestHash = Hash(manifestBytes);
        Need(manifestHash == input.GetProperty("batchSnapshotId").GetString(), "BATCH_CHANGED", "批次清单哈希变化。");
        var manifest = JsonSerializer.Deserialize<Manifest>(manifestBytes, JsonFiles.Options)!;
        Need(manifest.BatchId == batchId && manifest.ProjectId == input.GetProperty("projectId").GetString() && manifest.Members.Length is >= 2 and <= 16, "BATCH_INVALID", "批次身份或成员数无效。");
        Need(manifest.Members.Select(m => Path.GetFullPath(m.SourcePath)).Distinct(StringComparer.OrdinalIgnoreCase).Count() == manifest.Members.Length, "BATCH_INVALID", "批次源路径重复。");
        var journalPath = Path.Combine(directory, "journal.json"); Links(journalPath);
        var journal = File.Exists(journalPath) ? JsonSerializer.Deserialize<Journal>(Read(journalPath), JsonFiles.Options)! : null;
        if (journal is not null) Need(journal.BatchId == batchId && journal.ManifestHash == manifestHash, "BATCH_CHANGED", "清单与日志不符。");
        var restoring = action != "commit"; var recovery = action == "recover";
        var terminal = action == "commit" ? "committed" : recovery ? "recovered" : "restored";
        if (action == "commit") Need(journal is null || journal.Status == "committed", "RECOVERY_REQUIRED", "该批次已执行或中断，不可重新提交。");
        else if (!recovery) Need(journal?.Status is "committed" or "restored", "RECOVERY_REQUIRED", "仅可整批恢复完整提交；中断请显式 recover。");
        else Need(journal is not null, "NOT_COMMITTED", "没有可核对的批次写入日志。");
        var held = new List<FileStream>(); var replacements = new List<byte[]?>(); var current = new List<byte[]?>();
        var stages = new List<string>(); var completed = 0; var started = false;
        void Save(string state)
        {
            var value = new Journal(1, batchId, manifestHash, state, action, completed, DateTimeOffset.UtcNow.ToString("O"));
            var temp = journalPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
            NewFile(temp, JsonSerializer.SerializeToUtf8Bytes(value, JsonFiles.Options)); File.Move(temp, journalPath, true);
        }
        try
        {
            for (var i = 0; i < manifest.Members.Length; i++)
            {
                var m = manifest.Members[i]; var source = Path.GetFullPath(m.SourcePath); Links(source);
                Need(new[] { ".ts", ".js", ".cfg", ".json", ".vsndevts" }.Contains(Path.GetExtension(source), StringComparer.OrdinalIgnoreCase), "PATH_NOT_ALLOWED", "批次扩展名不支持。");
                var planDirectory = Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), ".local/p2/text", m.PlanId));
                Need(Guid.TryParse(m.PlanId, out _) && !source.StartsWith(directory + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase), "BATCH_INVALID", "批次成员身份无效。");
                Links(planDirectory);
                byte[]? bytes = null;
                if (File.Exists(source))
                {
                    var stream = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
                    held.Add(stream);
                    Need(stream.Length <= 256 * 1024, "TEXT_INPUT_LIMIT", "源文件过大。");
                    using var buffer = new MemoryStream(); stream.CopyTo(buffer); bytes = buffer.ToArray();
                }
                Need(!Directory.Exists(source), "TEXT_CHANGED", "目标被目录占用。");
                current.Add(bytes);
                var now = Hash(bytes); var expected = restoring ? m.CandidateSnapshotId : m.SourceSnapshotId;
                var already = journal?.Status == terminal;
                if (already) expected = restoring ? m.SourceSnapshotId : m.CandidateSnapshotId;
                Need(recovery && !already ? now == m.SourceSnapshotId || now == m.CandidateSnapshotId : now == expected, "TEXT_CHANGED", "批次至少一个源文件有后续修改；没有替换任何文件。");
                var backup = Path.Combine(directory, $"backup-{i}{Path.GetExtension(source)}");
                byte[]? next;
                if (restoring || already)
                {
                    var saved = m.SourceSnapshotId == "absent" ? null : recovery && !File.Exists(backup) && now == m.SourceSnapshotId ? bytes : Read(backup);
                    Need(Hash(saved) == m.SourceSnapshotId, "BACKUP_CHANGED", "批次原始备份变化。");
                    next = restoring ? saved : bytes;
                }
                else
                {
                    Need(!File.Exists(backup), "RECOVERY_REQUIRED", "发现未完成的批次备份，请人工核对。");
                    next = Read(Path.Combine(planDirectory, "candidate" + Path.GetExtension(source)));
                    Need(Hash(next) == m.CandidateSnapshotId, "CANDIDATE_CHANGED", "批次候选变化。");
                }
                replacements.Add(next);
                var stage = Path.Combine(Path.GetDirectoryName(source)!, $".mcp-batch-{batchId}-{i}.tmp"); Links(stage);
                if (File.Exists(stage))
                {
                    Need(recovery && new[] { m.SourceSnapshotId, m.CandidateSnapshotId }.Contains(Hash(Read(stage))), "RECOVERY_REQUIRED", "存在未经核对的批次临时文件。");
                }
                stages.Add(stage);
            }
            if (journal?.Status == terminal) return new { schemaVersion = 1, status = terminal, batchId, reused = true, files = manifest.Members.Length };
            // Save all original backups before publishing intent or replacing the first member.
            Save("preparing"); started = true;
            if (!restoring)
            {
                for (var i = 0; i < current.Count; i++)
                    if (current[i] is byte[] originalBytes)
                        NewFile(Path.Combine(directory, $"backup-{i}{Path.GetExtension(manifest.Members[i].SourcePath)}"), originalBytes);
            }
            else for (var i = 0; i < current.Count; i++)
            {
                var before = Path.Combine(directory, $"{action}-backup-{i}{Path.GetExtension(manifest.Members[i].SourcePath)}");
                if (current[i] is byte[] beforeBytes && !File.Exists(before)) NewFile(before, beforeBytes);
                var original = Path.Combine(directory, $"backup-{i}{Path.GetExtension(manifest.Members[i].SourcePath)}");
                if (recovery && replacements[i] is byte[] savedBytes && !File.Exists(original)) NewFile(original, savedBytes);
            }
            Save(restoring ? "restoring" : "committing"); started = true;
            for (var i = 0; i < current.Count; i++)
            {
                var m = manifest.Members[i]; Stopped(); Need(State(m.SourcePath) == Hash(current[i]), "TEXT_CHANGED", "替换前源文件变化。");
                if (Hash(current[i]) == Hash(replacements[i])) { completed++; Save(restoring ? "restoring" : "committing"); continue; }
                if (File.Exists(stages[i])) File.Delete(stages[i]);
                if (replacements[i] is byte[] replacement)
                {
                    NewFile(stages[i], replacement);
                    if (current[i] is null) File.Move(stages[i], m.SourcePath);
                    else File.Replace(stages[i], m.SourcePath, null);
                }
                else File.Delete(m.SourcePath);
                Need(State(m.SourcePath) == Hash(replacements[i]), "RECOVERY_REQUIRED", "替换后哈希不符。");
                completed++; Save(restoring ? "restoring" : "committing");
            }
            for (var i = 0; i < current.Count; i++) Need(State(manifest.Members[i].SourcePath) == Hash(replacements[i]), "RECOVERY_REQUIRED", "批次结束时有成员发生变化。");
            Save(terminal);
            return new { schemaVersion = 1, status = terminal, batchId, reused = false, files = completed, editorCheck = "no_cs2_hammer_csgocfg", completedAtUtc = DateTimeOffset.UtcNow.ToString("O") };
        }
        catch (Exception error)
        {
            if (started) { Save("recovery_required"); throw new QueryException("RECOVERY_REQUIRED", $"批次未完成；请核对 {journalPath} 后显式 recover。{error.Message}"); }
            if (error is IOException or UnauthorizedAccessException) throw new QueryException("SOURCE_WRITE_FAILED", error.Message);
            throw;
        }
        finally { foreach (var handle in held) handle.Dispose(); }
    }
}
