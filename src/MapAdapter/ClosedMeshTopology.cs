using System.Numerics;
using Datamodel;

namespace Cs2MapAdapter;

internal static class ClosedMeshTopology
{
    internal static readonly string[] IndexFields = ["vertexEdgeIndices", "vertexDataIndices", "edgeVertexIndices",
        "edgeOppositeIndices", "edgeNextIndices", "edgeFaceIndices", "edgeDataIndices", "edgeVertexDataIndices", "faceEdgeIndices", "faceDataIndices"];
    private sealed record HalfEdge(int From, int To, int Face, int Corner, int NextCorner);

    internal static void Write(Element data, IReadOnlyList<Vector3> vertices, IReadOnlyList<int[]> rings,
        bool openFace = false, int throughHoles = 0)
    {
        var edges = new List<HalfEdge>();
        var faceCorners = new List<int>();
        void AddRing(int[] ring, int face)
        {
            int start = edges.Count;
            for (int i = 0; i < ring.Length; i++)
                edges.Add(new(ring[(i + ring.Length - 1) % ring.Length], ring[i], face, start + i,
                    start + (i + 1) % ring.Length));
            if (face >= 0) faceCorners.Add(start);
        }
        foreach (var ring in rings) AddRing(ring, faceCorners.Count);
        // A single real polygon has a reverse boundary ring, marked with face index -1 in Hammer.
        if (openFace) AddRing(rings.Single().Reverse().ToArray(), -1);

        // Store each opposing pair consecutively with one shared edge-data slot.
        var byDirection = new Dictionary<(int, int), HalfEdge>();
        foreach (var edge in edges)
            if (edge.From == edge.To || !byDirection.TryAdd((edge.From, edge.To), edge))
                throw Invalid("发现零长边或重复的有向边。");
        var ordered = new List<HalfEdge>();
        var seen = new HashSet<int>();
        foreach (var edge in edges)
        {
            if (!seen.Add(edge.Corner)) continue;
            if (!byDirection.TryGetValue((edge.To, edge.From), out var opposite) || opposite.Face == edge.Face)
                throw Invalid("存在没有反向相邻面的边。");
            seen.Add(opposite.Corner);
            ordered.Add(edge);
            ordered.Add(opposite);
        }
        var indexByCorner = ordered.Select((edge, index) => (edge.Corner, index)).ToDictionary(item => item.Corner, item => item.index);
        var next = ordered.Select(edge => indexByCorner[edge.NextCorner]).ToArray();
        // Each vertex must have one connected fan. Paired edges alone permit pinched vertices.
        var vertexEdges = new int[vertices.Count];
        foreach (var vertex in Enumerable.Range(0, vertices.Count))
        {
            var incident = Enumerable.Range(0, ordered.Count).Where(i => ordered[i].From == vertex).ToHashSet();
            if (incident.Count == 0) throw Invalid("存在没有关联面的顶点。");
            int first = incident.Min();
            vertexEdges[vertex] = first;
            int current = first;
            do
            {
                if (!incident.Remove(current)) throw Invalid("顶点的相邻面不构成一个闭合环。");
                current = next[current ^ 1];
            } while (current != first);
            if (incident.Count != 0) throw Invalid("顶点存在多个独立的面环。");
        }
        var count = ordered.Count;
        var connected = new HashSet<int> { 0 };
        var stack = new Stack<int>();
        stack.Push(0);
        while (stack.TryPop(out var edge))
            foreach (var neighbor in new[] { next[edge], edge ^ 1 })
                if (connected.Add(neighbor)) stack.Push(neighbor);
        if (connected.Count != count || vertices.Count - count / 2 + rings.Count + (openFace ? 1 : 0) != 2 - 2 * throughHoles)
            throw Invalid("面环必须连通并满足该网格的边界结构。");

        void Indices(string name, IEnumerable<int> values) => Replace(data.GetArray<int>(name)!, values);
        Indices("vertexEdgeIndices", vertexEdges);
        Indices("vertexDataIndices", Enumerable.Range(0, vertices.Count));
        Indices("edgeVertexIndices", ordered.Select(edge => edge.To));
        Indices("edgeOppositeIndices", Enumerable.Range(0, count).Select(i => i ^ 1));
        Indices("edgeNextIndices", next);
        Indices("edgeFaceIndices", ordered.Select(edge => edge.Face));
        Indices("edgeDataIndices", Enumerable.Range(0, count).Select(i => i / 2));
        Indices("edgeVertexDataIndices", ordered.Select(edge => edge.Corner));
        Indices("faceEdgeIndices", faceCorners.Select(corner => indexByCorner[corner]));
        Indices("faceDataIndices", Enumerable.Range(0, rings.Count));
        void Size(string domain, int size) => ((Element)data[domain]!)["size"] = size;
        Size("vertexData", vertices.Count);
        Size("faceVertexData", count);
        Size("edgeData", count / 2);
        Size("faceData", rings.Count);
        Stream(data, "vertexData", "position:0", vertices);
        Stream(data, "edgeData", "flags:0", Enumerable.Repeat(0, count / 2));
        Replace(((Element)data["subdivisionData"]!).GetArray<int>("subdivisionLevels")!, Enumerable.Repeat(0, count));
    }

    private static QueryException Invalid(string message) => new("JOIN_TOPOLOGY_INVALID", message);
    internal static void Stream<T>(Element data, string domain, string name, IEnumerable<T> values) =>
        Replace(BoxGeometry.Stream<T>(data, domain, name), values);

    internal static void Replace<T>(IList<T> target, IEnumerable<T> values)
    {
        target.Clear();
        foreach (var value in values) target.Add(value);
    }
}
