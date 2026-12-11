using System.Text.Json;

namespace Cs2MapAdapter;

internal static class SurfaceMaterialProfiles
{
    private sealed record VerifiedMaterial(string Sha256, int Pixels, bool Blend = false);
    private sealed record ProfileData(Dictionary<string, int> Development,
        Dictionary<string, VerifiedMaterial> Verified);

    private static readonly ProfileData Data = Load();

    private static ProfileData Load()
    {
        using var stream = typeof(SurfaceMaterialProfiles).Assembly.GetManifestResourceStream("MapAdapter.SurfaceMaterialProfiles.json")!;
        return JsonSerializer.Deserialize<ProfileData>(stream, JsonFiles.Options)!;
    }

    internal static IEnumerable<string> DevelopmentNames => Data.Development.Keys;

    internal static int DevelopmentPixels(string? material) =>
        material is null ? 0 : Data.Development.GetValueOrDefault(material);

    // The hash binds the recorded texture dimensions and blend support to the tested compiled VMAT.
    internal static int? VerifiedPixels(MapDocument doc, string material, bool blendOnly = false) =>
        Data.Verified.TryGetValue(material, out var profile) && (!blendOnly || profile.Blend) &&
        doc.SelectedMaterialHashes.TryGetValue(material, out var hash) && hash == profile.Sha256
            ? profile.Pixels : null;
}
