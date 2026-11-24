using System.Globalization;
using System.Numerics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Datamodel;

namespace Cs2MapAdapter;

internal sealed record GeometryPlan(int SchemaVersion, string SnapshotId, JsonElement Operation, Guid Seed,
    Guid ParentId, Guid RootId, Guid[] MemberIds, int TargetMemberCount, Guid[] TargetMemberIds, Guid? OriginalInstanceId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WedgePreview[]? Wedges,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] StairPreview? Stairs,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] FacePreview? Face,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SmartPropPreview? SmartProp,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] CablePreview? Cable,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] object? Streetscape = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] RectSmartPropPreview? RectSmartProp = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PathSmartPropPreview? PathSmartProp = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PointSmartPropPreview? PointSmartProp = null);

internal static class WorldGeometry
{
    internal static bool Handles(string? type) => type is "create_world_box" or "create_world_wedge" or "create_world_face" or "create_mesh_group" or "create_stairs" or "place_instance";
    internal static HashSet<string> Materials(MapDocument doc)
    {
        var materials = new HashSet<string>(doc.SelectedMaterialHashes.Keys, StringComparer.Ordinal) { "materials/dev/reflectivity_30.vmat", "materials/dev/dev_measuregeneric01.vmat" };
        foreach (var mesh in doc.Data.AllElements.Where(e => !e.Stub && e.ClassName == "CDmePolygonMesh"))
            if (mesh.TryGetValue("materials", out var raw) && raw is IEnumerable<string> names)
                foreach (var name in names)
                    if (name is not null && Regex.IsMatch(name, @"\Amaterials/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\.vmat\z")) materials.Add(name);
        return materials;
    }
    internal static object Catalog(MapDocument doc)
    {
        var world = PointCreation.World(doc);
        var groups = world.GetArray<Element>("children")!.Where(e => e is { Stub: false, ClassName: "CMapGroup" })
            .Select(e => new { groupId = e.ID, name = e.Name, memberCount = e.GetArray<Element>("children")!.Count });
        return new { snapshotId = doc.FileHash, materials = Materials(doc).Order(StringComparer.Ordinal).ToArray(), groups = groups.ToArray() };
    }

    // Hammer stores a grouped mesh in map space. CMapInstance applies instance * inverse(target pivot).
    internal static Quaternion Rotation(QAngle a)
    {
        const double rad = Math.PI / 180;
        return Quaternion.CreateFromAxisAngle(Vector3.UnitZ, (float)(a.Yaw * rad)) *
            Quaternion.CreateFromAxisAngle(Vector3.UnitY, (float)(a.Pitch * rad)) *
            Quaternion.CreateFromAxisAngle(Vector3.UnitX, (float)(a.Roll * rad));
    }

    private static void PositionMember(Element mesh, Element group)
    {
        var parent = Rotation((QAngle)group["angles"]!);
        var origin = (Vector3)group["origin"]! + Vector3.Transform((Vector3)mesh["origin"]!, parent);
        if (!float.IsFinite(origin.X) || !float.IsFinite(origin.Y) || !float.IsFinite(origin.Z))
            throw new QueryException("INVALID_ARGUMENT", "组合件子网格的地图坐标超出范围。");
        mesh["origin"] = origin;
        var rotation = Quaternion.Normalize(parent * Rotation((QAngle)mesh["angles"]!));
        mesh["angles"] = Angles(rotation);
    }

    internal static QAngle Angles(Quaternion rotation)
    {
        var forward = Vector3.Transform(Vector3.UnitX, rotation);
        var left = Vector3.Transform(Vector3.UnitY, rotation);
        var up = Vector3.Transform(Vector3.UnitZ, rotation);
        float xy = MathF.Sqrt(forward.X * forward.X + forward.Y * forward.Y);
        const float deg = 180 / MathF.PI;
        return new QAngle {
            Pitch = MathF.Atan2(-forward.Z, xy) * deg,
            Yaw = (xy > 1e-5f ? MathF.Atan2(forward.Y, forward.X) : MathF.Atan2(-left.X, left.Y)) * deg,
            Roll = xy > 1e-5f ? MathF.Atan2(left.Z, up.Z) * deg : 0
        };
    }

