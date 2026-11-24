using System.Collections;
using System.Globalization;
using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Datamodel;

namespace Cs2MapAdapter;

internal static class LayoutEdits
{
    internal static float[] Vector(Vector3 v) => [v.X, v.Y, v.Z];
    private static float[] Angles(QAngle a) => [a.Pitch,a.Yaw,a.Roll];
    internal static object? Field(Element e, string k) => !e.Stub && e.TryGetValue(k, out var v) ? v : null;
    private static QueryException Block(string s) => new("LAYOUT_DEPENDENCY", s);
    internal static bool Node(Element e) => e.ClassName is "CMapMesh" or "CMapGroup" or "CMapEntity" or "CMapInstance";
    private static bool DeleteNode(Element e) => Node(e) || e.ClassName is "CMapSmartProp" or "CMapStaticOverlay" or "CMapPath";
    internal static IEnumerable<Element> Links(object? value) => value switch {
        Element one => [one], IEnumerable<Element> many => many, _ => [] };
    private static bool Owned(string k) => k is "children" or "entity_properties" or "connectionsData" or "relayPlugData" or
        "transformPin" or "meshData" or "vertexData" or "faceVertexData" or "edgeData" or "faceData" or "subdivisionData" or "streams";

    internal static Dictionary<Guid,Element> Members(Element[] roots, bool deleting = false)
    {
        var result = new Dictionary<Guid,Element>();
        var queue = new Queue<Element>(roots);
        while (queue.TryDequeue(out var e))
        {
            if (e.Stub || result.Count >= 2048) throw Block("成员未解析或选集超过 2048 个 DMX 元素。");
            if (!result.TryAdd(e.ID,e)) continue;
            foreach (var attr in e)
                foreach (var child in Links(attr.Value))
                {
                    if (attr.Key == "target" && e.ClassName == "CMapInstance" && child is { Stub:false, ClassName:"CMapGroup" }) continue;
                    bool smartData = deleting && (e.ClassName == "CMapSmartProp" &&
                        (attr.Key == "nodeData" || attr.Key == "shapeReferences" && child.ClassName == "DmElement") ||
                        e.ClassName == "DmElement" && attr.Key is "evaluationVersion" or "parameters" or "configuration" or "values" or "value" or "m_LocatorConfig");
                    bool pathNode = deleting && e.ClassName == "CMapPath" && child.ClassName == "CMapPathNode";
                    if ((!Owned(attr.Key) && !smartData) || attr.Key == "children" && !(Node(child) || deleting && DeleteNode(child) || pathNode))
                        throw Block($"未知成员关系 {e.ID}.{attr.Key} → {child.ID}");
                    queue.Enqueue(child);
                }
        }
        return result;
    }

    internal sealed record NameLink(Element Owner, string Key, string Name);
    internal static List<NameLink> NameReferences(MapDocument doc, Dictionary<Guid,Element> members,
        Dictionary<string,string> names, string type)
    {
        var links = new List<NameLink>();
        foreach (var e in doc.Data.AllElements.Where(e => !e.Stub))
        {
            foreach (var attr in e)
            {
                if (attr.Value is IEnumerable<string> strings && strings.Any(n => n != null && names.ContainsKey(n)))
                    throw Block($"名称数组 {e.ID}.{attr.Key} 含选集名称，无法安全同步。");
                if (attr.Value is not string s || s.Length == 0) continue;
                bool parent = e.ClassName == "EditGameClassProps" && attr.Key == "parentname";
                bool sound = e.ClassName == "EditGameClassProps" &&
                    SoundEntityFields.IsEntityReference(Field(e, "classname") as string, attr.Key);
                bool connection = e.ClassName == "DmeConnectionData" && attr.Key == "targetName";
                if (attr.Key == "targetname" && e.ClassName == "EditGameClassProps") continue;
                bool internalRef = members.ContainsKey(e.ID);
                if (parent && s.Contains(',') && names.ContainsKey(s.Split(',')[0]))
                    throw Block($"带附件的父级 {e.ID}.{attr.Key}={s} 需要显式处理。");
                if ((parent || connection || sound) && s.IndexOfAny(['*','?']) >= 0 &&
                    names.Keys.Any(n => System.IO.Enumeration.FileSystemName.MatchesSimpleExpression(s,n,true)))
                    throw Block($"名称模式 {e.ID}.{attr.Key}={s} 可能匹配选集。");
                if (!names.ContainsKey(s) && !(internalRef && (parent || connection || sound))) continue;
                if ((!connection && !parent && !sound) || connection && !Equals(Field(e,"targetType"),7))
                    throw Block($"无法同步引用 {e.ID}.{attr.Key}={s}");
                if (!internalRef && type == "delete_objects") throw Block($"外部入边 {e.ID}.{attr.Key} → {s}；请将依赖一起处理。");
                links.Add(new(e,attr.Key,s));
            }
        }
        return links;
    }

