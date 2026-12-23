using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;

namespace Cs2MapAdapter;

internal sealed record SourceWriteResult(int SchemaVersion, string Status, string PlanId, string SourcePath,
    string BeforeSnapshotId, string AfterSnapshotId, string BackupPath, string BackupSnapshotId,
    string EditorCheck, string CompletedAtUtc);

internal static class SourceTransactions
{
    private static void Require(bool condition, string code, string message)
    {
        if (!condition) throw new QueryException(code, message);
    }
    private static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));
    internal static string HashFile(string file)
    {
        using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        return Convert.ToHexString(SHA256.HashData(stream));
    }
    internal static void NoLinks(string file)
    {
        for (string? current = Path.GetFullPath(file); current is not null; current = Path.GetDirectoryName(current))
            if (File.Exists(current) || Directory.Exists(current))
                Require((File.GetAttributes(current) & FileAttributes.ReparsePoint) == 0, "PATH_NOT_ALLOWED", "写入路径不允许重定向链接。");
    }
    internal static void EditorClosed()
    {
        foreach (var name in new[] { "cs2", "hammer" })
        {
            var processes = Process.GetProcessesByName(name);
            try { Require(processes.Length == 0, "EDITOR_RUNNING", "检测到 CS2/Hammer 进程，请保存编辑并关闭后再操作。"); }
            finally { foreach (var process in processes) process.Dispose(); }
        }
    }
    private static void WriteNew(string file, byte[] bytes)
    {
        using var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        stream.Write(bytes);
        stream.Flush(flushToDisk: true);
    }
    private static T ReadJson<T>(string file) => JsonSerializer.Deserialize<T>(File.ReadAllText(file), JsonFiles.Options)
        ?? throw new QueryException("TRANSACTION_INVALID", "操作记录无效。");

    internal static SourceWriteResult Run(string action, string source, string directory, string json)
    {
        try { return RunCore(action, source, directory, json); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            throw WriteFailure(error, false);
        }
    }

    private static QueryException WriteFailure(Exception error, bool recoveryRequired, string? backup = null)
    {
        var editorRunning = false;
        try { EditorClosed(); }
        catch (QueryException check) when (check.Code == "EDITOR_RUNNING") { editorRunning = true; }
        var sharingViolation = (error.HResult & 0xffff) is 32 or 33;
        var hint = editorRunning ? "检测到 CS2/Hammer 正在运行，文件可能被占用，请关闭后核对源文件。"
            : sharingViolation ? "文件正被其他进程占用，请关闭 CS2/Hammer 或其他占用程序后核对源文件。"
            : "请检查目录写入权限和文件占用情况。";
        var code = recoveryRequired ? "RECOVERY_REQUIRED" : editorRunning ? "EDITOR_RUNNING"
            : sharingViolation ? "SOURCE_FILE_IN_USE" : "SOURCE_WRITE_FAILED";
        return new QueryException(code, $"{error.Message}；{hint}" +
            (backup is null ? "" : $"备份位置：{backup}。") +
            (recoveryRequired ? "请先核对事务记录和备份再处理。" : ""));
    }

    private static SourceWriteResult RunCore(string action, string source, string directory, string json)
    {
        Require(OperatingSystem.IsWindows(), "PLATFORM_NOT_SUPPORTED", "P2-B 当前仅验证 Windows。");
        source = Path.GetFullPath(source);
        directory = Path.GetFullPath(directory);
        using var request = JsonDocument.Parse(json);
        var input = request.RootElement;
        var text = action is "text-commit" or "text-restore";
        var changedCode = text ? "TEXT_CHANGED" : "MAP_CHANGED";
        var planId = input.GetProperty("planId").GetString()!;
        Require(Guid.TryParse(planId, out _), "INVALID_ARGUMENT", "planId 无效。");
        var wiring = !text && input.TryGetProperty("editSchemaVersion", out var editVersion) && editVersion.GetInt32() is >= 1 and <= 10;
        var promotion = !text && input.TryGetProperty("promotion", out var promoted) && promoted.ValueKind == JsonValueKind.True;
        var expectedDirectory = Path.GetFullPath(text
            ? Path.Combine(Directory.GetCurrentDirectory(), ".local", "p2", "text", planId)
            : promotion ? Path.Combine(Directory.GetCurrentDirectory(), ".local", "p2", "promotions", planId)
            : wiring ? Path.Combine(Directory.GetCurrentDirectory(), ".local", "p2", "edits", planId)
            : Path.Combine(Directory.GetCurrentDirectory(), ".local", "p2", planId));
        Require(string.Equals(directory, expectedDirectory, StringComparison.OrdinalIgnoreCase), "PATH_NOT_ALLOWED", "操作目录与计划编号不一致。");
        var extension = Path.GetExtension(source);
        Require(!text || !File.Exists(Path.Combine(directory, "batch-membership.json")), "TEXT_BATCH_MEMBER", "批次成员不能使用单文件写入接口。");
        Require(text ? new[] { ".ts", ".js", ".cfg", ".json", ".vsndevts" }.Contains(extension, StringComparer.OrdinalIgnoreCase)
            : extension.Equals(".vmap", StringComparison.OrdinalIgnoreCase), "PATH_NOT_ALLOWED", "文件扩展名不受当前操作支持。");
        Require(!source.StartsWith(directory + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase), "PATH_NOT_ALLOWED", "源图不能是该操作目录内的产物。");
        NoLinks(source);
        NoLinks(directory);
        foreach (var file in Directory.EnumerateFileSystemEntries(directory)) NoLinks(file);
        Require(input.GetProperty("editorClosed").GetBoolean(), "EDITOR_CONFIRMATION_REQUIRED", "需要确认编辑器已关闭。");
        EditorClosed();
        var originalHash = input.GetProperty("sourceSnapshotId").GetString()!;
        var candidateHash = input.GetProperty("candidateSnapshotId").GetString()!;
        var suppliedHash = input.GetProperty("expectedSourceSnapshotId").GetString()!;
        var restoring = action is "source-restore" or "text-restore";
        var stem = restoring ? "restore" : "commit";
        var recordPath = Path.Combine(directory, stem + ".json");
        var suffix = text ? extension : ".vmap";
        var commitPath = Path.Combine(directory, "commit.json");
        var regularCommitBackup = Path.Combine(directory, "commit-backup" + suffix);
        var baseline = Path.Combine(directory, "baseline.vmap");
        // Only a registered, untouched addon starter can request reuse. Completed
        // transactions retain their actual backup path across config changes.
        var reuseBaseline = !text && input.TryGetProperty("reuseBaseline", out var reuse) && reuse.ValueKind == JsonValueKind.True;
        if (!text && File.Exists(commitPath))
            reuseBaseline = ReadJson<SourceWriteResult>(commitPath).BackupPath == baseline;
        var reuseExistingBackup = reuseBaseline && !restoring;
        var backup = Path.Combine(directory, stem + "-backup" + suffix);
        if (reuseExistingBackup) backup = baseline;
        var intent = Path.Combine(directory, stem + "-intent.json");
        var creating = text && originalHash == "absent";
        if (creating && !restoring) backup += ".absent";
        string Current() => creating && !File.Exists(source) ? "absent" : HashFile(source);
        var beforeHash = restoring ? candidateHash : originalHash;
        var afterHash = restoring ? originalHash : candidateHash;
        if (File.Exists(recordPath))
        {
            var previous = ReadJson<SourceWriteResult>(recordPath);
            Require(previous.PlanId == planId && previous.SourcePath == source && previous.BeforeSnapshotId == beforeHash
                && previous.AfterSnapshotId == afterHash && previous.BackupPath == backup && previous.BackupSnapshotId == beforeHash
                && previous.Status == (restoring ? "restored" : "committed"), "TRANSACTION_INVALID", "已有记录与当前操作不匹配。");
            Require(File.Exists(backup) && (creating && !restoring ? new FileInfo(backup).Length == 0 : HashFile(backup) == beforeHash), "BACKUP_CHANGED", "操作备份丢失或变化。");
            Require(Current() == afterHash, changedCode, "操作完成后源文件已变化，不能重复应用历史记录。");
            Require(suppliedHash == beforeHash || suppliedHash == afterHash, changedCode, "重试快照与本次操作不符。");
            return previous;
        }
        Require(!File.Exists(intent) && !(reuseExistingBackup ? File.Exists(regularCommitBackup) : File.Exists(backup)),
            "RECOVERY_REQUIRED", "发现未完成的写入记录，请检查源图和备份；不会自动重试覆盖。");
        if (reuseExistingBackup)
            Require(File.Exists(backup) && HashFile(backup) == originalHash, "BASELINE_CHANGED", "新 addon 起步图的基准副本丢失或变化。");
        Require(suppliedHash == beforeHash, changedCode, "当前请求快照与计划前提不一致。");
        if (!restoring)
            Require(!File.Exists(Path.Combine(directory, "restore.json")), "PLAN_ALREADY_RESTORED", "此计划已恢复，请重新生成计划。");
        else
        {
            Require(File.Exists(commitPath), "NOT_COMMITTED", "计划尚未提交，没有可恢复的提交备份。");
            var commit = ReadJson<SourceWriteResult>(commitPath);
            Require(commit.PlanId == planId && commit.SourcePath == source && commit.Status == "committed"
                && commit.BeforeSnapshotId == originalHash && commit.AfterSnapshotId == candidateHash
                && commit.BackupPath == (reuseBaseline ? baseline : regularCommitBackup + (creating ? ".absent" : "")), "TRANSACTION_INVALID", "提交记录不匹配。");
        }
        if (creating)
        {
            Require(Current() == beforeHash && !Directory.Exists(source), changedCode, "新增文件路径状态已变化。");
            var staged = Path.Combine(Path.GetDirectoryName(source)!, $".mcp-{planId}-{stem}.tmp");
            NoLinks(staged);
            if (restoring)
            {
                using var handle = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
                Require(Convert.ToHexString(SHA256.HashData(handle)) == candidateHash, changedCode, "文件已修改。");
                File.Copy(source, backup, false);
                File.Delete(source);
            }
            else
            {
                var contents = File.ReadAllBytes(Path.Combine(directory, "candidate" + suffix));
                Require(contents.Length <= 256 * 1024 && Hash(contents) == candidateHash, "CANDIDATE_CHANGED", "新增内容发生变化。");
                WriteNew(staged, contents);
                try { WriteNew(backup, []); File.Move(staged, source); }
                finally { if (File.Exists(staged)) File.Delete(staged); }
            }
            Require(Current() == afterHash, "RECOVERY_REQUIRED", "新增文件事务结果与预期不符。");
            var result = new SourceWriteResult(1, restoring ? "restored" : "committed", planId, source, beforeHash, afterHash,
                backup, beforeHash, "no_cs2_or_hammer_process", DateTimeOffset.UtcNow.ToString("O"));
            WriteNew(recordPath + ".tmp", JsonSerializer.SerializeToUtf8Bytes(result, JsonFiles.Options));
            File.Move(recordPath + ".tmp", recordPath);
            return result;
        }
        var replacementPath = restoring ? (reuseBaseline ? baseline : regularCommitBackup) : Path.Combine(directory, "candidate" + suffix);
        Require(File.Exists(replacementPath), restoring ? "BACKUP_CHANGED" : "CANDIDATE_CHANGED", "替换用文件不存在。");
        byte[] replacementBytes;
        var maximumBytes = text ? 256 * 1024 : MapDocument.MaximumInputBytes;
        if (text)
        {
            using var stream = new FileStream(replacementPath, FileMode.Open, FileAccess.Read, FileShare.Read);
            Require(stream.Length <= maximumBytes, "TEXT_INPUT_LIMIT", "文本替换文件超过 256 KiB。");
            replacementBytes = new byte[checked((int)stream.Length)];
            stream.ReadExactly(replacementBytes);
            Require(stream.ReadByte() == -1, "TEXT_CHANGED", "读取替换文件时长度变化。");
        }
        else
        {
            using var replacement = MapDocument.Read(replacementPath);
            Require(replacement.Header.CanWrite, "FORMAT_NOT_WRITABLE", "仅支持 binary 9 / vmap 40。");
            replacementBytes = replacement.Bytes;
        }
        Require(Hash(replacementBytes) == afterHash, restoring ? "BACKUP_CHANGED" : "CANDIDATE_CHANGED", "替换用文件哈希与记录不符。");
        // Same-volume staging is required by File.Replace. Persistent backups stay under .local/p2.
        var stage = Path.Combine(Path.GetDirectoryName(source)!, $".mcp-{planId}-{stem}.tmp");
        NoLinks(stage);
        Require(!File.Exists(stage), "RECOVERY_REQUIRED", "发现此前遗留的替换临时文件，请先核对状态。");
        var stageCreated = false;
        var replacementStarted = false;
        try
        {
            // Reject concurrent writers; Delete sharing is needed for the atomic replacement itself.
            using var sourceStream = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            Require(sourceStream.Length <= maximumBytes, text ? "TEXT_INPUT_LIMIT" : "MAP_READ_FAILED", "源文件超过大小上限。");
            using var buffer = new MemoryStream();
            sourceStream.CopyTo(buffer);
            var oldBytes = buffer.ToArray();
            Require(oldBytes.Length <= maximumBytes, text ? "TEXT_INPUT_LIMIT" : "MAP_READ_FAILED", "源文件超过大小上限。");
            Require(Hash(oldBytes) == beforeHash, changedCode, "源文件已变化，拒绝覆盖。");
            if (reuseExistingBackup)
                Require(HashFile(backup) == beforeHash, "BASELINE_CHANGED", "替换前起步图基准副本发生变化。");
            else WriteNew(backup, oldBytes);
            WriteNew(stage, replacementBytes);
            stageCreated = true;
            WriteNew(intent, JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, status = "prepared", action, source,
                beforeSnapshotId = beforeHash, afterSnapshotId = afterHash, backupPath = backup, stagingPath = stage }, JsonFiles.Options));
            EditorClosed();
            Require(HashFile(source) == beforeHash, changedCode, "替换前源文件发生变化。");
            replacementStarted = true;
            File.Replace(stage, source, null);
            Require(Current() == afterHash, "RECOVERY_REQUIRED", "替换后哈希不符，请检查源图及备份。");
            var result = new SourceWriteResult(1, restoring ? "restored" : "committed", planId, source, beforeHash, afterHash,
                backup, beforeHash, "no_cs2_or_hammer_process", DateTimeOffset.UtcNow.ToString("O"));
            var tempReport = recordPath + ".tmp";
            WriteNew(tempReport, JsonSerializer.SerializeToUtf8Bytes(result, JsonFiles.Options));
            File.Move(tempReport, recordPath);
            return result;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            throw WriteFailure(error, replacementStarted || File.Exists(intent) || (!reuseExistingBackup && File.Exists(backup)), backup);
        }
        finally { if (stageCreated && File.Exists(stage)) File.Delete(stage); }
    }
}
