using System.Collections;
using System.Globalization;
using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Datamodel;
using DM = Datamodel.Datamodel;

namespace Cs2MapAdapter;

// Element references are IDs; this representation keeps graph cycles without recursive expansion.
internal sealed record SemanticSnapshot(SortedDictionary<string, string> Fields, string Sha256)
{
    internal static SemanticSnapshot Capture(DM map)
    {
        var fields = new SortedDictionary<string, string>(StringComparer.Ordinal);
        void Add(string[] path, JsonNode? value) => fields.Add(JsonSerializer.Serialize(path), value?.ToJsonString() ?? "null");
        void Attributes(string scope, string id, AttributeList attributes)
        {
            foreach (var attribute in attributes)
            {
                Add([scope, id, "attribute", attribute.Key], CanonicalValue(attribute.Value));
                Add([scope, id, "override", attribute.Key], JsonValue.Create(attributes.GetOverrideType(attribute.Key)?.ToString()));
            }
        }
        Add(["document", "format"], JsonValue.Create(map.Format));
        Add(["document", "formatVersion"], JsonValue.Create(map.FormatVersion));
        Add(["document", "root"], JsonValue.Create(map.Root?.ID.ToString()));
        Add(["document", "prefixId"], JsonValue.Create(map.PrefixElementId.ToString()));
        Attributes("prefix", "", map.PrefixAttributes);
        foreach (var element in map.AllElements)
        {
            var id = element.ID.ToString();
            Add(["element", id, "stub"], JsonValue.Create(element.Stub));
            if (element.Stub) continue;
            Add(["element", id, "class"], JsonValue.Create(element.ClassName));
            Add(["element", id, "name"], JsonValue.Create(element.Name));
            Attributes("element", id, element);
        }
        var canonical = JsonSerializer.SerializeToUtf8Bytes(fields);
        return new(fields, Convert.ToHexString(SHA256.HashData(canonical)));
    }

    internal static JsonNode CanonicalValue(object? value)
    {
        var typeName = value?.GetType().FullName ?? "null";
        JsonNode? payload = value switch
        {
            null => null,
            Element element => JsonValue.Create(element.ID.ToString()),
            string text => JsonValue.Create(text),
            bool boolean => JsonValue.Create(boolean),
            byte number => JsonValue.Create(number.ToString(CultureInfo.InvariantCulture)),
            int number => JsonValue.Create(number.ToString(CultureInfo.InvariantCulture)),
            ulong number => JsonValue.Create(number.ToString(CultureInfo.InvariantCulture)),
            float number => FloatBits(number),
            byte[] binary => JsonValue.Create(Convert.ToBase64String(binary)),
            Vector2 vector => Floats(vector.X, vector.Y),
            Vector3 vector => Floats(vector.X, vector.Y, vector.Z),
            Vector4 vector => Floats(vector.X, vector.Y, vector.Z, vector.W),
            Quaternion quaternion => Floats(quaternion.X, quaternion.Y, quaternion.Z, quaternion.W),
            QAngle angle => Floats(angle.Pitch, angle.Yaw, angle.Roll),
            Matrix4x4 matrix => Floats(matrix.M11, matrix.M12, matrix.M13, matrix.M14, matrix.M21, matrix.M22, matrix.M23, matrix.M24, matrix.M31, matrix.M32, matrix.M33, matrix.M34, matrix.M41, matrix.M42, matrix.M43, matrix.M44),
            TimeSpan time => JsonValue.Create(time.Ticks.ToString(CultureInfo.InvariantCulture)),
            Datamodel.Color color => new JsonArray(color.R, color.G, color.B, color.A),
            System.Drawing.Color color => JsonValue.Create(color.ToArgb().ToString("X8", CultureInfo.InvariantCulture)),
            IEnumerable items => Sequence(items),
            _ => throw new NotSupportedException($"语义比较尚未支持类型 {typeName}，停止验收而不忽略它。")
        };
        return new JsonObject { ["type"] = typeName, ["value"] = payload };
    }

    private static JsonValue FloatBits(float value) => JsonValue.Create(BitConverter.SingleToInt32Bits(value).ToString("X8", CultureInfo.InvariantCulture))!;
    private static JsonArray Floats(params float[] values) => new(values.Select(x => (JsonNode?)FloatBits(x)).ToArray());
    private static JsonArray Sequence(IEnumerable items)
    {
        var result = new JsonArray();
        foreach (var item in items) result.Add(CanonicalValue(item));
        return result;
    }

    internal static SemanticDifference Compare(SemanticSnapshot before, SemanticSnapshot after)
    {
        var changes = new List<FieldDifference>();
        foreach (var path in before.Fields.Keys.Union(after.Fields.Keys).Order(StringComparer.Ordinal))
        {
            before.Fields.TryGetValue(path, out var oldValue);
            after.Fields.TryGetValue(path, out var newValue);
            if (oldValue != newValue) changes.Add(new(path, oldValue, newValue));
        }
        return new(changes.Count == 0, before.Sha256, after.Sha256, changes);
    }
}

internal sealed record FieldDifference(string Path, string? Before, string? After);
internal sealed record SemanticDifference(bool Equal, string BeforeSha256, string AfterSha256, IReadOnlyList<FieldDifference> Changes);
