using System.Numerics;
using System.Text.Json;
using Datamodel;

namespace Cs2MapAdapter;

internal static class StaticOverlay
{
    internal static Element Create(MapDocument doc, Element root, MeshIdentity identity, JsonElement op, int seed)
    {
        var width = op.GetProperty("width").GetSingle();
        var height = op.GetProperty("height").GetSingle();
        var depth = op.GetProperty("projectionFar").GetSingle();
        if (!float.IsFinite(width) || !float.IsFinite(height) || !float.IsFinite(depth) ||
            width < 1 || width > 8192 || height < 1 || height > 8192 || depth < 1 || depth > 8192)
            throw new QueryException("INVALID_ARGUMENT", "覆盖贴图的宽、高和投影深度须在 1–8192 之间。");
        var material = op.GetProperty("material").GetString()!;
        // Both Valve Dust samples put their quad at approximately projectionFar / 2 in local +Z.
        var z = depth / 2;
        var vertices = new[] { new Vector3(-width/2,-height/2,z), new Vector3(width/2,-height/2,z),
            new Vector3(width/2,height/2,z), new Vector3(-width/2,height/2,z) };
        var mesh = BoxGeometry.CreateFromMeshTemplate(doc, identity, Vector3.Zero, material, seed, new QAngle(), data => {
            ClosedMeshTopology.Write(data, vertices, [new[] { 0, 1, 2, 3 }], openFace: true);
            void Stream<T>(string domain, string name, IEnumerable<T> values) => ClosedMeshTopology.Stream(data, domain, name, values);
            Stream("faceVertexData", "texcoord:0", new[] { new Vector2(0,1), new Vector2(1,1), new Vector2(1,0), new Vector2(0,0) }.Concat(Enumerable.Repeat(Vector2.Zero,4)));
            Stream("faceVertexData", "normal:0", Enumerable.Repeat(Vector3.UnitZ,4).Concat(Enumerable.Repeat(Vector3.Zero,4)));
            Stream("faceVertexData", "tangent:0", Enumerable.Repeat(new Vector4(1,0,0,-1),4).Concat(Enumerable.Repeat(Vector4.Zero,4)));
            Stream("faceVertexData", "PerVertexLighting:0", Enumerable.Repeat(new Vector4(1,1,1,0),8));
            Stream("faceData", "textureScale:0", new[] { new Vector2(1,1) });
            Stream("faceData", "textureAxisU:0", new[] { new Vector4(1,0,0,0) });
            Stream("faceData", "textureAxisV:0", new[] { new Vector4(0,-1,0,0) });
            foreach (var name in new[] { "materialindex:0", "flags:0", "lightmapScaleBias:0" }) Stream("faceData", name, new[] { 0 });
        });
        root["meshData"] = mesh["meshData"];
        root["cubeMapName"] = ""; root["lightGroup"] = ""; root["visexclude"] = true;
        root["disablemerging"] = false; root["renderwithdynamic"] = false; root["disableHeightDisplacement"] = false;
        root["fademindist"] = -1f; root["fademaxdist"] = 0f; root["bakelighting"] = true;
        root["precomputelightprobes"] = true; root["renderToCubemaps"] = true; root["emissiveLightingEnabled"] = true;
        root["emissiveLightingBoost"] = 1f; root["disableShadows"] = 0; root["smoothingAngle"] = 40f;
        root["tintColor"] = new Datamodel.Color(255,255,255,255); root["renderAmt"] = 255;
        foreach (var name in new[] { "physicsType", "physicsGroup", "physicsInteractsAs", "physicsInteractsWith", "physicsInteractsExclude" }) root[name] = name == "physicsType" ? "default" : "";
        root["physicsSimplificationOverride"] = false; root["physicsSimplificationError"] = 0f;
        root["projectionTargets"] = new IntArray { 0 }; root["useAsOccluder"] = false;
        root["renderOrder"] = 0; root["disabledInLowQuality"] = false; root["projectionFar"] = depth;
        root["projectOnBackFaces"] = false; root["backFacingAngle"] = 90f; root["projectionMode"] = 0;
        return mesh;
    }
}
