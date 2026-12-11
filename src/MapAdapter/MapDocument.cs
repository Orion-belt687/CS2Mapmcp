using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Datamodel.Codecs;
using DM = Datamodel.Datamodel;

namespace Cs2MapAdapter;

internal sealed record MapHeader(string Encoding, int EncodingVersion, string Format, int FormatVersion)
{
    internal bool CanWrite => Encoding == "binary" && EncodingVersion == 9 && Format == "vmap" && FormatVersion == 40;

    internal static MapHeader Read(byte[] data)
    {
        var text = System.Text.Encoding.ASCII.GetString(data, 0, Math.Min(data.Length, 512));
        var match = Regex.Match(text, @"^<!--\s*dmx encoding ([a-zA-Z0-9_]+) (\d+) format ([a-zA-Z0-9_]+) (\d+)\s*-->");
        if (!match.Success) throw new InvalidDataException("无法识别 DMX 文件头。");
        var result = new MapHeader(match.Groups[1].Value, int.Parse(match.Groups[2].Value), match.Groups[3].Value, int.Parse(match.Groups[4].Value));
        if (result.Format != "vmap") throw new InvalidDataException("输入不是 vmap 格式。");
        if (!DM.HaveCodec(result.Encoding, result.EncodingVersion))
            throw new NotSupportedException($"依赖库不支持 {result.Encoding} {result.EncodingVersion} 编码。");
        return result;
    }
}

internal sealed class MapDocument : IDisposable
{
    internal Dictionary<string, string> SelectedMaterialHashes { get; } = new(StringComparer.Ordinal);
    internal const int MaximumInputBytes = 256 * 1024 * 1024;
    internal byte[] Bytes { get; }
    internal string FileHash { get; }
    internal MapHeader Header { get; }
    internal DM Data { get; }

    internal MapDocument(byte[] bytes)
    {
        Bytes = bytes;
        Header = MapHeader.Read(bytes);
        FileHash = Convert.ToHexString(SHA256.HashData(bytes));
        // Generic eager loading preserves unknown attributes without typed-class default values.
        using var stream = new MemoryStream(bytes, writable: false);
        Data = DM.Load(stream, DeferredMode.Disabled);
    }

    internal static MapDocument Read(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (stream.Length > MaximumInputBytes) throw new InvalidDataException("P0 输入上限为 256 MiB，请使用小测试地图。");
        using var buffer = new MemoryStream();
        stream.CopyTo(buffer);
        if (buffer.Length > MaximumInputBytes) throw new InvalidDataException("读取期间文件超过 P0 大小上限。");
        return new MapDocument(buffer.ToArray());
    }

    internal void SaveCopy(string path)
    {
        if (!Header.CanWrite) throw new NotSupportedException("仅支持 binary 9 / vmap 40 的候选往返；其他版本只读。");
        ValidateGraphForSave(Data);
        using var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        Data.Save(output, Header.Encoding, Header.EncodingVersion);
        output.Flush(flushToDisk: true);
    }

    internal static void ValidateGraphForSave(DM map)
    {
        // KeyValues2 1.0.0 drops null slots in element arrays when writing binary.
        // Refuse the input rather than accepting a silently shortened graph.
        void Check(Datamodel.AttributeList attributes)
        {
            foreach (var attribute in attributes)
                if (attribute.Value is IEnumerable<Datamodel.Element> elements && elements.Any(element => element is null))
                    throw new NotSupportedException($"KeyValues2 1.0.0 无法保留元素数组中的 null 项：{attribute.Key}。已拒绝保存。");
        }
        Check(map.PrefixAttributes);
        foreach (var element in map.AllElements.Where(element => !element.Stub)) Check(element);
    }

    public void Dispose() => Data.Dispose();
}
