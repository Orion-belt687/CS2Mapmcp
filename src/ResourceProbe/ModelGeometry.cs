using System.Buffers.Binary;
using System.Numerics;
using ValveResourceFormat.Blocks;
using ValveResourceFormat.ResourceTypes;

internal static class ModelGeometry
{
    private sealed record MeshData(float[][] Positions, int[] TriangleIndices);

    internal static object Read(Model model)
    {
        var meshes = new List<MeshData>();
        int totalVertices = 0;
        foreach (var (mesh, _, _, lodMask) in model.GetEmbeddedMeshesAndLoD())
        {
            if ((lodMask & 1) == 0) continue;
            var buffers = mesh.VBIB;
            if (buffers.VertexBuffers.Count != 1 || buffers.IndexBuffers.Count != 1)
                throw new InvalidDataException("接口探针仅处理单顶点缓冲和单索引缓冲的 LOD0 网格，避免误配缓冲区。");
            var vb = buffers.VertexBuffers[0];
            var field = vb.InputLayoutFields.SingleOrDefault(field => field.SemanticName == "POSITION" && field.SemanticIndex == 0);
            if (field.SemanticName is null) throw new InvalidDataException("No POSITION stream.");
            var points = VBIB.GetVector3AttributeArray(vb, field);
            totalVertices += points.Length;
            if (totalVertices > 40000 || points.Any(p => !float.IsFinite(p.X) || !float.IsFinite(p.Y) || !float.IsFinite(p.Z)))
                throw new InvalidDataException("POSITION stream exceeds probe bounds.");
            var ib = buffers.IndexBuffers[0];
            if (ib.ElementCount % 3 != 0 || ib.ElementCount > 180000 || ib.ElementSizeInBytes is not (2 or 4))
                throw new InvalidDataException("Expected a bounded triangle-list index buffer.");
            var indices = new int[ib.ElementCount];
            for (var index = 0; index < indices.Length; index++)
            {
                var bytes = ib.Data.AsSpan(index * (int)ib.ElementSizeInBytes, (int)ib.ElementSizeInBytes);
                indices[index] = bytes.Length == 2 ? BinaryPrimitives.ReadUInt16LittleEndian(bytes) : BinaryPrimitives.ReadInt32LittleEndian(bytes);
                if (indices[index] < 0 || indices[index] >= points.Length) throw new InvalidDataException("Index is outside POSITION stream.");
            }
            meshes.Add(new(points.Select(Vector).ToArray(), indices));
        }
        if (meshes.Count == 0) throw new InvalidDataException("No embedded LOD0 render meshes.");
        return new { meshes };
    }

    private static float[] Vector(Vector3 vector) => [vector.X, vector.Y, vector.Z];
}
