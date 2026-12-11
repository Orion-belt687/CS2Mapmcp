using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Datamodel;

namespace Cs2MapAdapter;

internal static class EnvironmentFields
{
    private static readonly Dictionary<string, Dictionary<string, JsonElement>> Definitions = Load();
    private static Dictionary<string, Dictionary<string, JsonElement>> Load()
    {
        using var stream = typeof(EnvironmentFields).Assembly.GetManifestResourceStream("MapAdapter.EnvironmentFields.json")!;
        return JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, JsonElement>>>(stream)!;
    }
    internal static bool Requested(JsonElement op, string cls) => Definitions.ContainsKey(cls) && op.TryGetProperty("settings", out _);
    internal static float DefaultNumber(string cls, string field) => Definitions[cls][field].GetProperty("default").GetSingle();
    private static QueryException Invalid(string field) => new("INVALID_ARGUMENT", $"环境字段无效：{field}。");
    private static string Encode(string key, JsonElement value, JsonElement spec)
    {
        var type = spec.GetProperty("type").GetString();
        switch (type)
        {
            case "boolean":
                if (value.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) throw Invalid(key);
                return value.GetBoolean() ? "1" : "0";
            case "number": case "enum":
                if (value.ValueKind != JsonValueKind.Number || !value.TryGetSingle(out float number) || !float.IsFinite(number)) throw Invalid(key);
                if (type == "enum" ? !spec.GetProperty("values").EnumerateArray().Any(v => v.GetSingle() == number)
                    : number < spec.GetProperty("min").GetSingle() || number > spec.GetProperty("max").GetSingle()) throw Invalid(key);
                return number.ToString("R", CultureInfo.InvariantCulture);
            case "color": case "vector":
                var vector = PointFields.Vector(value);
                var parts = new[] { vector.X, vector.Y, vector.Z };
                if (parts.Any(n => type == "color" ? n < 0 || n > 255 || n != MathF.Truncate(n)
                    : n < spec.GetProperty("min").GetSingle() || n > spec.GetProperty("max").GetSingle())) throw Invalid(key);
                return string.Join(" ", parts.Select(n => n.ToString("R", CultureInfo.InvariantCulture)));
            default:
                if (value.ValueKind != JsonValueKind.String || value.GetString() is not string text || text.Length > 256) throw Invalid(key);
                bool valid = type switch {
                    "skyReference" => text.Length <= 128 && Regex.IsMatch(text, @"\A[A-Za-z0-9_-]*\z"),
                    "material" => text == "" || Regex.IsMatch(text, @"\Amaterials/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.vmat\z"),
                    "postprocessing" => text == "" || Regex.IsMatch(text, @"\A(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.vpost\z"),
                    _ => false };
                if (!valid) throw Invalid(key);
                return text;
        }
    }
    internal static Dictionary<string, string> Properties(JsonElement op, string cls, bool creating)
    {
        var specs = Definitions[cls];
        var settings = op.GetProperty("settings");
        if (settings.ValueKind != JsonValueKind.Object) throw Invalid("settings");
        var result = new Dictionary<string, string>();
        if (creating)
            foreach (var (name, spec) in specs) result[name] = Encode(name, spec.GetProperty("default"), spec);
        foreach (var field in settings.EnumerateObject())
        {
            if (!specs.TryGetValue(field.Name, out var spec)) throw Invalid(field.Name);
            result[field.Name] = Encode(field.Name, field.Value, spec);
        }
        return result;
    }
    internal static void Validate(MapDocument doc, JsonElement op, string cls, Element? existing)
    {
        if (!Requested(op, cls)) return;
        var changes = Properties(op, cls, existing is null);
        if (existing is null && cls == "post_processing_volume") BoxGeometry.Size(op);
        string Value(string key)
        {
            if (changes.TryGetValue(key, out var changed)) return changed;
            if (existing is not null && existing.TryGetValue(key, out var raw))
                return raw as string ?? throw Invalid(key);
            var spec = Definitions[cls][key];
            return Encode(key, spec.GetProperty("default"), spec);
        }
        float Number(string key) => float.TryParse(Value(key), NumberStyles.Float, CultureInfo.InvariantCulture, out var n) && float.IsFinite(n)
            ? n : throw Invalid(key);
        bool Affected(params string[] keys) => existing is null || keys.Any(changes.ContainsKey);
        void Ordered(string low, string high, string? enabled = null)
        {
            if (!Affected(low, high) && (enabled is null || !Affected(enabled))) return;
            if (Number(low) >= Number(high)) throw Invalid(low + " < " + high);
        }
        void Sky(string key, bool required)
        {
            // Preserve legacy references on unrelated edits; only a newly selected
            // reference (or fog source mode) must satisfy the strict name policy.
            if (existing is not null && !changes.ContainsKey(key) && !changes.ContainsKey("cubemapfogsource")) return;
            var name = Value(key);
            if (name == "" && !required) return;
            var matches = MapQueries.Entities(doc).Where(e => MapQueries.Properties(e) is { } p
                && p.TryGetValue("targetname", out var v) && string.Equals(v as string, name, StringComparison.OrdinalIgnoreCase)).ToArray();
            if (name == "" || matches.Length != 1 || MapQueries.View(doc, matches[0]).ClassName != "env_sky")
                throw new QueryException("ENVIRONMENT_REFERENCE_INVALID", $"字段 {key} 需要唯一的 env_sky 名称。");
        }
        switch (cls)
        {
            case "env_sky":
                if (Value("skyname") == "") throw Invalid("skyname");
                break;
            case "light_environment": Sky("skytexture", false); break;
            case "env_gradient_fog":
                Ordered("fogstart", "fogend");
                if (Value("heightfog") == "1") Ordered("fogstartheight", "fogendheight", "heightfog");
                if (Affected("farz") && Number("farz") != -1 && Number("farz") <= 0) throw Invalid("farz");
                break;
            case "env_cubemap_fog":
                Ordered("cubemapfogstartdistance", "cubemapfogenddistance");
                if (Value("cubemapheightfog") == "1") Ordered("cubemapfogheightstart", "cubemapfogheightend", "cubemapheightfog");
                if (Value("cubemapfogsource") == "1") Sky("cubemapfogskyentity", true);
                else if (Affected("cubemapfogsource", "cubemapfogskymaterial") && Value("cubemapfogskymaterial") == "") throw Invalid("cubemapfogskymaterial");
                break;
            case "post_processing_volume":
                if (Affected("minexposure", "maxexposure", "enableexposure") && Number("minexposure") > Number("maxexposure")) throw Invalid("minexposure <= maxexposure");
                if (Value("master") == "1" && (existing is null || changes.ContainsKey("master")))
                {
                    var id = op.TryGetProperty("entityId", out var identity) ? identity.GetGuid() : Guid.Empty;
                    if (MapQueries.Entities(doc).Any(e => e.ID != id && MapQueries.Properties(e) is { } p
                        && p.TryGetValue("classname", out var kind) && Equals(kind, cls)
                        && p.TryGetValue("master", out var master) && Equals(master, "1")))
                        throw new QueryException("ENVIRONMENT_MASTER_CONFLICT", "已有全局曝光体积，请先修改该对象或取消其 master。");
                }
                break;
            case "env_combined_light_probe_volume":
                if (!Affected("box_mins", "box_maxs")) break;
                float[] Parse(string key) => Value(key).Split(' ', StringSplitOptions.RemoveEmptyEntries)
                    .Select(n => float.TryParse(n, NumberStyles.Float, CultureInfo.InvariantCulture, out var v) && float.IsFinite(v) ? v : throw Invalid(key)).ToArray();
                var mins = Parse("box_mins"); var maxs = Parse("box_maxs");
                if (mins.Length != 3 || maxs.Length != 3 || Enumerable.Range(0,3).Any(i => mins[i] >= maxs[i])) throw Invalid("box_mins < box_maxs");
                break;
        }
    }
}
