using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record CablePreview(float Length, float MaxDeviation, int SampleCount, int VertexCount, int FaceCount, float[] Min, float[] Max);

internal sealed class CableGeometry
{
    private sealed record Panel(int[] Ring, Vector2[] Uv);

    internal static (Element Mesh, CablePreview Preview) Create(MapDocument doc, JsonElement op, string material, MeshIdentity identity, int seed)
    {
        var path = PathGeometry.Read(op.GetProperty("path"));
        var radius = op.GetProperty("radius").GetSingle();
        var segments = op.GetProperty("segments").GetInt32();
        if (!(radius >= 1 && radius <= 32) || segments is < 6 or > 12)
            throw PathGeometry.Invalid("管线半径须在 1–32，截面为 6–12 段。");
        int count = path.Points.Length;
        if (count * segments > 256 || (count - 1) * segments * 2 + 2 > 128)
            throw PathGeometry.Invalid("扫掠超过 256 顶点或 128 面，缩短或简化路径。");

        var origin = path.Points[0];
        var forward = Vector3.Normalize(path.Points[^1] - origin);
        if (!float.IsFinite(forward.X)) throw PathGeometry.Invalid("管线需要分离的端点。");
        var up = path.Points.Select(p => Vector3.Cross(forward, p - origin)).MaxBy(c => c.LengthSquared());
        if (up.LengthSquared() < 1e-6f)
        {
            var hint = MathF.Abs(forward.Z) < 0.9f ? Vector3.UnitZ : Vector3.UnitY;
            up = hint - Vector3.Dot(hint, forward) * forward;
        }
        up = Vector3.Normalize(up);
        if (path.Points.Any(p => MathF.Abs(Vector3.Dot(up, p - origin)) > 0.01f))
            throw PathGeometry.Invalid("首版管线需要共面的采样点。");
        var vertices = new List<Vector3>();
        var panels = new List<Panel>();
        float previousMax = float.NegativeInfinity;
        for (int i = 0; i < count; i++)
        {
            var tangent = path.Tangent(i);
            if (Vector3.Dot(tangent, forward) <= 0.01f)
                throw PathGeometry.Invalid("管线截面需要沿首尾方向前进。");
            var side = Vector3.Normalize(Vector3.Cross(tangent, up));
            var localCenter = path.Points[i] - origin;
            float min = float.PositiveInfinity;
            float max = float.NegativeInfinity;
            for (int j = 0; j < segments; j++)
            {
                var (sin, cos) = MathF.SinCos(MathF.Tau * j / segments);
                var p = localCenter + radius * (cos * up + sin * side);
                if (!PathGeometry.InBounds(p + origin)) throw PathGeometry.Invalid("管线横截面超出世界范围。");
                vertices.Add(p);
                float station = Vector3.Dot(p, forward);
                min = MathF.Min(min, station);
                max = MathF.Max(max, station);
            }
            if (min <= previousMax + 0.001f)
                throw PathGeometry.Invalid("相邻截面在首尾轴上重叠，请减小半径或放宽弯曲。");
            previousMax = max;
        }

        float tile = BoxGeometry.TileSize;
        for (int i = 0; i < count - 1; i++)
        for (int j = 0; j < segments; j++)
        {
            int next = (j + 1) % segments;
            int a = i * segments + j, b = i * segments + next;
            int c = (i + 1) * segments + next, d = (i + 1) * segments + j;
            var uvA = new Vector2(path.Distances[i] / tile, j / (float)segments);
            var uvB = new Vector2(uvA.X, (j + 1) / (float)segments);
            var uvC = new Vector2(path.Distances[i + 1] / tile, uvB.Y);
            var uvD = new Vector2(uvC.X, uvA.Y);
            panels.Add(new([a, b, c], [uvA, uvB, uvC]));
            panels.Add(new([a, c, d], [uvA, uvC, uvD]));
        }
        void Cap(int i, bool reverse)
        {
            var ring = Enumerable.Range(i * segments, segments).ToArray();
            if (reverse) System.Array.Reverse(ring);
            var side = Vector3.Normalize(Vector3.Cross(path.Tangent(i), up));
            panels.Add(new(ring, ring.Select(idx =>
            {
                var p = vertices[idx] - (path.Points[i] - origin);
                return new Vector2(Vector3.Dot(p, up), Vector3.Dot(p, side)) / tile;
            }).ToArray()));
        }
        Cap(0, true);
        Cap(count - 1, false);
        int pixels = MeshSurfaceEdits.TexturePixels(doc, material);
        var mesh = BoxGeometry.CreateFromMeshTemplate(doc, identity, origin, material, seed, new QAngle(),
            data => Write(data, vertices, panels, pixels));
        MeshInspection.ReadMesh(doc, mesh, out _);
        var positions = vertices.Select(p => p + origin).ToArray();
        return (mesh, new(path.Length, path.MaxDeviation, count, vertices.Count, panels.Count,
            LayoutEdits.Vector(positions.Aggregate(Vector3.Min)), LayoutEdits.Vector(positions.Aggregate(Vector3.Max))));
    }

    private static void Write(Element data, List<Vector3> vertices, List<Panel> panels, int pixels)
    {
        ClosedMeshTopology.Write(data, vertices, panels.Select(p => p.Ring).ToArray());
        var u = new List<Vector4>();
        var v = new List<Vector4>();
        var scales = new List<Vector2>();
        var normals = new List<Vector3>();
        var tangents = new List<Vector4>();
        foreach (var panel in panels)
        {
            var points = panel.Ring.Select(i => vertices[i]).ToArray();
            var projection = MeshSurfaceEdits.EncodePreservedUv(points, panel.Uv, pixels);
            u.Add(projection.AxisU);
            v.Add(projection.AxisV);
            scales.Add(projection.Scale);
            var normal = Vector3.Normalize(Vector3.Cross(points[1] - points[0], points[2] - points[0]));
            var tangent = new Vector3(projection.AxisU.X, projection.AxisU.Y, projection.AxisU.Z);
            var bitangent = new Vector3(projection.AxisV.X, projection.AxisV.Y, projection.AxisV.Z);
            float sign = Vector3.Dot(Vector3.Cross(normal, tangent), bitangent) < 0 ? -1 : 1;
            normals.AddRange(Enumerable.Repeat(normal, points.Length));
            tangents.AddRange(Enumerable.Repeat(new Vector4(tangent, sign), points.Length));
        }
        void Stream<T>(string domain, string name, IEnumerable<T> values) => ClosedMeshTopology.Stream(data, domain, name, values);
        Stream("faceVertexData", "texcoord:0", panels.SelectMany(p => p.Uv));
        Stream("faceVertexData", "normal:0", normals);
        Stream("faceVertexData", "tangent:0", tangents);
        Stream("faceVertexData", "PerVertexLighting:0", Enumerable.Repeat(new Vector4(1, 1, 1, 0), normals.Count));
        Stream("faceData", "textureAxisU:0", u);
        Stream("faceData", "textureAxisV:0", v);
        Stream("faceData", "textureScale:0", scales);
        foreach (var name in new[] { "materialindex:0", "flags:0", "lightmapScaleBias:0" })
            Stream("faceData", name, Enumerable.Repeat(0, panels.Count));
    }
}
