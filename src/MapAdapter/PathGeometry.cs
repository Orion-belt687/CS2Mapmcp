using System.Numerics;
using System.Text.Json;

namespace Cs2MapAdapter;

internal sealed record PathGeometry(Vector3[] Points, float[] Distances, float MaxDeviation)
{
    internal float Length => Distances[^1];
    internal static QueryException Invalid(string message) => new("PATH_NOT_SUPPORTED", message);
    internal static bool InBounds(Vector3 p) =>
        MathF.Abs(p.X) <= 32768 && MathF.Abs(p.Y) <= 32768 && MathF.Abs(p.Z) <= 32768;

    internal static PathGeometry Read(JsonElement path)
    {
        var controls = path.GetProperty("points").EnumerateArray().Select(PointFields.Vector).ToArray();
        var kind = path.GetProperty("kind").GetString();
        if (controls.Any(p => !InBounds(p))) throw Invalid("控制点超出地图范围。");
        if (kind == "polyline" && controls.Length is < 2 or > 16 || kind == "cubic_bezier" && controls.Length != 4 ||
            kind is not ("polyline" or "cubic_bezier"))
            throw Invalid("折线需要 2–16 点，三次 Bézier 需要 4 点。");
        var points = new List<Vector3> { controls[0] };
        float maxDeviation = 0;
        void Split(Vector3 a, Vector3 b, Vector3 c, Vector3 d, int depth)
        {
            float deviation = MathF.Max(Vector3.Distance(b, Nearest(a, d, b)), Vector3.Distance(c, Nearest(a, d, c)));
            var excess = Vector3.Distance(a, b) + Vector3.Distance(b, c) + Vector3.Distance(c, d) - Vector3.Distance(a, d);
            if (deviation <= 1 && excess <= 0.25f)
            {
                if (points.Count == 64) throw Invalid("曲线超过 64 个采样点。");
                points.Add(d);
                maxDeviation = MathF.Max(maxDeviation, deviation);
                return;
            }
            if (depth == 12) throw Invalid("曲线无法在采样预算内达到误差上限。");
            var ab = (a + b) / 2; var bc = (b + c) / 2; var cd = (c + d) / 2;
            var abc = (ab + bc) / 2; var bcd = (bc + cd) / 2; var midpoint = (abc + bcd) / 2;
            Split(a, ab, abc, midpoint, depth + 1);
            Split(midpoint, bcd, cd, d, depth + 1);
        }
        if (kind == "cubic_bezier") Split(controls[0], controls[1], controls[2], controls[3], 0);
        else points.AddRange(controls.Skip(1));
        var distances = new float[points.Count];
        var directions = new Vector3[points.Count - 1];
        for (int i = 1; i < points.Count; i++)
        {
            var delta = points[i] - points[i - 1];
            if (delta.Length() < 0.01f) throw Invalid("路径含重复或过近的采样点。");
            directions[i - 1] = Vector3.Normalize(delta);
            if (i > 1 && Vector3.Dot(directions[i - 2], directions[i - 1]) < -0.95f) throw Invalid("路径含掉头。");
            distances[i] = distances[i - 1] + delta.Length();
        }
        if (distances[^1] < 1 || distances[^1] > 16384) throw Invalid("路径长度须在 1–16384 单位内。");
        return new(points.ToArray(), distances, maxDeviation);
    }

    internal Vector3 Tangent(int index)
    {
        if (index == 0) return Vector3.Normalize(Points[1] - Points[0]);
        if (index == Points.Length - 1) return Vector3.Normalize(Points[^1] - Points[^2]);
        return Vector3.Normalize(Vector3.Normalize(Points[index] - Points[index - 1]) +
            Vector3.Normalize(Points[index + 1] - Points[index]));
    }

    internal (Vector3 Point, Vector3 Tangent) At(float distance)
    {
        int index = System.Array.BinarySearch(Distances, Math.Clamp(distance, 0, Length));
        if (index >= 0) return (Points[index], Tangent(index));
        int next = ~index;
        return (Vector3.Lerp(Points[next - 1], Points[next], (distance - Distances[next - 1]) /
            (Distances[next] - Distances[next - 1])), Vector3.Normalize(Points[next] - Points[next - 1]));
    }

    private static Vector3 Nearest(Vector3 a, Vector3 b, Vector3 point)
    {
        var ab = b - a;
        var squared = ab.LengthSquared();
        return squared == 0 ? a : a + ab * Math.Clamp(Vector3.Dot(point - a, ab) / squared, 0, 1);
    }
}
