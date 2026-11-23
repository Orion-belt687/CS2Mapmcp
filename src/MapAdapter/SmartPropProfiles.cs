using System.Text.Json;
using System.Text.Json.Serialization;

namespace Cs2MapAdapter;

internal sealed record SmartPropControl(int[] ElementPath, string Locator, string Field, int Component,
    [property: JsonPropertyName("default")] float DefaultValue, float Min, float Max);
internal sealed record SmartPropSlope(float MaxRisePerUnit, string Via);
internal sealed record SmartPropFrame(string LengthAxis, SmartPropSlope Slope);
internal sealed record SmartPropProfile(string Asset, string Level, string[] Fits, SmartPropFrame Frame,
    string[] ClassNames, Dictionary<string, SmartPropControl> Controls, bool LegacyLinear, bool AllowAdditionalConfigurations);

internal static class SmartPropProfiles
{
    private static readonly Lazy<Dictionary<string, SmartPropProfile>> Profiles = new(() =>
        JsonSerializer.Deserialize<SmartPropProfile[]>(
            File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "SmartPropProfiles.json")), JsonFiles.Options)!
        .ToDictionary(profile => profile.Asset, StringComparer.Ordinal));

    internal static SmartPropProfile? Find(string? asset) => asset is null ? null : Profiles.Value.GetValueOrDefault(asset);
}
