namespace Cs2MapAdapter;

internal sealed record PatchPreview(int SchemaVersion, string SnapshotId, Guid EntityId,
    string ClassName, string CoordinateSpace, Guid[] ParentIds, float[] OldOrigin, float[] NewOrigin);
internal sealed record PatchCandidate(int SchemaVersion, string Status, string SourceSnapshotId,
    string CandidateSnapshotId, Guid EntityId, float[] Origin, bool SourceUnchanged,
    IReadOnlyList<FieldDifference> Changes, string Hammer, string Compile, string Gameplay);
