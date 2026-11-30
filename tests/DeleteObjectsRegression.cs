using System.Text;
using System.Text.Json;
using Cs2MapAdapter;
using Datamodel;

const string raw = """
    <!-- dmx encoding keyvalues2 4 format vmap 40 -->
    "CMapRootElement" {
      "id" "elementid" "20000000-0000-0000-0000-000000000001"
      "world" "CMapWorld" {
        "id" "elementid" "20000000-0000-0000-0000-000000000002"
        "children" "element_array" [ ]
      }
    }
    """;
using var doc = new MapDocument(Encoding.UTF8.GetBytes(raw));
var world = PointCreation.World(doc);
var children = world.GetArray<Element>("children")!;

Element New(string className)
{
    var element = new Element(doc.Data, className, Guid.NewGuid(), className);
    element["children"] = new ElementArray();
    return element;
}

void Remove(Element element) => doc.Data.AllElements.Remove(element, Datamodel.Datamodel.ElementList.RemoveMode.MakeNulls);
void Reject(params Guid[] ids)
{
    try
    {
        LayoutEdits.Apply(doc, JsonSerializer.SerializeToElement(new { type = "delete_objects", objectIds = ids }), default);
        throw new Exception("Expected LAYOUT_DEPENDENCY");
    }
    catch (QueryException error) when (error.Code == "LAYOUT_DEPENDENCY") { }
}

var group = New("CMapGroup");
var mesh = New("CMapMesh");
var survivor = New("CMapMesh");
var smart = New("CMapSmartProp");
var data = New("DmElement");
data.Remove("children");
smart["nodeData"] = data;
group.GetArray<Element>("children")!.Add(mesh);
group.GetArray<Element>("children")!.Add(survivor);
children.Add(group);
children.Add(smart);
Reject(group.ID, mesh.ID);

var brush = New("CMapEntity");
var brushMesh = New("CMapMesh");
brush.GetArray<Element>("children")!.Add(brushMesh);
children.Add(brush);
Reject(brushMesh.ID);

var instance = New("CMapInstance");
instance["target"] = group;
children.Add(instance);
Reject(mesh.ID);
children.Remove(instance);
Remove(instance);

var shared = New("DmElement");
shared.Remove("children");
mesh["meshData"] = shared;
survivor["meshData"] = shared;
Reject(mesh.ID);
mesh.Remove("meshData");
survivor.Remove("meshData");
Remove(shared);

var link = New("CMapEntity");
link["extra"] = mesh;
children.Add(link);
Reject(mesh.ID);
link.Remove("extra");
children.Remove(link);
Remove(link);
children.Remove(brush);
Remove(brush);
Remove(brushMesh);

var operation = JsonSerializer.SerializeToElement(new { type = "delete_objects", objectIds = new[] { mesh.ID, smart.ID } });
LayoutEdits.Apply(doc, operation, default);
if (group.GetArray<Element>("children")!.Count != 1 || children.Count != 1 ||
    doc.Data.AllElements[smart.ID] != null || doc.Data.AllElements[data.ID] != null)
    throw new Exception("Deletion mismatch");

var file = Path.Combine(Path.GetTempPath(), $"cs2-delete-regression-{Guid.NewGuid():N}.vmap");
try
{
    using (var stream = File.Create(file)) doc.Data.Save(stream, "binary", 9);
    using var reread = MapDocument.Read(file);
    if (PointCreation.World(reread).GetArray<Element>("children")!.Count != 1)
        throw new Exception("Roundtrip mismatch");
}
finally { File.Delete(file); }
Console.WriteLine("Synthetic deletion, rejection and binary reread passed");
StarterMapRegression.Run();
OverviewRegression.Run();

IEnumerable<Element> Nodes(Element parent)
{
    foreach (var child in parent.GetArray<Element>("children") ?? [])
    {
        yield return child;
        if (child.ClassName == "CMapGroup")
            foreach (var nested in Nodes(child)) yield return nested;
    }
}

if (args.Length != 0 && args.Length != 2) throw new ArgumentException("Provide both native overlay and SmartProp maps, or neither.");
if (args.Length == 2)
{
    foreach (var (path, className) in new[] { (args[0], "CMapStaticOverlay"), (args[1], "CMapSmartProp") })
    {
        using var native = MapDocument.Read(path);
        var node = Nodes(PointCreation.World(native)).First(e => e.ClassName == className);
        var selectedId = node.ID;
        LayoutEdits.Apply(native, JsonSerializer.SerializeToElement(new { type = "delete_objects", objectIds = new[] { selectedId } }), default);
        var candidate = Path.Combine(Path.GetTempPath(), $"cs2-delete-{Guid.NewGuid():N}.vmap");
        try
        {
            native.SaveCopy(candidate);
            using var loaded = MapDocument.Read(candidate);
            if (loaded.Data.AllElements[selectedId] != null) throw new Exception($"{className} survived reread");
            Console.WriteLine($"{className} native deletion and binary reread passed");
        }
        finally { File.Delete(candidate); }
    }
}
