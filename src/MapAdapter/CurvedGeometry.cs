using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record CurvedGeometry(Vector3 Origin, QAngle Angles, Vector3[] Vertices, int[][] Rings, string Material)
{
    internal static CurvedGeometry Parse(JsonElement op, string material)
    {
        float Dimension(string name)
        {
            var value = op.GetProperty(name).GetSingle();
            if (!float.IsFinite(value) || value < 1 || value > 8192)
                throw new QueryException("INVALID_SIZE", $"{name} 须在 1–8192 单位内。");
            return value;
        }
        var origin = PointFields.Vector(op.GetProperty("origin"));
        var angles = op.TryGetProperty("angles", out var a) ? PointFields.Angles(a) : new QAngle();
        var segments = op.GetProperty("segments").GetInt32();
        if (segments is < 3 or > 24) throw Invalid("段数须在 3–24 之间。");
        if (BoxGeometry.TexturePixels(material) == 0) throw Invalid("当前只支持已验证尺寸的两种开发材质。");
        var vertices = new List<Vector3>();
        var rings = new List<int[]>();
        if (op.GetProperty("type").GetString() == "create_world_cylinder")
        {
            var radius = Dimension("radius");
            var half = Dimension("height") / 2;
            for (int level = 0; level < 2; level++)
                for (int i = 0; i < segments; i++)
                {
                    var angle = 2 * Math.PI * i / segments;
                    vertices.Add(new((float)(radius * Math.Cos(angle)), (float)(radius * Math.Sin(angle)), level == 0 ? -half : half));
                }
            rings.Add(Enumerable.Range(0, segments).Reverse().ToArray());
            rings.Add(Enumerable.Range(segments, segments).ToArray());
            for (int i = 0; i < segments; i++)
            {
                int j = (i + 1) % segments;
                rings.Add([i, j, segments + j, segments + i]);
            }
        }
        else
        {
            var inner = Dimension("innerRadius");
            var outer = Dimension("outerRadius");
            var halfDepth = Dimension("depth") / 2;
            var sweep = op.GetProperty("sweepDegrees").GetSingle();
            if (outer - inner < 1 || !float.IsFinite(sweep) || sweep < 15 || sweep > 180)
                throw Invalid("拱形半径差至少 1 单位，角度须为 15–180 度。");
            for (int level = 0; level < 2; level++)
                for (int side = 0; side < 2; side++)
                    for (int i = 0; i <= segments; i++)
                    {
                        var angle = Math.PI * sweep * i / (180 * segments);
                        var radius = side == 0 ? inner : outer;
                        vertices.Add(new((float)(radius * Math.Cos(angle)), level == 0 ? -halfDepth : halfDepth,
                            (float)(radius * Math.Sin(angle))));
                    }
            int n = segments + 1;
            int Index(int level, int side, int i) => level * n * 2 + side * n + i;
            for (int i = 0; i < segments; i++)
            {
                rings.Add([Index(0,0,i), Index(0,1,i), Index(0,1,i+1), Index(0,0,i+1)]);
                rings.Add([Index(1,0,i+1), Index(1,1,i+1), Index(1,1,i), Index(1,0,i)]);
                rings.Add([Index(0,1,i), Index(1,1,i), Index(1,1,i+1), Index(0,1,i+1)]);
                rings.Add([Index(0,0,i+1), Index(1,0,i+1), Index(1,0,i), Index(0,0,i)]);
            }
            rings.Add([Index(0,0,0), Index(1,0,0), Index(1,1,0), Index(0,1,0)]);
            rings.Add([Index(0,1,segments), Index(1,1,segments), Index(1,0,segments), Index(0,0,segments)]);
        }
        var shape = vertices.ToArray();
        var volume = MeshContact.Volume(rings.Select(r => r.Select(i => shape[i]).ToArray()), Vector3.Zero);
        if (volume < 0) foreach (var ring in rings) Array.Reverse(ring);
        if (!double.IsFinite(volume) || Math.Abs(volume) < 1 || shape.Distinct().Count() != shape.Length)
            throw Invalid("形体退化，调整尺寸或段数。");
        var matrix = Matrix4x4.CreateFromQuaternion(WorldGeometry.Rotation(angles)) * Matrix4x4.CreateTranslation(origin);
        if (shape.Select(p => Vector3.Transform(p, matrix)).Any(p =>
            !(Math.Abs(p.X) <= 32768 && Math.Abs(p.Y) <= 32768 && Math.Abs(p.Z) <= 32768)))
            throw Invalid("形体世界范围超出 ±32768。");
        return new(origin, angles, shape, rings.ToArray(), material);
    }

    internal Element Create(MapDocument doc, MeshIdentity identity, int seed)
        => BoxGeometry.CreateFromMeshTemplate(doc, identity, Origin, Material, seed, Angles, Write);

    private void Write(Element data)
    {
        ClosedMeshTopology.Write(data, Vertices, Rings);
        var uv = new List<Vector2>();
        var normals = new List<Vector3>();
        var tangents = new List<Vector4>();
        var axesU = new List<Vector4>();
        var axesV = new List<Vector4>();
        foreach (var ring in Rings)
        {
            var u = Vector3.Normalize(Vertices[ring[1]] - Vertices[ring[0]]);
            var normal = Vector3.Normalize(Vector3.Cross(u, Vertices[ring[2]] - Vertices[ring[0]]));
            var v = Vector3.Cross(u, normal);
            if (!float.IsFinite(normal.X) || ring.Any(i => Math.Abs(Vector3.Dot(Vertices[i] - Vertices[ring[0]], normal)) > 0.01))
                throw Invalid("存在退化或非平面面环。");
            axesU.Add(new(u, 0));
            axesV.Add(new(v, 0));
            foreach (var index in ring)
            {
                var p = Vertices[index];
                uv.Add(new(Vector3.Dot(p, u) / BoxGeometry.TileSize, Vector3.Dot(p, v) / BoxGeometry.TileSize));
                normals.Add(normal);
                tangents.Add(new(u, -1));
            }
        }
        void Stream<T>(string domain, string name, IEnumerable<T> values) => ClosedMeshTopology.Stream(data, domain, name, values);
        Stream("faceVertexData", "texcoord:0", uv);
        Stream("faceVertexData", "normal:0", normals);
        Stream("faceVertexData", "tangent:0", tangents);
        Stream("faceVertexData", "PerVertexLighting:0", Enumerable.Repeat(new Vector4(1, 1, 1, 0), uv.Count));
        Stream("faceData", "textureAxisU:0", axesU);
        Stream("faceData", "textureAxisV:0", axesV);
        Stream("faceData", "textureScale:0", Enumerable.Repeat(new Vector2(BoxGeometry.TileSize / BoxGeometry.TexturePixels(Material)), Rings.Length));
        foreach (var name in new[] { "materialindex:0", "flags:0", "lightmapScaleBias:0" })
            Stream("faceData", name, Enumerable.Repeat(0, Rings.Length));
    }

    private static QueryException Invalid(string message) => new("CURVED_GEOMETRY_NOT_SUPPORTED", message);
}
