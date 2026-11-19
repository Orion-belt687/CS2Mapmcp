using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record MeshFace(int Id, int DataIndex, Vector3[] Vertices, Vector3 Normal, int[] Corners, string Material, Vector2[] Uv);

// Read-only evidence. Face IDs are valid only for this snapshot and topology.
internal static class MeshInspection
{
    private static object? Field(Element e, string key) => e.TryGetValue(key, out var value) ? value : null;
    internal static object Read(MapDocument doc, JsonElement input)
    {
        if (input.GetProperty("snapshotId").GetString() != doc.FileHash)
            throw new QueryException("MAP_CHANGED", "地图快照已变化，请重新查询。");
        var id = input.GetProperty("meshId").GetGuid();
        var mesh = doc.Data.AllElements.SingleOrDefault(e => !e.Stub && e.ID == id && e.ClassName == "CMapMesh")
            ?? throw new QueryException("MESH_NOT_FOUND", "找不到指定 CMapMesh。");
        return ReadMesh(doc, mesh, out _, allowOpen: true);
    }

    internal static object ReadMesh(MapDocument doc, Element mesh, out IReadOnlyList<MeshFace> decoded, bool allowOpen = false)
        => ReadMesh(doc, mesh, out decoded, out _, allowOpen);

    internal static object ReadMesh(MapDocument doc, Element mesh, out IReadOnlyList<MeshFace> decoded,
        out string topologyHash, bool allowOpen = false)
    {
        var id = mesh.ID;
        if (Field(mesh, "meshData") is not Element data || data.Stub || data.ClassName != "CDmePolygonMesh")
            throw new QueryException("MESH_NOT_SUPPORTED", "需要 CDmePolygonMesh 数据。");
        int[] Indices(string key) => Field(data, key) is IEnumerable<int> values ? values.ToArray()
            : throw new QueryException("MESH_NOT_SUPPORTED", $"缺少索引 {key}。");
        Element[] Streams(string domain) => Field(data, domain) is Element container && !container.Stub &&
            Field(container, "streams") is IEnumerable<Element> streams ? streams.Where(s => s is { Stub: false }).ToArray()
            : throw new QueryException("MESH_NOT_SUPPORTED", $"缺少数据域 {domain}。");
        T[] Values<T>(string domain, string name) => Streams(domain).SingleOrDefault(s => s.Name == name) is Element stream &&
            Field(stream, "data") is IEnumerable<T> values ? values.ToArray()
            : throw new QueryException("MESH_NOT_SUPPORTED", $"缺少数据流 {domain}.{name}。");
        var vertices = Values<Vector3>("vertexData", "position:0");
        var starts = Indices("faceEdgeIndices"); var next = Indices("edgeNextIndices");
        if (vertices.Length > 256 || starts.Length > 128 || next.Length > 2048)
            throw new QueryException("MESH_INSPECTION_LIMIT", "只读样本上限：256 顶点、128 面、2048 半边。");
        var topology = new[] { "vertexEdgeIndices", "vertexDataIndices", "edgeVertexIndices", "edgeOppositeIndices",
            "edgeNextIndices", "edgeFaceIndices", "edgeDataIndices", "edgeVertexDataIndices", "faceEdgeIndices", "faceDataIndices" }
            .ToDictionary(key => key, Indices);
        var previous = Enumerable.Repeat(-1, next.Length).ToArray();
        for (int i = 0; i < next.Length; i++)
        {
            if (next[i] < 0 || next[i] >= next.Length || previous[next[i]] != -1)
                throw new QueryException("MESH_NOT_SUPPORTED", "半边 next 索引不是双射。");
            previous[next[i]] = i;
        }
        var materialNames = (Field(data, "materials") as IEnumerable<string>)?.ToArray() ?? [];
        var uv = Values<Vector2>("faceVertexData", "texcoord:0");
        var materials = Values<int>("faceData", "materialindex:0");
        if (uv.Length > 2048 || materials.Length > 128) throw new QueryException("MESH_INSPECTION_LIMIT", "面角数据超过样本上限。");
        if (vertices.Any(v => !float.IsFinite(v.X) || !float.IsFinite(v.Y) || !float.IsFinite(v.Z)) ||
            uv.Any(v => !float.IsFinite(v.X) || !float.IsFinite(v.Y)))
            throw new QueryException("MESH_NOT_SUPPORTED", "位置或 UV 含非有限值。");
        foreach (var domain in new[] { "vertexData", "faceVertexData", "edgeData", "faceData" })
            foreach (var stream in Streams(domain))
                if (Field(stream, "data") is System.Collections.ICollection values && values.Count > 2048)
                    throw new QueryException("MESH_INSPECTION_LIMIT", "原始数据流超过 2048 项。");
        var diagnostics = new List<string>();
        float[] V(Vector3 p) => [p.X, p.Y, p.Z];
        float[] U(Vector2 p) => [p.X, p.Y];
        int At(string key, int index)
        {
            var array = topology[key];
            if (index < 0 || index >= array.Length) throw new QueryException("MESH_NOT_SUPPORTED", $"索引越界：{key}[{index}]。");
            return array[index];
        }
        var faces = new List<object>(); var decodedFaces = new List<MeshFace>(); var visited = new HashSet<int>();
        var subdivisionLevels = Field(data, "subdivisionData") is Element subdivision
            ? subdivision.GetArray<int>("subdivisionLevels") : null;
        for (int f = 0; f < starts.Length; f++)
        {
            var edges = new List<int>(); var positions = new List<int>(); var corners = new List<int>();
            var edge = starts[f];
            do
            {
                if (edge < 0 || edge >= next.Length || !visited.Add(edge))
                    throw new QueryException("MESH_NOT_SUPPORTED", "面环未闭合或半边重复。");
                if (At("edgeFaceIndices", edge) != f) throw new QueryException("MESH_NOT_SUPPORTED", "半边所属面不一致。");
                var vertex = At("vertexDataIndices", At("edgeVertexIndices", edge));
                var corner = At("edgeVertexDataIndices", edge);
                if (vertex < 0 || vertex >= vertices.Length || corner < 0 || corner >= uv.Length)
                    throw new QueryException("MESH_NOT_SUPPORTED", "位置或面角数据索引越界。");
                var opposite = At("edgeOppositeIndices", edge);
                if (opposite < 0 || opposite >= next.Length || At("edgeOppositeIndices", opposite) != edge ||
                    At("edgeVertexIndices", opposite) != At("edgeVertexIndices", previous[edge]) ||
                    At("edgeVertexIndices", previous[opposite]) != At("edgeVertexIndices", edge))
                    throw new QueryException("MESH_NOT_SUPPORTED", "不是已识别的闭合双向半边网格。");
                edges.Add(edge); positions.Add(vertex); corners.Add(corner); edge = next[edge];
            } while (edge != starts[f]);
            if (edges.Count < 3) throw new QueryException("MESH_NOT_SUPPORTED", "面少于三个角。");
            var normal = Vector3.Zero;
            for (int j = 0; j < positions.Count; j++) normal += Vector3.Cross(vertices[positions[j]], vertices[positions[(j + 1) % positions.Count]]);
            if (!float.IsFinite(normal.LengthSquared()) || normal.LengthSquared() < 1e-10f)
                throw new QueryException("MESH_NOT_SUPPORTED", "非有限值或退化面。");
            normal = Vector3.Normalize(normal);
            if (positions.Any(p => MathF.Abs(Vector3.Dot(vertices[p] - vertices[positions[0]], normal)) > 0.01f)) diagnostics.Add($"面 {f} 非平面。");
            int fd = At("faceDataIndices", f);
            if (fd < 0 || fd >= materials.Length || materials[fd] < 0 || materials[fd] >= materialNames.Length)
                throw new QueryException("MESH_NOT_SUPPORTED", "面材质索引越界。");
            faces.Add(new { faceId = f, faceDataIndex = fd, edges, vertexDataIndices = positions, cornerIndices = corners,
                vertices = positions.Select(p => V(vertices[p])), normal = V(normal), materialIndex = materials[fd],
                material = materialNames[materials[fd]], uv = corners.Select(c => U(uv[c])),
                subdivisionLevels = subdivisionLevels?.Count == uv.Length
                    ? corners.Select(c => subdivisionLevels[c]).ToArray() : null });
            decodedFaces.Add(new(f, fd, positions.Select(p => vertices[p]).ToArray(), normal, corners.ToArray(),
                materialNames[materials[fd]], corners.Select(c => uv[c]).ToArray()));
        }
        var boundary = Enumerable.Range(0, next.Length).Where(e => !visited.Contains(e)).ToArray();
        if (boundary.Length != 0 && (!allowOpen || boundary.Any(e => At("edgeFaceIndices", e) != -1 ||
            At("edgeFaceIndices", next[e]) != -1 || !visited.Contains(At("edgeOppositeIndices", e)) ||
            At("edgeVertexIndices", e) != At("edgeVertexIndices", previous[At("edgeOppositeIndices", e)]) ||
            At("edgeVertexIndices", previous[e]) != At("edgeVertexIndices", At("edgeOppositeIndices", e)))))
            throw new QueryException("MESH_NOT_SUPPORTED", "存在未识别的边界半边。");
        decoded = decodedFaces;
        var streamEvidence = new[] { "vertexData", "faceVertexData", "edgeData", "faceData" }.SelectMany(domain =>
            Streams(domain).Select(s => new { domain, streamId = s.ID, name = s.Name,
                attributes = s.ToDictionary(a => a.Key, a => SemanticSnapshot.CanonicalValue(a.Value)) })).ToArray();
        topologyHash = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(topology)));
        return new { schemaVersion = 1, snapshotId = doc.FileHash, meshId = id, meshDataId = data.ID, topologyHash,
            coordinateSpace = "mesh_local", origin = Field(mesh, "origin") is Vector3 o ? V(o) : null,
            angles = Field(mesh, "angles") is QAngle a ? new[] { a.Pitch, a.Yaw, a.Roll } : null,
            scales = Field(mesh, "scales") is Vector3 scale ? V(scale) : null,
            parentIds = doc.Data.AllElements.Where(e => !e.Stub && Field(e, "children") is IEnumerable<Element> children && children.Any(c => c?.ID == id)).Select(e => e.ID),
            vertices = vertices.Select(V), topology, materials = materialNames, faces, streams = streamEvidence, diagnostics,
            closed = boundary.Length == 0, boundaryHalfEdgeCount = boundary.Length,
            limitations = new[] { "静态半边结构读取不能证明 Hammer 兼容或游戏碰撞。", "法线按面环计算；未知字段以原始类型和值返回，浮点原始证据使用 IEEE754 十六进制。", "坐标为网格局部值；组和实例世界摆放使用空间查询。" } };
    }
}