    internal static (Guid, JsonElement) Apply(MapDocument doc, JsonElement op, JsonElement saved)
    {
        var type = op.GetProperty("type").GetString()!;
        var world = PointCreation.World(doc);
        var children = world.GetArray<Element>("children")!;
        var ids = op.TryGetProperty("objectIds",out var selected) ? selected.EnumerateArray().Select(x=>x.GetGuid()).ToArray()
            : new[] { op.GetProperty(type == "rename_entity" ? "entityId" : "objectId").GetGuid() };
        if (ids.Length is < 1 or > 32 || ids.Distinct().Count() != ids.Length) throw Block("选择 1–32 个不同的 world 直属对象。");
        var parents = new Dictionary<Guid, Element>();
        var objects = new Dictionary<Guid, Element>();
        void Visit(Element parent)
        {
            if (Field(parent, "children") is not IEnumerable<Element> list) throw Block($"对象 {parent.ID} 的 children 无法解析。");
            foreach (var child in list)
            {
                if (child == null || child.Stub || !parents.TryAdd(child.ID, parent)) throw Block("对象层级含空项、循环或共享子对象。");
                objects.Add(child.ID, child);
                if (child.ClassName == "CMapGroup") Visit(child);
            }
        }
        if (type == "delete_objects") Visit(world);
        var roots = ids.Select(id => type == "delete_objects"
            ? objects.GetValueOrDefault(id) is Element e && DeleteNode(e) ? e : throw Block($"对象 {id} 不是 world 或受支持组合件下的对象。")
            : children.SingleOrDefault(e=>e.ID == id && Node(e)) ?? throw Block($"对象 {id} 不是支持的 world 直属对象。 ")).ToArray();
        var members = Members(roots, type == "delete_objects");
        if (type == "delete_objects")
        {
            foreach (var root in roots)
            {
                var parent = parents[root.ID];
                if (members.ContainsKey(parent.ID)) throw Block("不能同时选择祖先及其子对象。");
                for (var ancestor = parent; ancestor.ID != world.ID; ancestor = parents[ancestor.ID])
                    if (doc.Data.AllElements.Any(e => !e.Stub && e.ClassName == "CMapInstance" && Field(e, "target") is Element target && target.ID == ancestor.ID))
                        throw Block($"组合件 {ancestor.ID} 被实例引用，不能单独删除其子对象。");
            }
        }
        var impacts = new List<object>();
        var blockers = new List<string>();
        var refIds = members.Values.SelectMany(e => new[] { Field(e,"referenceID"), Field(e,"m_nReferenceID") }).OfType<ulong>().Where(n=>n!=0).ToHashSet();
        void CheckEdges(AttributeList attrs, Guid owner, string? cls)
        {
            foreach (var attr in attrs)
            {
                if (!members.ContainsKey(owner) && (attr.Value is ulong n && refIds.Contains(n) ||
                    attr.Value is IEnumerable<ulong> ns && ns.Any(refIds.Contains)))
                    throw Block($"引用 {owner}.{attr.Key} 指向选集的 referenceID。");
                foreach (var dest in Links(attr.Value))
                {
                    if (!members.ContainsKey(dest.ID) || members.ContainsKey(owner)) continue;
                    if (attr.Key == "children" && ids.Contains(dest.ID) && (owner == world.ID || type == "delete_objects" && parents[dest.ID].ID == owner)) continue;
                    if (cls == "CMapInstance" && attr.Key == "target" && dest.ClassName == "CMapGroup" && type != "delete_objects")
                        impacts.Add(new { instanceId = owner, target = dest.ID });
                    else blockers.Add($"{owner}.{attr.Key} → {dest.ID}");
                }
            }
        }
        CheckEdges(doc.Data.PrefixAttributes,doc.Data.PrefixElementId,null);
        foreach (var e in doc.Data.AllElements.Where(e=>!e.Stub)) CheckEdges(e,e.ID,e.ClassName);
        if (blockers.Count > 0) throw Block($"选集有 {blockers.Count} 条外部引用，需先处理：{string.Join("，",blockers.Take(32))}");

        if (type is "join_static_meshes" or "bridge_mesh_boundaries")
        {
            MeshContact.Selection(op);
            var first = Members([roots[0]]);
            var removed = Members([roots[1]]);
            if (first.Keys.Any(removed.ContainsKey)) throw Block("两个网格共享内部 DMX 元素。");
            var joinDetail = type == "join_static_meshes" ? MeshContact.Join(doc, roots) : MeshTopologyEdits.Bridge(doc, roots, op);
            children.Remove(roots[1]);
            foreach (var e in removed.Values) doc.Data.AllElements.Remove(e, Datamodel.Datamodel.ElementList.RemoveMode.MakeNulls);
            return (roots[0].ID, JsonSerializer.SerializeToElement(joinDetail, JsonFiles.Options));
        }

        if (type == "mirror_meshes")
        {
            var seedValue = saved.ValueKind == JsonValueKind.Undefined ? Guid.NewGuid() : saved.GetProperty("seed").GetGuid();
            var prepared = MirrorMeshes.Prepare(doc, roots, children, op);
            var mirrored = Copy(doc, members, seedValue);
            var actionsForMirror = prepared.Select(item => MirrorMeshes.Write(doc, mirrored[item.Source.Mesh.ID], item)).ToArray();
            foreach (var root in roots) children.Add(mirrored[root.ID]);
            return (mirrored[roots[0].ID].ID, JsonSerializer.SerializeToElement(
                new { seed = seedValue, copies = roots.ToDictionary(e => e.ID, e => mirrored[e.ID].ID), actions = actionsForMirror }, JsonFiles.Options));
        }

        if (type == "sculpt_ground")
        {
            var terrain = TerrainGeometry.Sculpt(doc, roots.Single(), op);
            return (roots[0].ID, JsonSerializer.SerializeToElement(terrain, JsonFiles.Options));
        }
        if (type is "extrude_mesh_face" or "split_mesh_face" or "cut_rectangular_opening")
        {
            var mesh = MeshTopologyEdits.Edit(doc, roots[0], op);
            return (roots[0].ID, JsonSerializer.SerializeToElement(mesh, JsonFiles.Options));
        }

        var named = members.Values.Where(e=>e.ClassName == "EditGameClassProps" && Field(e,"targetname") is string {Length:>0}).ToArray();
        var names = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        var allNames = MapQueries.Entities(doc).Select(MapQueries.Properties).OfType<Element>()
            .Select(p=>Field(p,"targetname") as string).Where(n=>!string.IsNullOrEmpty(n)).ToLookup(n=>n!,StringComparer.OrdinalIgnoreCase);
        foreach (var props in named)
        {
            var old = (string)props["targetname"]!;
            var next = type switch { "copy_objects" => old + op.GetProperty("nameSuffix").GetString(),
                "rename_entity" => op.GetProperty("newName").GetString()!, _ => old };
            if (allNames[old].Count()!=1 || !names.TryAdd(old,next) || !Regex.IsMatch(next,@"\A[A-Za-z0-9_-]{1,128}\z") ||
                (type is "copy_objects" or "rename_entity" && allNames.Contains(next))) throw Block($"名称冲突或不受支持：{old} → {next}");
        }
        var links = NameReferences(doc,members,names,type);
        if (type == "copy_objects")
            foreach (var link in links.Where(l=>members.ContainsKey(l.Owner.ID)))
                if (!names.ContainsKey(link.Name) && allNames[link.Name].Count() != 1)
                    throw Block($"无法唯一解析复制集合的外部目标 {link.Owner.ID}.{link.Key} → {link.Name}");
        var actions = new List<object>();
        var copies = new Dictionary<Guid,Element>();
        Guid? seed = null;
        if (type == "copy_objects")
        {
            seed = saved.ValueKind == JsonValueKind.Undefined ? Guid.NewGuid() : saved.GetProperty("seed").GetGuid();
            copies = Copy(doc,members,seed.Value);
            foreach (var e in roots) children.Add(copies[e.ID]);
        }
        Element Target(Element source) => copies.GetValueOrDefault(source.ID,source);
        if (type is "copy_objects" or "rename_entity")
        {
            if (type == "rename_entity" && (roots[0].ClassName != "CMapEntity" || named.Length != 1))
                throw Block("重命名需要唯一具名实体。");
            foreach (var p in named) Target(p)["targetname"] = names[(string)p["targetname"]!];
            foreach (var link in links)
                if ((type == "rename_entity" || members.ContainsKey(link.Owner.ID)) && names.TryGetValue(link.Name,out var next))
                    Target(link.Owner)[link.Key] = next;
        }
        if (type is "copy_objects" or "transform_objects")
        {
            if (op.GetProperty("coordinateSpace").GetString() != "world") throw Block("变换需要世界坐标。");
            var pivot = PointFields.Vector(op.GetProperty("pivot"));
            var delta = PointFields.Vector(op.GetProperty("translation"));
            var rotation = WorldGeometry.Rotation(PointFields.Angles(op.GetProperty("angles")));
            foreach (var e in members.Values.Where(Node))
            {
                if (Field(e,"transformPin") is Element pin && Field(pin,"targetReferenceID") is ulong pinId && pinId != 0)
                    throw Block($"对象 {e.ID} 带有活动的变换约束。");
                if (Field(e,"entity_properties") is Element properties && Field(properties,"parentname") is string { Length: > 0 } &&
                    !Equals(Field(properties,"useLocalOffset"),"0")) throw Block($"对象 {e.ID} 的父级偏移语义未解析。");
                if (Field(e,"origin") is not Vector3 origin || Field(e,"angles") is not QAngle angle) throw Block($"无法解析变换 {e.ID}");
                var target = Target(e);
                var position = Vector3.Transform(origin-pivot,rotation)+pivot+delta;
                if (!Vector(position).All(float.IsFinite)) throw Block("变换超出 float32 范围。");
                var orientation = rotation == Quaternion.Identity ? angle :
                    WorldGeometry.Angles(Quaternion.Normalize(rotation * WorldGeometry.Rotation(angle)));
                target["origin"] = position;
                target["angles"] = orientation;
                actions.Add(new { sourceId=e.ID, objectId=target.ID, before=Vector(origin), after=Vector(position),
                    beforeAngles=Angles(angle), afterAngles=Angles(orientation) });
                if (rotation != Quaternion.Identity && Field(target,"entity_properties") is Element props &&
                    Field(props,"classname") is "func_button" or "func_movelinear" && Field(props,"movedir") is string direction)
                {
                    var components = direction.Split(' ',StringSplitOptions.RemoveEmptyEntries);
                    if (components.Length != 3 || !components.All(n=>float.TryParse(n,CultureInfo.InvariantCulture,out var v) && float.IsFinite(v)))
                        throw Block($"实体 {e.ID} 的 movedir 无法解析。");
                    var numbers = components.Select(n=>float.Parse(n,CultureInfo.InvariantCulture)).ToArray();
                    var oldDirection = new QAngle { Pitch=numbers[0], Yaw=numbers[1], Roll=numbers[2] };
                    var next = WorldGeometry.Angles(Quaternion.Normalize(rotation * WorldGeometry.Rotation(oldDirection)));
                    var formatted = FormattableString.Invariant($"{next.Pitch:R} {next.Yaw:R} {next.Roll:R}");
                    props["movedir"] = formatted;
                    actions.Add(new { objectId=target.ID, field="movedir", before=direction, after=formatted });
                }
            }
        }
        if (type == "edit_world_box") actions.Add(BoxGeometry.Reshape(doc,roots[0],op));
        Guid? previewParent = type == "delete_objects" && ids.Select(id => parents[id].ID).Distinct().Count() != 1
            ? null : type == "delete_objects" ? parents[ids[0]].ID : world.ID;
        var detail = new { seed, roots=ids, parentId=previewParent, members=members.Keys, names, actions, affectedInstances=impacts,
            copies=copies.ToDictionary(pair=>pair.Key,pair=>pair.Value.ID),
            instanceTargets=members.Values.Where(e=>e.ClassName=="CMapInstance" && Field(e,"target") is Element).Select(e=>
                new { instance=Target(e).ID, target=Target((Element)e["target"]!).ID }).ToArray(),
            references=links.Select(l=>new { owner=l.Owner.ID, field=l.Key, before=l.Name,
                after=(type=="rename_entity" || type=="copy_objects" && members.ContainsKey(l.Owner.ID)) ? names.GetValueOrDefault(l.Name,l.Name) : l.Name,
                internalOwner=members.ContainsKey(l.Owner.ID) }).ToArray() };
        var preview = JsonSerializer.SerializeToElement(detail,JsonFiles.Options);
        if (type == "delete_objects")
        {
            foreach (var e in roots) parents[e.ID].GetArray<Element>("children")!.Remove(e);
            foreach (var e in members.Values) doc.Data.AllElements.Remove(e,Datamodel.Datamodel.ElementList.RemoveMode.MakeNulls);
        }
        return (Target(roots[0]).ID,preview);
    }

