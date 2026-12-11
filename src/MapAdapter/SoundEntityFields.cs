using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Cs2MapAdapter;

internal static class SoundEntityFields
{
    private static bool Emitter(string cls) => cls is "point_soundevent" or "snd_event_point"
        or "snd_event_sphere" or "snd_event_alignedbox" or "snd_event_orientedbox";
    private static bool Scene(string cls) => cls is "env_soundscape" or "snd_soundscape" || Triggerable(cls);
    private static bool Triggerable(string cls) => cls is "env_soundscape_triggerable" or "snd_soundscape_triggerable";
    private static QueryException Invalid(string field) => new("INVALID_ARGUMENT", $"无效的声音字段：{field}。");

    private static string Name(JsonElement value, string field, bool entity = false, bool empty = false)
    {
        var text = value.ValueKind == JsonValueKind.String ? value.GetString()! : throw Invalid(field);
        if (empty && text == "") return text;
        var pattern = entity ? @"\A[A-Za-z0-9_-]{1,128}\z" : @"\A[A-Za-z0-9_.-]{1,160}\z";
        return Regex.IsMatch(text, pattern) ? text : throw Invalid(field);
    }

    private static string Radius(JsonElement value, bool scene)
    {
        if (!value.TryGetSingle(out var radius) || !float.IsFinite(radius) || radius > 32768 ||
            (radius <= 0 && !(scene && radius == -1))) throw Invalid("radius");
        return radius.ToString("R", CultureInfo.InvariantCulture);
    }

    internal static Dictionary<string, string> MoveProperties(JsonElement op)
    {
        var values = new Dictionary<string, string>();
        if (op.TryGetProperty("startSound", out var start)) values["startsound"] = Name(start, "startSound", empty: true);
        if (op.TryGetProperty("stopSound", out var stop)) values["stopsound"] = Name(stop, "stopSound", empty: true);
        return values;
    }

    internal static Dictionary<string, string>? Properties(JsonElement op, string cls, bool creating)
    {
        if (cls == "func_movelinear") return creating ? null : MoveProperties(op);
        if (cls == "trigger_soundscape")
        {
            if (creating) BoxGeometry.Size(op);
            var fields = new Dictionary<string, string> { ["soundscape"] = Name(op.GetProperty("soundscapeTarget"), "soundscapeTarget", entity: true) };
            if (creating)
            {
                fields["spawnflags"] = "1";
                fields["StartDisabled"] = "0";
            }
            return fields;
        }
        var result = new Dictionary<string, string>();
        if (Emitter(cls))
        {
            if (op.TryGetProperty("soundName", out var eventName)) result["soundName"] = Name(eventName, "soundName");
            else if (creating) throw Invalid("soundName");
            if (creating) result["startOnSpawn"] = "0";
            foreach (var flag in new[] { "startOnSpawn", "stopOnNew" })
                if (op.TryGetProperty(flag, out var setting)) result[flag] = setting.GetBoolean() ? "1" : "0";
            if (op.TryGetProperty("sourceEntityName", out var source))
                result["sourceEntityName"] = Name(source, "sourceEntityName", entity: true, empty: true);
            if (cls == "snd_event_sphere" && op.TryGetProperty("radius", out var sphereRadius))
                result["radius"] = Radius(sphereRadius, false);
            else if (cls == "snd_event_sphere" && creating) throw Invalid("radius");
            if (cls is "snd_event_alignedbox" or "snd_event_orientedbox")
            {
                var hasMins = op.TryGetProperty("boxMins", out var mins);
                var hasMaxs = op.TryGetProperty("boxMaxs", out var maxs);
                if (hasMins != hasMaxs || creating && !hasMins) throw Invalid("boxMins/boxMaxs");
                if (hasMins)
                {
                    var a = PointFields.Vector(mins);
                    var b = PointFields.Vector(maxs);
                    if (a.X >= b.X || a.Y >= b.Y || a.Z >= b.Z) throw Invalid("boxMins/boxMaxs");
                    result["box_mins"] = FormattableString.Invariant($"{a.X:R} {a.Y:R} {a.Z:R}");
                    result["box_maxs"] = FormattableString.Invariant($"{b.X:R} {b.Y:R} {b.Z:R}");
                }
            }
            return result;
        }
        if (!Scene(cls)) return null;
        var hasScene = op.TryGetProperty("soundscape", out var scene);
        var hasEvent = op.TryGetProperty("soundEvent", out var sceneEvent);
        if (hasScene && hasEvent || creating && !hasScene && !hasEvent) throw Invalid("soundscape/soundEvent");
        if (hasScene)
        {
            result["soundscape"] = Name(scene, "soundscape");
            // Preserve the legacy creation layout when using the old input.
            if (!creating) result["enablesoundevent"] = "0";
        }
        if (hasEvent)
        {
            result["soundevent"] = Name(sceneEvent, "soundEvent");
            result["enablesoundevent"] = "1";
        }
        if (op.TryGetProperty("radius", out var sceneRadius)) result["radius"] = Radius(sceneRadius, true);
        else if (creating) result["radius"] = "128";
        return result;
    }

    internal static bool IsEntityReference(string? cls, string key) => cls is not null &&
        (cls == "trigger_soundscape" && key == "soundscape" || Emitter(cls) && key == "sourceEntityName");

    internal static void ValidateReferences(MapDocument doc, JsonElement op, string cls, string? self)
    {
        var field = cls == "trigger_soundscape" ? "soundscapeTarget" : Emitter(cls) ? "sourceEntityName" : null;
        if (field is null || !op.TryGetProperty(field, out var raw) || raw.GetString() is not { Length: > 0 } target) return;
        var matches = MapQueries.Entities(doc).Select(MapQueries.Properties)
            .Where(p => p is not null && p.TryGetValue("targetname", out var name) &&
                string.Equals(name as string, target, StringComparison.OrdinalIgnoreCase)).ToArray();
        if (string.Equals(self, target, StringComparison.OrdinalIgnoreCase) || matches.Length != 1 ||
            cls == "trigger_soundscape" && (!matches[0]!.TryGetValue("classname", out var targetClass) ||
                targetClass is not string targetType || !Triggerable(targetType)))
            throw new QueryException("SOUND_REFERENCE_INVALID", $"声音实体引用 {field} 须唯一匹配相应目标：{target}。");
    }
}
