using System.Text.Json.Nodes;

namespace Cs2MapAdapter;

internal sealed record EntityView(Guid EntityId, string? ClassName, string? TargetName, float[]? Origin,
    float[]? Angles, string CoordinateSpace, Guid[] ParentIds);
internal sealed record SummaryResult(int SchemaVersion, string SnapshotId, MapHeader Header, int Bytes,
    int Elements, int EntityCount, Dictionary<string, int> EntityClasses, string[] Limitations);
internal sealed record FindResult(int SchemaVersion, string SnapshotId, int Total, EntityView[] Entities, string? NextCursor);
internal sealed record EntityResult(int SchemaVersion, string SnapshotId, EntityView Entity,
    Dictionary<string, JsonNode> Attributes, Dictionary<string, JsonNode> Properties, string[] Limitations);
internal sealed class QueryException(string code, string message) : Exception(message)
{
    internal string Code { get; } = code;
}
