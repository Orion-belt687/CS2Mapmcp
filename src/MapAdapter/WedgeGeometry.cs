using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record WedgeBounds(float[] Min, float[] Max);
internal sealed record WedgePreview(Guid MeshId, float[] Foot, float[] Top, WedgeBounds Bounds,
    int VertexCount, int FaceCount, int HalfEdgeCount, string Material);

internal sealed record WedgeGeometry(Vector3 Origin, QAngle Angles, Vector3[] Vertices, string Material)
{
    // Outward rings: bottom, high end, slope, then the two triangular sides.
    private static readonly int[][] Rings = [[0,1,3,2], [2,3,5,4], [0,4,5,1], [0,2,4], [1,5,3]];
    private sealed record HalfEdge(int From, int To, int Face, int Corner, int NextCorner);

    internal static WedgeGeometry Parse(JsonElement operation, string material)
    {
        float Dimension(string name)
        {
            var value = operation.GetProperty(name).GetDouble();
            if (!double.IsFinite(value) || value is < 0.125 or > 32768)
                throw new QueryException("INVALID_SIZE", "楔体长、宽和高差须在 0.125–32768 单位内。");
            return (float)value;
        }
        var length = Dimension("length");
        var halfWidth = Dimension("width") / 2;
        var rise = Dimension("rise");
        var yaw = operation.GetProperty("yaw").GetDouble();
        if (!double.IsFinite(yaw) || yaw is < -180 or > 180)
            throw new QueryException("INVALID_ARGUMENT", "楔体 yaw 须在 -180 到 180 度之间。");
        if (BoxGeometry.TexturePixels(material) == 0)
            throw new QueryException("MATERIAL_NOT_SUPPORTED", "楔体只支持已知贴图尺寸的两种开发材质。");
        return new(PointFields.Vector(operation.GetProperty("origin")), new QAngle { Yaw = (float)yaw },
            [new(0,-halfWidth,0), new(0,halfWidth,0), new(length,-halfWidth,0), new(length,halfWidth,0),
             new(length,-halfWidth,rise), new(length,halfWidth,rise)], material);
    }

    internal Element Create(MapDocument doc, MeshIdentity identity, int seed)
        => BoxGeometry.CreateFromMeshTemplate(doc, identity, Origin, Material, seed, Angles, WriteMeshData);

    internal WedgePreview Preview(Element mesh)
    {
        var matrix = SpatialQuery.Transform(mesh)!.Value;
        var points = Vertices.Select(v => Vector3.Transform(v, matrix)).ToArray();
        if (points.Any(p => !float.IsFinite(p.X) || !float.IsFinite(p.Y) || !float.IsFinite(p.Z) ||
            MathF.Max(MathF.Abs(p.X), MathF.Max(MathF.Abs(p.Y), MathF.Abs(p.Z))) > 32768) ||
            points.Distinct().Count() != Vertices.Length)
            throw new QueryException("INVALID_SIZE", "楔体角点须在 ±32768 单位内且保持各自独立。");
        var min = points.Aggregate(Vector3.Min);
        var max = points.Aggregate(Vector3.Max);
        return new(mesh.ID, LayoutEdits.Vector(matrix.Translation), LayoutEdits.Vector(Vector3.Transform(
            new Vector3(Vertices[4].X, 0, Vertices[4].Z), matrix)),
            new(LayoutEdits.Vector(min), LayoutEdits.Vector(max)), Vertices.Length, Rings.Length, Rings.Sum(r => r.Length), Material);
    }

