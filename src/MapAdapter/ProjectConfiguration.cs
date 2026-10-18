using System.Text.Json;

namespace Cs2MapAdapter;

internal sealed record ProjectConfiguration(string WorkspaceRoot, string MapPath)
{
    public static ProjectConfiguration Load(string configPath)
    {
        // This local CLI is not an authorization boundary for a remote client.
        var workspace = Directory.GetCurrentDirectory();
        if (!File.Exists(Path.Combine(workspace, "src", "MapAdapter", "MapAdapter.csproj")))
            throw new InvalidOperationException("请在项目根目录执行命令。");
        using var document = JsonDocument.Parse(File.ReadAllText(Path.GetFullPath(configPath)));
        if (document.RootElement.GetProperty("configVersion").GetInt32() != 1)
            throw new InvalidDataException("不支持的配置版本。");
        var mapPath = document.RootElement.GetProperty("mapPath").GetString();
        if (string.IsNullOrWhiteSpace(mapPath) || !Path.IsPathFullyQualified(mapPath))
            throw new InvalidDataException("mapPath 必须是地图的绝对路径。");
        if (!string.Equals(Path.GetExtension(mapPath), ".vmap", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("P0 只接受 .vmap 源文件。");
        return new ProjectConfiguration(workspace, Path.GetFullPath(mapPath));
    }
}

internal static class JsonFiles
{
    internal static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = true,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    internal static void WriteNew(string path, object value)
    {
        using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        JsonSerializer.Serialize(stream, value, Options);
    }

    internal static string NewRunDirectory(string workspace, string category)
    {
        var localRoot = Path.Combine(Path.GetFullPath(workspace), ".local");
        var directory = Path.Combine(localRoot, category, DateTime.UtcNow.ToString("yyyyMMddTHHmmssZ") + "-" + Guid.NewGuid().ToString("N")[..8]);
        for (var parent = new DirectoryInfo(directory); parent is not null; parent = parent.Parent)
            if (parent.Exists && (parent.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException($"输出路径包含重定向目录：{parent.FullName}");
        Directory.CreateDirectory(directory);
        return directory;
    }
}