    internal static Dictionary<Guid,Element> Copy(MapDocument doc, Dictionary<Guid,Element> members, Guid seed)
    {
        var copies = new Dictionary<Guid,Element>();
        foreach (var e in members.Values)
        {
            var hash = SHA256.HashData([.. seed.ToByteArray(), .. e.ID.ToByteArray()]);
            var id = new Guid(hash.AsSpan(0,16));
            if (doc.Data.AllElements[id] != null || id == doc.Data.PrefixElementId) throw Block("复制 UUID 冲突。");
            copies.Add(e.ID,new Element(doc.Data,e.Name,id,e.ClassName));
        }
        long node = PointCreation.NextNodeId(doc);
        var used = PointCreation.ReservedReferences(doc);
        ulong reference = 1;
        foreach (var e in members.Values)
        {
            var copy = copies[e.ID];
            foreach (var attr in e)
            {
                object? Remap(object? v) => v is Element link ? copies.GetValueOrDefault(link.ID,link) : v;
                object? value = attr.Value;
                if (attr.Key == "nodeID") value = checked((int)node++);
                else if (attr.Key == "referenceID")
                {
                    while (!used.Add(reference)) reference++;
                    value = reference++;
                }
                else if (value is byte[] bytes) value = bytes.ToArray();
                else if (value is IList values)
                {
                    var list = (IList)Activator.CreateInstance(value.GetType())!;
                    foreach (var item in values) list.Add(Remap(item));
                    value = list;
                }
                else value = Remap(value);
                copy[attr.Key] = value;
                if (e.GetOverrideType(attr.Key) is { } tag) copy.SetOverrideType(attr.Key,tag);
            }
        }
        return copies;
    }
}