    private void WriteMeshData(Element data)
    {
        var edges = new List<HalfEdge>();
        var faceCorners = new int[Rings.Length];
        var uv = new List<Vector2>();
        var normals = new List<Vector3>();
        var tangents = new List<Vector4>();
        var axesU = new List<Vector4>();
        var axesV = new List<Vector4>();
        for (int face = 0; face < Rings.Length; face++)
        {
            var ring = Rings[face];
            int start = edges.Count;
            faceCorners[face] = start;
            var u = Vector3.Normalize(Vertices[ring[1]] - Vertices[ring[0]]);
            var normal = Vector3.Normalize(Vector3.Cross(u, Vertices[ring[2]] - Vertices[ring[0]]));
            var v = Vector3.Cross(u, normal);
            axesU.Add(new(u, 0)); axesV.Add(new(v, 0));
            for (int i = 0; i < ring.Length; i++)
            {
                // The stored vertex belongs to the end of each directed half-edge.
                var vertex = Vertices[ring[i]];
                edges.Add(new(ring[(i + ring.Length - 1) % ring.Length], ring[i], face, start + i,
                    start + (i + 1) % ring.Length));
                uv.Add(new Vector2(Vector3.Dot(vertex, u), Vector3.Dot(vertex, v)) / BoxGeometry.TileSize);
                normals.Add(normal);
                tangents.Add(new(u, -1));
            }
        }

        // Like the box sample, store each opposing pair consecutively with one shared edge-data slot.
        var edgeByDirection = edges.ToDictionary(e => (e.From, e.To));
        var ordered = new List<HalfEdge>();
        var seen = new HashSet<int>();
        foreach (var e in edges)
        {
            if (!seen.Add(e.Corner)) continue;
            var opposite = edgeByDirection[(e.To, e.From)];
            seen.Add(opposite.Corner);
            ordered.Add(e); ordered.Add(opposite);
        }
        var indexByCorner = ordered.Select((e, i) => (e.Corner, i)).ToDictionary(e => e.Corner, e => e.i);
        var edgeCount = ordered.Count;
        void Indices(string key, IEnumerable<int> values) => Replace(data.GetArray<int>(key)!, values);
        Indices("vertexEdgeIndices", Enumerable.Range(0, Vertices.Length).Select(v => ordered.FindIndex(e => e.From == v)));
        Indices("vertexDataIndices", Enumerable.Range(0, Vertices.Length));
        Indices("edgeVertexIndices", ordered.Select(e => e.To));
        Indices("edgeOppositeIndices", Enumerable.Range(0, edgeCount).Select(i => i ^ 1));
        Indices("edgeNextIndices", ordered.Select(e => indexByCorner[e.NextCorner]));
        Indices("edgeFaceIndices", ordered.Select(e => e.Face));
        Indices("edgeDataIndices", Enumerable.Range(0, edgeCount).Select(i => i / 2));
        Indices("edgeVertexDataIndices", ordered.Select(e => e.Corner));
        Indices("faceEdgeIndices", faceCorners.Select(c => indexByCorner[c]));
        Indices("faceDataIndices", Enumerable.Range(0, Rings.Length));

        void Size(string domain, int size) => ((Element)data[domain]!)["size"] = size;
        void Stream<T>(string domain, string name, IEnumerable<T> values) => Replace(BoxGeometry.Stream<T>(data, domain, name), values);
        Size("vertexData", Vertices.Length);
        Stream("vertexData", "position:0", Vertices);
        Size("faceVertexData", edgeCount);
        Stream("faceVertexData", "texcoord:0", uv);
        Stream("faceVertexData", "normal:0", normals);
        Stream("faceVertexData", "tangent:0", tangents);
        Stream("faceVertexData", "PerVertexLighting:0", Enumerable.Repeat(new Vector4(1, 1, 1, 0), edgeCount));
        Size("edgeData", edgeCount / 2);
        Stream("edgeData", "flags:0", Enumerable.Repeat(0, edgeCount / 2));
        Size("faceData", Rings.Length);
        Stream("faceData", "textureAxisU:0", axesU);
        Stream("faceData", "textureAxisV:0", axesV);
        Stream("faceData", "textureScale:0", Enumerable.Repeat(new Vector2(BoxGeometry.TileSize / BoxGeometry.TexturePixels(Material)), Rings.Length));
        foreach (var name in new[] { "materialindex:0", "flags:0", "lightmapScaleBias:0" })
            Stream("faceData", name, Enumerable.Repeat(0, Rings.Length));
        Replace(((Element)data["subdivisionData"]!).GetArray<int>("subdivisionLevels")!, Enumerable.Repeat(0, edgeCount));
    }

    private static void Replace<T>(IList<T> target, IEnumerable<T> values)
    {
        target.Clear();
        foreach (var value in values) target.Add(value);
    }
}