    // One seed reproduces all planned UUIDs and referenceIDs on the frozen baseline, including during apply.
    internal static (GeometryPlan Plan, List<Guid> Added) Build(MapDocument doc, JsonElement input, Guid seed)
    {
        ConnectionEdits.ValidateDocument(doc, input);
        var op = input.GetProperty("operation").Clone();
        var space = op.GetProperty("type").GetString() == "create_world_cable" ? "world" : "local";
        if (op.GetProperty("coordinateSpace").GetString() != space) throw new QueryException("INVALID_ARGUMENT", $"坐标空间须为 {space}。");
        var world = PointCreation.World(doc);
        var materials = Materials(doc);
        var used = doc.Data.AllElements.Select(e => e.ID).Append(doc.Data.PrefixElementId).ToHashSet();
        var references = PointCreation.ReservedReferences(doc);
        var added = new List<Guid>();
        int serial = 0;
        long nextNode = PointCreation.NextNodeId(doc);
        byte[] NextBytes() => SHA256.HashData(Encoding.ASCII.GetBytes(FormattableString.Invariant($"{seed:N}/{serial++}")));
        Guid Id()
        {
            Guid id;
            do id = new Guid(NextBytes().AsSpan(0,16)); while (!used.Add(id));
            added.Add(id);
            return id;
        }
        int Node() => nextNode <= int.MaxValue ? (int)nextNode++ : throw new QueryException("ID_EXHAUSTED", "没有可用 nodeID。");
        ulong Reference()
        {
            ulong id;
            do id = System.Buffers.Binary.BinaryPrimitives.ReadUInt64LittleEndian(NextBytes()); while (!references.Add(id));
            return id;
        }
        var wedges = new List<WedgePreview>();
        string Material(JsonElement part)
        {
            var material = part.GetProperty("material").GetString();
            if (material is null || !materials.Contains(material)) throw new QueryException("MATERIAL_NOT_FOUND", "请从 map_geometry_catalog 选择材质。");
            return material;
        }
        MeshIdentity AllocateMesh() => new(Enumerable.Range(0, BoxGeometry.ElementCount).Select(_ => Id()).ToArray(),
                Node(), Reference().ToString(CultureInfo.InvariantCulture));
        Element Mesh(JsonElement part, bool isWedge, Element? group = null)
        {
            var material = Material(part);
            var identity = AllocateMesh();
            var wedge = isWedge ? WedgeGeometry.Parse(part, material) : null;
            var mesh = wedge is not null ? wedge.Create(doc, identity, serial) :
                BoxGeometry.Create(doc, identity, part, material, serial,
                    part.TryGetProperty("angles", out var angles) ? PointFields.Angles(angles) : new QAngle());
            if (group is not null) PositionMember(mesh, group);
            if (wedge is not null) wedges.Add(wedge.Preview(mesh));
            return mesh;
        }
        Element NewNode(string cls, Vector3? origin = null, QAngle? rotation = null)
        {
            var e = new Element(doc.Data, "", Id(), cls);
            e["nodeID"] = Node(); e["referenceID"] = Reference();
            e["children"] = new ElementArray();
            e["variableTargetKeys"] = new StringArray(); e["variableNames"] = new StringArray();
            e["origin"] = origin ?? PointFields.Vector(op.GetProperty("origin"));
            e["angles"] = rotation ?? (op.TryGetProperty("angles", out var angles) ? PointFields.Angles(angles) : new QAngle());
            e["scales"] = Vector3.One; e["transformLocked"] = false;
            e["force_hidden"] = false; e["editorOnly"] = false; e["customVisGroup"] = ""; e["randomSeed"] = serial;
            var pin = new Element(doc.Data, "transformPin", Id(), "DmElement");
            pin["referenceName"] = ""; pin["targetReferenceID"] = 0UL; pin["offsetOrigin"] = Vector3.Zero;
            pin["offsetAngles"] = new QAngle(); pin["pinAngles"] = true; pin["twoWay"] = false;
            e["transformPin"] = pin;
            return e;
        }
        Element NativeProp(string model, Vector3 origin, QAngle angles, Vector3 scale, bool solid)
        {
            var prop = NewNode("CMapEntity", origin, angles);
            prop["scales"] = scale;
            var properties = Streetscape.Entity(doc, prop, Id, "prop_static");
            properties["model"] = model;
            properties["solid"] = solid ? "6" : "0";
            return prop;
        }

        Element root;
        Guid? originalInstanceId = null;
        Guid[] targetMembers = [];
        int targetMemberCount = 0;
        StairPreview? stairs = null;
        FacePreview? face = null;
        SmartPropPreview? smartProp = null;
        RectSmartPropPreview? rectSmartProp = null;
        PathSmartPropPreview? pathSmartProp = null;
        PointSmartPropPreview? pointSmartProp = null;
        CablePreview? cable = null;
        object? streetscape = null;
        switch (op.GetProperty("type").GetString())
        {
            case "place_static_overlay":
                Material(op);
                root = NewNode("CMapStaticOverlay");
                var temporary = StaticOverlay.Create(doc, root, AllocateMesh(), op, serial);
                var discarded = new[] { temporary.ID, ((Element)temporary["transformPin"]!).ID };
                foreach (var id in discarded)
                {
                    doc.Data.AllElements.Remove(doc.Data.AllElements[id]!, Datamodel.Datamodel.ElementList.RemoveMode.MakeNulls);
                    added.Remove(id);
                }
                break;
            case "create_world_box":
            case "create_world_wedge":
                root = Mesh(op, op.GetProperty("type").GetString() == "create_world_wedge");
                break;
            case "create_water_surface":
            case "fit_window_trim":
            case "place_climbable_ladder":
            case "place_railing_run":
                if (op.TryGetProperty("material", out _)) Material(op);
                if (op.GetProperty("type").GetString() == "place_climbable_ladder" &&
                    (!materials.Contains(Streetscape.Clip) || !materials.Contains(Streetscape.Ladder)))
                    throw new QueryException("MATERIAL_NOT_FOUND", "梯子需要登记 toolsclip 和 toolsinvisibleladder 材质。");
                root = NewNode(op.GetProperty("type").GetString() == "create_water_surface" ? "CMapEntity" : "CMapGroup",
                    Vector3.Zero);
                streetscape = Streetscape.Build(doc, root, op, Id, (center, size, angles, material) =>
                    BoxGeometry.Create(doc, AllocateMesh(), JsonSerializer.SerializeToElement(new {
                        origin = LayoutEdits.Vector(center), size = LayoutEdits.Vector(size)
                    }, JsonFiles.Options), material, serial, angles), NativeProp);
                break;
            case "place_fountain_jet":
                root = NewNode("CMapEntity");
                var effect = op.GetProperty("effect").GetString();
                if (effect != Streetscape.Fountain) throw new QueryException("INVALID_ARGUMENT", "喷泉需要已验证的粒子资源。");
                var particle = Streetscape.Entity(doc, root, Id, "info_particle_system");
                var active = !op.TryGetProperty("startActive", out var activeField) || activeField.GetBoolean();
                particle["effect_name"] = effect;
                particle["start_active"] = active ? "1" : "0";
                particle["targetname"] = "";
                streetscape = new { entityId = root.ID, className = "info_particle_system", effect, startActive = active,
                    origin = op.GetProperty("origin"), angles = op.TryGetProperty("angles", out var effectAngles)
                        ? PointFields.Angles(effectAngles) : new QAngle() };
                break;
            case "place_drainpipe_run":
                root = NewNode("CMapGroup", Vector3.Zero);
                root["deformationMode"] = 1;
                streetscape = Streetscape.Drainpipe(root, op, (model, origin, angles, scale) => NativeProp(model, origin, angles, scale, false));
                break;
            case "create_world_face":
                var polygon = FaceGeometry.Parse(op, Material(op));
                root = polygon.Create(doc, AllocateMesh(), serial);
                MeshInspection.ReadMesh(doc, root, out _, allowOpen: true);
                face = polygon.Preview;
                break;
            case "create_world_cylinder":
            case "create_world_arch":
                var curved = CurvedGeometry.Parse(op, Material(op));
                root = curved.Create(doc, AllocateMesh(), serial);
                MeshInspection.ReadMesh(doc, root, out _);
                break;
            case "place_linear_smartprop":
            case "place_smartprop":
                var fitKind = op.TryGetProperty("fit", out var fit) ? fit.GetProperty("kind").GetString() : "line";
                if (fitKind == "rect")
                    (root, rectSmartProp) = RectSmartProp.Place(doc, op, (origin, rotation) =>
                        NewNode("CMapSmartProp", origin, rotation), Id, Reference);
                else if (fitKind == "path")
                    (root, pathSmartProp) = PathSmartProp.Place(doc, op, (type, origin, rotation) =>
                        NewNode(type, origin, rotation), Id);
                else if (fitKind == "point")
                    (root, pointSmartProp) = SmartPropInstance.PlacePoint(doc, op, (origin, rotation) =>
                        NewNode("CMapSmartProp", origin, rotation), Id);
                else
                {
                    var line = LinearSmartProp.Placement(op);
                    root = NewNode("CMapSmartProp", line.Start, line.Angles);
                    smartProp = LinearSmartProp.Initialize(doc, root, line.Profile, line.Length, Id, Reference());
                }
                if (SmartPropOptions.Requested(op)) SmartPropOptions.Apply(doc, root, op, Id, false);
                break;
            case "create_world_cable":
                (root, cable) = CableGeometry.Create(doc, op, Material(op), AllocateMesh(), serial);
                break;
            case "create_mesh_group":
                root = NewNode("CMapGroup");
                root["deformationMode"] = 1;
                var parts = op.GetProperty("parts");
                if (parts.GetArrayLength() is < 2 or > 16) throw new QueryException("INVALID_ARGUMENT", "组合件需要 2–16 个网格。");
                foreach (var part in parts.EnumerateArray())
                {
                    var mesh = Mesh(part, part.TryGetProperty("shape", out var shape) && shape.GetString() == "wedge", root);
                    root.GetArray<Element>("children")!.Add(mesh);
                }
                break;
            case "create_stairs":
                var dimensions = StairGeometry.Parse(op, materials);
                root = NewNode("CMapGroup");
                root["deformationMode"] = 1;
                root["angles"] = new QAngle { Yaw = dimensions.Yaw };
                var stairAllocations = new Dictionary<Guid, Guid[]>();
                Element CreateStep(JsonElement part)
                {
                    var start = added.Count;
                    var step = Mesh(part, false);
                    stairAllocations.Add(step.ID, added.Skip(start).ToArray());
                    return step;
                }
                void DiscardStep(Element step)
                {
                    foreach (var id in stairAllocations[step.ID])
                    {
                        doc.Data.AllElements.Remove(doc.Data.AllElements[id]!, Datamodel.Datamodel.ElementList.RemoveMode.MakeNulls);
                        added.Remove(id);
                    }
                }
                stairs = dimensions.Build(doc, root, CreateStep, DiscardStep);
                break;
            case "place_instance":
                var targetId = op.GetProperty("targetGroupId").GetGuid();
                var group = world.GetArray<Element>("children")!.FirstOrDefault(e => e is { Stub:false, ClassName:"CMapGroup" } && e.ID == targetId)
                    ?? throw new QueryException("GROUP_NOT_FOUND", "当前快照中找不到该 world 直属组合件。");
                var children = group.GetArray<Element>("children")!;
                targetMemberCount = children.Count;
                targetMembers = children.Take(16).Select(e => e.ID).ToArray();
                // A group becomes a template on first reference. Preserve its existing placement.
                bool alreadyInstanced = doc.Data.AllElements.Any(e => !e.Stub && e.ClassName == "CMapInstance"
                    && e.TryGetValue("target", out var target) && target is Element t && t.ID == targetId);
                Element Instance()
                {
                    var instance = NewNode("CMapInstance");
                    instance["target"] = group;
                    var plugs = new Element(doc.Data, "", Id(), "DmePlugList");
                    plugs["names"] = new StringArray(); plugs["dataTypes"] = new IntArray();
                    plugs["plugTypes"] = new IntArray(); plugs["descriptions"] = new StringArray();
                    instance["relayPlugData"] = plugs; instance["connectionsData"] = new ElementArray();
                    instance["tintColor"] = new Datamodel.Color(255, 255, 255, 255); instance["visexclude"] = false;
                    return instance;
                }
                root = Instance();
                if (!alreadyInstanced)
                {
                    var original = Instance();
                    foreach (var key in new[] { "origin", "angles", "scales", "force_hidden", "editorOnly" })
                        if (group.TryGetValue(key, out var value)) original[key] = value;
                    world.GetArray<Element>("children")!.Add(original);
                    originalInstanceId = original.ID;
                }
                break;
            default: throw new QueryException("INVALID_ARGUMENT", "未知世界几何操作。");
        }
        world.GetArray<Element>("children")!.Add(root);
        return (new(8, doc.FileHash, op, seed, world.ID, root.ID,
            root.GetArray<Element>("children")!.Select(e => e.ID).ToArray(), targetMemberCount, targetMembers, originalInstanceId,
            wedges.Count == 0 ? null : wedges.ToArray(), stairs, face, smartProp, cable, streetscape, rectSmartProp, pathSmartProp, pointSmartProp), added);
    }
}
