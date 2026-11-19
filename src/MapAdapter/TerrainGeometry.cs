using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class TerrainGeometry
{
    private const int Cells = 6;

    internal static object Sculpt(MapDocument doc, Element mesh, JsonElement operation)
    {
        using var template = BoxGeometry.LoadMeshTemplate();
        var solid = MeshContact.ReadSolid(doc, mesh, template.Root!);
        if (solid.TopologyHash != operation.GetProperty("topologyHash").GetString())
            throw new QueryException("MESH_TOPOLOGY_CHANGED", "地面拓扑已变化，请重新检查网格。");
        if (solid.Faces.Length != 6 || solid.Faces.Any(f => Vector3.Abs(f.Face.Normal) != Vector3.UnitX &&
            Vector3.Abs(f.Face.Normal) != Vector3.UnitY && Vector3.Abs(f.Face.Normal) != Vector3.UnitZ))
            throw Invalid("地面需要轴对齐的水平盒体。");
        var surface = solid.Faces.Single(f => f.Face.Normal == Vector3.UnitZ);
        int pixels = BoxGeometry.TexturePixels(surface.Face.Material);
        if (pixels == 0) throw Invalid("地面顶面需要纹理尺寸已知的开发材质。");

        float[] xy = operation.GetProperty("center").EnumerateArray().Select(c => c.GetSingle()).ToArray();
        float radius = operation.GetProperty("radius").GetSingle();
        float delta = operation.GetProperty("heightDelta").GetSingle();
        if (operation.GetProperty("coordinateSpace").GetString() != "local" || xy.Length != 2 ||
            xy.Any(v => !float.IsFinite(v) || Math.Abs(v) > 32768) || !float.IsFinite(radius) || radius is < 48 or > 512 ||
            !float.IsFinite(delta) || Math.Abs(delta) is < 1 or > 64 || Math.Abs(delta) > radius / 4)
            throw Invalid("中心、半径或高差超出支持范围。");
        var top = solid.Max.Z;
        var center = new Vector3(xy[0] + solid.Origin.X, xy[1] + solid.Origin.Y, top);
        if (center.X - radius < solid.Min.X + 1 || center.X + radius > solid.Max.X - 1 ||
            center.Y - radius < solid.Min.Y + 1 || center.Y + radius > solid.Max.Y - 1)
            throw Invalid("作用范围与地面四周外缘至少需要 1 个单位。");
        if (Math.Min(top, top + delta) < solid.Min.Z + 1)
            throw Invalid("坑底须比原盒体底面至少高 1 个单位。");
        if (new[] { solid.Min, solid.Max, center + new Vector3(0, 0, delta) }
            .Any(p => Math.Abs(p.X) > 32768 || Math.Abs(p.Y) > 32768 || Math.Abs(p.Z) > 32768))
            throw Invalid("生成范围超出 ±32768 Hammer 单位。");

        var grid = new Vector3[Cells + 1, Cells + 1];
        for (int y = 0; y <= Cells; y++)
            for (int x = 0; x <= Cells; x++)
            {
                double dx = (double)radius * (2 * x - Cells) / Cells;
                double dy = (double)radius * (2 * y - Cells) / Cells;
                double t = Math.Min(1, Math.Sqrt(dx * dx + dy * dy) / radius);
                // Snap new samples to stored local float coordinates before welding or projecting.
                var local = new Vector3((float)(xy[0] + dx), (float)(xy[1] + dy),
                    (float)((double)top - solid.Origin.Z + delta * (1 - t * t * (3 - 2 * t))));
                grid[x, y] = local + solid.Origin;
            }
        var patches = solid.Faces.Where(f => f != surface).Select(f => new MeshContact.Patch(f, f.Points)).ToList();
        float maxGrade = 0;
        void AddTriangle(Vector3 a, Vector3 b, Vector3 c)
        {
            var ring = new[] { a, b, c };
            var normal = Vector3.Normalize(Vector3.Cross(b - a, c - a));
            float grade = new Vector2(normal.X, normal.Y).Length() / normal.Z;
            if (normal.Z <= 0 || !float.IsFinite(grade) || grade > 0.5f)
                throw Invalid("生成三角面退化或实际坡比超过 0.5。");
            maxGrade = Math.Max(maxGrade, grade);
            var (u, v, scale) = MeshSurfaceEdits.EncodePreservedUv(ring, ring.Select(p => MeshContact.Uv(surface, p)).ToArray(), pixels);
            var tangent = new Vector3(u.X, u.Y, u.Z);
            var sign = Vector3.Dot(Vector3.Cross(normal, tangent), new(v.X, v.Y, v.Z)) < 0 ? -1 : 1;
            patches.Add(new(surface with { AxisU = u, AxisV = v, Scale = scale, Normal = normal,
                Tangent = new(tangent, sign) }, ring));
        }
        for (int y = 0; y < Cells; y++)
            for (int x = 0; x < Cells; x++)
            {
                var a = grid[x, y];
                var b = grid[x + 1, y];
                var c = grid[x + 1, y + 1];
                var d = grid[x, y + 1];
                if ((x + y) % 2 == 0)
                {
                    AddTriangle(a, b, c); AddTriangle(a, c, d);
                }
                else
                {
                    AddTriangle(a, b, d); AddTriangle(b, c, d);
                }
            }
        Vector3[] outer = [new(solid.Min.X, solid.Min.Y, top), new(solid.Max.X, solid.Min.Y, top),
            new(solid.Max.X, solid.Max.Y, top), new(solid.Min.X, solid.Max.Y, top)];
        var rim = Enumerable.Range(0, Cells + 1).ToArray();
        Vector3[][] inner = [rim.Select(x => grid[x, 0]).ToArray(), rim.Select(y => grid[Cells, y]).ToArray(),
            rim.Select(x => grid[Cells - x, Cells]).ToArray(), rim.Select(y => grid[0, Cells - y]).ToArray()];
        for (int i = 0; i < outer.Length; i++)
        {
            var ring = new[] { outer[i], outer[(i + 1) % outer.Length] }.Concat(inner[i].Reverse()).ToArray();
            var (u, v, scale) = MeshSurfaceEdits.EncodePreservedUv(ring, ring.Select(p => MeshContact.Uv(surface, p)).ToArray(), pixels);
            patches.Add(new(surface with { AxisU = u, AxisV = v, Scale = scale }, ring));
        }
        var shell = MeshContact.WritePatches(doc, solid, patches, preserveMaterialSlots: true);
        return new { meshId = mesh.ID, gridCells = Cells, radius, heightDelta = delta,
            center = LayoutEdits.Vector(grid[Cells / 2, Cells / 2]), originalTopZ = top, bottomZ = solid.Min.Z,
            maxGrade, shell.vertexCount, shell.faceCount,
            bounds = new { min = LayoutEdits.Vector(shell.bounds.Min), max = LayoutEdits.Vector(shell.bounds.Max) },
            material = surface.Face.Material, delivery = "candidate_only" };
    }

    private static QueryException Invalid(string message) => new("TERRAIN_NOT_SUPPORTED", message);
}
