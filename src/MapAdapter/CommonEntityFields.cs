using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Cs2MapAdapter;

internal static class CommonEntityFields
{
    internal static Dictionary<string, string>? Create(JsonElement op, string cls)
    {
        string Text(string field, int max)
        {
            var s = op.GetProperty(field).GetString();
            if (string.IsNullOrEmpty(s) || s.Length > max || s.Contains('\0'))
                throw new QueryException("INVALID_ARGUMENT", $"无效的 {field}。");
            return s;
        }
        string EventName(string field)
        {
            var value = Text(field, 160);
            return Regex.IsMatch(value, @"\A[A-Za-z0-9_.-]+\z") ? value : throw new QueryException("INVALID_ARGUMENT", "事件名无效。");
        }
        string Number(string key, float fallback, float min, float max)
        {
            float v = op.TryGetProperty(key, out var raw) ? raw.GetSingle() : fallback;
            if (!float.IsFinite(v) || v < min || v > max) throw new QueryException("INVALID_ARGUMENT", $"字段 {key} 超出范围。");
            return v.ToString("R", CultureInfo.InvariantCulture);
        }
        if (BoxGeometry.Supports(cls)) BoxGeometry.Size(op);
        switch (cls)
        {
            case "info_target": case "point_nav_walkable": case "cs_minimap_boundary": return [];
            case "info_player_start": return new() { ["enabled"] = "1" };
            case "logic_auto": return new() { ["spawnflags"] = "1" };
            case "env_hudhint": return new() { ["message"] = Text("message", 512) };
            case "point_soundevent": return new() { ["soundName"] = EventName("soundName"),
                ["startOnSpawn"] = op.TryGetProperty("startOnSpawn", out var play) && play.GetBoolean() ? "1" : "0" };
            case "env_soundscape": return new() { ["soundscape"] = EventName("soundscape"), ["radius"] = Number("radius", 128, float.Epsilon, 32768) };
            case "light_omni2":
                var color = op.TryGetProperty("color", out var rgb) ? rgb.EnumerateArray().Select(c => c.GetByte()).ToArray() : new byte[] {255,255,255};
                if (color.Length != 3) throw new QueryException("INVALID_ARGUMENT", "需要三个颜色分量。");
                return new() { ["brightness_units"] = "1", ["brightness_lumens"] = Number("lumens", 1000, 0, 4000),
                    ["range"] = Number("range", 256, 2, 32768), ["color"] = string.Join(" ", color), ["directlight"] = "2", ["enabled"] = "1" };
            case "func_button": return new() { ["spawnflags"] = "1024", ["wait"] = "1" };
            case "func_brush": return new() { ["StartDisabled"] = "0", ["Solidity"] = "0", ["renderamt"] = "255" };
            case "trigger_multiple": return new() { ["spawnflags"] = "1", ["wait"] = "1", ["StartDisabled"] = "0" };
            case "trigger_hurt": return new() { ["spawnflags"] = "1", ["damage"] = Number("damage", 10, 0, 10000), ["StartDisabled"] = "0" };
            case "func_buyzone":
                var team = op.GetProperty("team").GetInt32();
                if (team is not (2 or 3)) throw new QueryException("INVALID_ARGUMENT", "队伍应为 2 或 3。");
                return new() { ["TeamNum"] = team.ToString(CultureInfo.InvariantCulture) };
            case "func_bomb_target": return new() { ["bomb_site_designation"] = Text("site", 1) switch {
                "A" => "0", "B" => "1", _ => throw new QueryException("INVALID_ARGUMENT", "爆破区编号应为 A 或 B。") } };
            default: return null;
        }
    }
}
