using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record FacePreview(float[][] Vertices, float[] Normal, int BoundaryHalfEdgeCount, string Material);

internal sealed record FaceGeometry(Vector3 Origin, Vector3[] Vertices, Vector3 Normal, string Material)
{
    internal static FaceGeometry Parse(JsonElement operation, string material)
    {
        var points = operation.GetProperty("vertices").EnumerateArray().Select(PointFields.Vector).ToArray();
        if (points.Length is < 3 or > 4 || points.Distinct().Count() != points.Length ||
            points.Any(p => !(MathF.Abs(p.X) <= 32768 && MathF.Abs(p.Y) <= 32768 && MathF.Abs(p.Z) <= 32768)))
            throw Invalid("需要 3 或 4 个互异、在 ±32768 单位内的顶点。");
        var vertices = points.Select(p => p - points[0]).ToArray();
        if (vertices.Where((p, i) => p + points[0] != points[i]).Any())
            throw Invalid("换算到网格局部坐标后，顶点无法精确恢复。");
        var cross = Vector3.Cross(vertices[1], vertices[2]);
        if (cross.Length() < 0.015625f) throw Invalid("前三个顶点共线或面积过小。");
        var normal = Vector3.Normalize(cross);
        if (vertices.Any(v => MathF.Abs(Vector3.Dot(v, normal)) > 1f / 1024))
            throw Invalid("顶点不共面。");
        for (int i = 0; i < vertices.Length; i++)
        {
            var edge = vertices[(i + 1) % vertices.Length] - vertices[i];
            var next = vertices[(i + 2) % vertices.Length] - vertices[(i + 1) % vertices.Length];
            if (edge.Length() < 0.125f || Vector3.Dot(Vector3.Cross(edge, next), normal) < 0.015625f)
                throw Invalid("面有过短的边、共线角、自交或凹角；请按同一方向排列凸多边形。");
        }
        if (BoxGeometry.TexturePixels(material) == 0)
            throw new QueryException("MATERIAL_NOT_SUPPORTED", "独立面只支持已知贴图尺寸的两种开发材质。");
        return new(points[0], vertices, normal, material);
    }

    internal Element Create(MapDocument doc, MeshIdentity identity, int seed)
        => BoxGeometry.CreateFromMeshTemplate(doc, identity, Origin, Material, seed, new QAngle(), WriteMeshData);

    internal FacePreview Preview => new(Vertices.Select(p => LayoutEdits.Vector(p + Origin)).ToArray(),
        LayoutEdits.Vector(Normal), Vertices.Length, Material);

    private void WriteMeshData(Element data)
    {
        int count = Vertices.Length;
        ClosedMeshTopology.Write(data, Vertices, [Enumerable.Range(0, count).ToArray()], openFace: true);
        var u = Vector3.Normalize(Vertices[1] - Vertices[0]);
        var v = Vector3.Cross(u, Normal);
        void Stream<T>(string domain, string name, IEnumerable<T> values) => ClosedMeshTopology.Stream(data, domain, name, values);
        Stream("faceVertexData", "texcoord:0", Vertices.Select(p =>
            new Vector2(Vector3.Dot(p, u), Vector3.Dot(p, v)) / BoxGeometry.TileSize).Concat(Enumerable.Repeat(Vector2.Zero, count)));
        Stream("faceVertexData", "normal:0", Enumerable.Repeat(Normal, count).Concat(Enumerable.Repeat(Vector3.Zero, count)));
        Stream("faceVertexData", "tangent:0", Enumerable.Repeat(new Vector4(u, -1), count).Concat(Enumerable.Repeat(Vector4.Zero, count)));
        Stream("faceVertexData", "PerVertexLighting:0", Enumerable.Repeat(new Vector4(1, 1, 1, 0), 2 * count));
        Stream("faceData", "textureScale:0", new[] { new Vector2(BoxGeometry.TileSize / BoxGeometry.TexturePixels(Material)) });
        Stream("faceData", "textureAxisU:0", new[] { new Vector4(u, 0) });
        Stream("faceData", "textureAxisV:0", new[] { new Vector4(v, 0) });
        foreach (var name in new[] { "materialindex:0", "flags:0", "lightmapScaleBias:0" })
            Stream("faceData", name, new[] { 0 });
    }

    private static QueryException Invalid(string message) => new("INVALID_FACE", message);
}
