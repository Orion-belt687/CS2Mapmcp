using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class MirrorMeshes
{
    internal sealed record Prepared(MeshContact.Solid Source, Vector3 Origin, MeshContact.Patch[] Patches, Vector3[] Points, int ThroughHoles);
    private static QueryException Invalid(string message) => new("MIRROR_NOT_SUPPORTED", message);

    internal static Prepared[] Prepare(MapDocument doc, Element[] roots, IList<Element> world, JsonElement op)
    {
        if (roots.Length > 8 || roots.Any(r => r.ClassName != "CMapMesh")) throw Invalid("选择 1–8 个 world 直属静态网格。");
        var hashes = op.GetProperty("topologyHashes").EnumerateArray().Select(v => v.GetString()).ToArray();
        if (hashes.Length != roots.Length) throw Invalid("每个网格需要一个对应拓扑哈希。");
        var plane = op.GetProperty("plane");
        var axis = plane.GetProperty("axis").GetString() switch
        {
            "x" => Vector3.UnitX, "y" => Vector3.UnitY, "z" => Vector3.UnitZ,
            _ => throw Invalid("镜像轴无效。")
        };
        float offset = plane.GetProperty("offset").GetSingle();
        Vector3 Direction(Vector3 v) => v - 2 * Vector3.Dot(v, axis) * axis;
        Vector3 Point(Vector3 v) => Direction(v) + 2 * offset * axis;
        Vector4 Texture(Vector4 v, bool tangent) => new(Direction(new(v.X, v.Y, v.Z)), tangent ? -v.W : v.W);
        var occupied = world.Where(e => e.ClassName == "CMapMesh" && !e.Stub)
            .Select(e => SpatialQuery.Transform(e) is Matrix4x4 pose ? SpatialQuery.MeshBounds(e, pose) : null)
            .OfType<SpatialQuery.Box>().ToList();
        using var template = BoxGeometry.LoadMeshTemplate();
        var results = new List<Prepared>();
        for (int i = 0; i < roots.Length; i++)
        {
            var src = MeshContact.ReadSolid(doc, roots[i], template.Root!, allowGeneral: true);
            if (!string.Equals(src.TopologyHash, hashes[i], StringComparison.OrdinalIgnoreCase))
                throw new QueryException("MESH_TOPOLOGY_CHANGED", "源网格拓扑已变化。");
            var origin = Point(src.Origin);
            var points = src.Points.Select(Point).ToArray();
            if (points.Any(p => !(Math.Abs(p.X) <= 32768 && Math.Abs(p.Y) <= 32768 && Math.Abs(p.Z) <= 32768)))
                throw Invalid("镜像后的网格超出地图范围。");
            var box = new SpatialQuery.Box(points.Aggregate(Vector3.Min), points.Aggregate(Vector3.Max));
            if (occupied.Any(b => Overlaps(b, box))) throw Invalid("镜像后的包围盒与现有世界网格或同批镜像重叠。");
            occupied.Add(box);
            var patches = src.Faces.Select(face =>
            {
                var ring = face.Points.Reverse().Select(Point).ToArray();
                var surface = face with
                {
                    Origin = origin, Points = ring, AxisU = Texture(face.AxisU, false), AxisV = Texture(face.AxisV, false),
                    Normal = Direction(face.Normal), Tangent = Texture(face.Tangent, true),
                    Face = face.Face with { Normal = Direction(face.Face.Normal), Uv = face.Face.Uv.Reverse().ToArray() }
                };
                return new MeshContact.Patch(surface, ring);
            }).ToArray();
            int euler = src.Points.Length - src.Data.GetArray<int>("edgeNextIndices")!.Count / 2 + src.Faces.Length;
            if (euler > 2 || euler % 2 != 0 || MeshContact.Volume(src.Faces.Select(f => f.Points), src.Origin) <= 0)
                throw Invalid("镜像需要有效的闭合朝外壳体。");
            results.Add(new(src, origin, patches, points, (2 - euler) / 2));
        }
        return results.ToArray();
    }

    internal static object Write(MapDocument doc, Element copy, Prepared mirror)
    {
        copy["origin"] = mirror.Origin;
        var solid = mirror.Source with { Mesh = copy, Data = (Element)copy["meshData"]!, Origin = mirror.Origin };
        var shell = MeshContact.WritePatches(doc, solid, mirror.Patches, preserveMaterialSlots: true,
            orderedPoints: mirror.Points, throughHoles: mirror.ThroughHoles);
        return new { sourceId = mirror.Source.Mesh.ID, objectId = copy.ID, shell.vertexCount, shell.faceCount,
            bounds = new { min = LayoutEdits.Vector(shell.bounds.Min), max = LayoutEdits.Vector(shell.bounds.Max) } };
    }

    private static bool Overlaps(SpatialQuery.Box a, SpatialQuery.Box b)
    {
        var delta = Vector3.Min(a.Max, b.Max) - Vector3.Max(a.Min, b.Min);
        return delta.X > 0.001f && delta.Y > 0.001f && delta.Z > 0.001f;
    }
}
