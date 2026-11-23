using System.Numerics;
using System.Text.Json;
using Datamodel;
using static Cs2MapAdapter.SmartPropInstance;

namespace Cs2MapAdapter;

internal sealed record RectSmartPropPreview(Guid ObjectId, string Asset, Guid MeshId, int FaceId,
    float[] Center, float Width, float Height, float[] WidthDirection, float[] HeightDirection, float[][] Corners,
    float[] Origin, float[] Angles);

internal static class RectSmartProp
{
    private sealed record Handle(SmartPropControl Control, Element Locator, float Dimension)
    {
        internal void Set(float delta)
        {
            if (Field(Locator, Control.Field) is IList<float> values)
                values[Control.Component] = delta;
            else if (delta != 0)
            {
                var offsets = new FloatArray { 0, 0, 0 };
                offsets[Control.Component] = delta;
                Locator[Control.Field] = offsets;
            }
        }
    }

    private sealed record Rectangle(Vector3 Center, Vector3 WidthDirection, Vector3 HeightDirection,
        Vector3 Normal, QAngle Angles, Handle Width, Handle Height);

    internal static (Element Node, RectSmartPropPreview Preview) Place(MapDocument doc, JsonElement operation,
        Func<Vector3, QAngle, Element> create, Func<Guid> id, Func<ulong> reference)
    {
        var asset = operation.GetProperty("asset").GetString();
        var profile = SmartPropProfiles.Find(asset) ??
            throw new QueryException("SMARTPROP_PROFILE_NOT_FOUND", "该资产没有可用的 SmartProp 档案。");
        if (!profile.Fits.Contains("rect"))
            throw SmartPropInstance.Unsupported("该资产未登记 rect 拟合。");
        var localWidth = Axis(profile.Frame.WidthAxis);
        var localHeight = Axis(profile.Frame.HeightAxis);
        if (Vector3.Dot(localWidth, localHeight) != 0)
            throw SmartPropInstance.Unsupported("矩形档案的两个局部轴须正交。");

        var fit = operation.GetProperty("fit");
        var surface = AnchoredPlacement.ReadSurface(doc, fit.GetProperty("surface"));
        var normal = surface.Normal;
        if (profile.Frame.HorizontalOnly && Vector3.DistanceSquared(normal, Vector3.UnitZ) > 1e-8f)
            throw SmartPropInstance.Unsupported("该资产的 rect 拟合需要水平朝上的面。");
        var center = surface.RequireContact(PointFields.Vector(fit.GetProperty("center")));
        var width = fit.GetProperty("width").GetSingle();
        var height = fit.GetProperty("height").GetSingle();
        var sizes = new[] { Size(profile, "width", width), Size(profile, "height", height) };

        var defaultWidth = MathF.Abs(normal.X) < 0.99f ? Vector3.UnitX : Vector3.UnitY;
        var requestedWidth = fit.TryGetProperty("widthDirection", out var direction)
            ? PointFields.Vector(direction) : defaultWidth;
        var tangent = requestedWidth - Vector3.Dot(requestedWidth, normal) * normal;
        if (!(tangent.LengthSquared() > 1e-8f))
            throw new QueryException("PLACEMENT_NOT_SUPPORTED", "矩形宽边的方向须能投影到所选面。");
        var widthDirection = Vector3.Normalize(tangent);
        var heightDirection = Vector3.Cross(normal, widthDirection);
        var corners = Corners(surface, center, widthDirection, heightDirection, width, height);

        var localNormal = Vector3.Cross(localWidth, localHeight);
        Vector3 MapAxis(Vector3 axis) => Vector3.Dot(axis, localWidth) * widthDirection +
            Vector3.Dot(axis, localHeight) * heightDirection + Vector3.Dot(axis, localNormal) * normal;
        var x = MapAxis(Vector3.UnitX);
        var y = MapAxis(Vector3.UnitY);
        var z = MapAxis(Vector3.UnitZ);
        var matrix = new Matrix4x4(x.X, x.Y, x.Z, 0, y.X, y.Y, y.Z, 0, z.X, z.Y, z.Z, 0, 0, 0, 0, 1);
        var angles = WorldGeometry.Angles(Quaternion.CreateFromRotationMatrix(matrix));
        var origin = Origin(corners[0], normal, profile);

        var configurations = sizes.GroupBy(size => string.Join("/", size.Control.ElementPath)).Select(path =>
            new SmartPropConfiguration(path.First().Control.ElementPath, path.GroupBy(size => size.Control.Locator)
                .Select(locator => Locator(locator.Key, locator, reference())).ToArray())).ToArray();
        var node = create(origin, angles);
        SmartPropInstance.Write(doc, node, new(profile.Asset, origin, angles, Vector3.One,
            profile.ClassNames, [], configurations, []), id);
        return (node, new(node.ID, profile.Asset, surface.MeshId, surface.FaceId, LayoutEdits.Vector(center),
            width, height, LayoutEdits.Vector(widthDirection), LayoutEdits.Vector(heightDirection),
            corners.Select(LayoutEdits.Vector).ToArray(), LayoutEdits.Vector(origin), [angles.Pitch, angles.Yaw, angles.Roll]));
    }

    internal static (Guid ObjectId, object Detail) Edit(MapDocument doc, JsonElement operation)
    {
        var node = Read(doc, operation.GetProperty("objectId").GetGuid());
        var profile = SmartPropProfiles.Find(Field(node, "smartPropFilename") as string);
        if (profile is null || !profile.Fits.Contains("rect")) throw Unsupported("该资产未登记 rect 拟合。");
        var current = ReadRectangle(doc, node, profile);
        var surface = AnchoredPlacement.ReadSurface(doc, operation.GetProperty("surface"));
        if (Vector3.DistanceSquared(surface.Normal, current.Normal) > 1e-8f)
            throw Unsupported("支承面和现有矩形朝向不一致。");
        var center = surface.RequireContact(current.Center);
        Corners(surface, center, current.WidthDirection, current.HeightDirection, current.Width.Dimension, current.Height.Dimension);
        var size = operation.GetProperty("size");
        var width = size.GetProperty("width").GetSingle();
        var height = size.GetProperty("height").GetSingle();
        var newWidth = Size(profile, "width", width);
        var newHeight = Size(profile, "height", height);
        if (width == current.Width.Dimension && height == current.Height.Dimension)
            throw new QueryException("NO_CHANGE", "矩形宽度和高度已经符合请求。");
        var corners = Corners(surface, center, current.WidthDirection, current.HeightDirection, width, height);
        var origin = Origin(corners[0], surface.Normal, profile);
        RequireMovable(node);
        RequireSingleOwner(doc, current.Width.Locator.ID, current.Height.Locator.ID);

        current.Width.Set(newWidth.Delta);
        current.Height.Set(newHeight.Delta);
        node["origin"] = origin;
        var preview = new RectSmartPropPreview(node.ID, profile.Asset, surface.MeshId, surface.FaceId,
            LayoutEdits.Vector(center), width, height, LayoutEdits.Vector(current.WidthDirection), LayoutEdits.Vector(current.HeightDirection),
            corners.Select(LayoutEdits.Vector).ToArray(), LayoutEdits.Vector(origin),
            [current.Angles.Pitch, current.Angles.Yaw, current.Angles.Roll]);
        return (node.ID, new { asset = profile.Asset, rect = preview, previousSize = new {
            width = current.Width.Dimension, height = current.Height.Dimension } });
    }

    internal static object? Inspect(MapDocument doc, Element node, SmartPropProfile? profile)
    {
        if (profile is null || !profile.Fits.Contains("rect")) return null;
        try
        {
            var rect = ReadRectangle(doc, node, profile);
            return new { center = LayoutEdits.Vector(rect.Center), width = rect.Width.Dimension, height = rect.Height.Dimension,
                widthDirection = LayoutEdits.Vector(rect.WidthDirection), heightDirection = LayoutEdits.Vector(rect.HeightDirection),
                locatorIds = new { width = rect.Width.Locator.ID, height = rect.Height.Locator.ID } };
        }
        catch (QueryException ex) when (ex.Code is "SMARTPROP_UNSUPPORTED" or "SMARTPROP_RECT_SIZE_INVALID")
        {
            return null;
        }
    }

    private static Rectangle ReadRectangle(MapDocument doc, Element node, SmartPropProfile profile)
    {
        if (!IsWorldChild(doc, node) || !Equals(Field(node, "evaluationLocked"), false) ||
            !Equals(Field(node, "scales"), Vector3.One) || Field(node, "origin") is not Vector3 origin ||
            Field(node, "angles") is not QAngle angles || SpatialQuery.Transform(node) is not { } pose ||
            Field(node, "shapeReferences") is not IList<Element> { Count: 0 } ||
            Field(node, "children") is not IList<Element> { Count: 0 })
            throw Unsupported("需要未锁定、未缩放且无外部形状的 world 直属矩形 SmartProp。");

        var width = Control(profile, "width");
        var height = Control(profile, "height");
        RequireDefaultPitch(node, profile.Frame.PlaneRotationParameter);
        var controls = new[] { width, height };
        var groups = controls.GroupBy(control => string.Join("/", control.ElementPath)).ToArray();
        var entries = RequireConfiguration(node, profile);
        if (entries.Any(entry => entry is null || entry.Stub))
            throw Unsupported("矩形实例含额外、缺失或不可读配置。");
        var configs = entries.Select(entry => RequireElement(entry, "value")).ToArray();
        if (configs.Any(config => !controls.Any(control => MatchesPath(config, control)) &&
            (!profile.AllowAdditionalConfigurations || !PassiveConfiguration(config))))
            throw Unsupported("矩形实例含会影响贴面拟合的额外配置。");
        var handles = new Dictionary<SmartPropControl, Handle>();
        foreach (var group in groups)
        {
            var matching = configs.Where(config => MatchesPath(config, group.First())).ToArray();
            var expected = group.GroupBy(control => control.Locator).ToArray();
            if (matching.Length != 1 || Field(matching[0], "m_LocatorConfig") is not IList<Element> wrappers ||
                wrappers.Count != expected.Length || wrappers.Any(wrapper => wrapper is null || wrapper.Stub))
                throw Unsupported("矩形实例的定位器结构与档案不符。");
            var locators = wrappers.Select(wrapper => RequireElement(wrapper, "value")).ToArray();
            foreach (var specification in expected)
            {
                var matches = locators.Where(locator => Equals(Field(locator, "m_LocatorName"), specification.Key)).ToArray();
                if (matches.Length != 1 || Field(matches[0], "m_nReferenceID") is not ulong reference || reference == 0)
                    throw Unsupported("矩形实例的尺寸手柄缺失或重复。");
                var min = Offsets(matches[0], "m_vDeltaMin");
                var max = Offsets(matches[0], "m_vDeltaMax");
                var written = new HashSet<(string, int)>();
                foreach (var control in specification)
                {
                    if (!written.Add((control.Field, control.Component))) throw Unsupported("矩形档案重复绑定手柄分量。");
                    var delta = (control.Field == "m_vDeltaMin" ? min : max)[control.Component];
                    var value = control.Field == "m_vDeltaMin" ? control.DefaultValue - delta : control.DefaultValue + delta;
                    CheckSize(control, control.Locator, value);
                    handles.Add(control, new(control, matches[0], value));
                }
                for (var i = 0; i < 3; i++)
                    if ((!written.Contains(("m_vDeltaMin", i)) && !(MathF.Abs(min[i]) <= 0.001f)) ||
                        (!written.Contains(("m_vDeltaMax", i)) && !(MathF.Abs(max[i]) <= 0.001f)))
                        throw Unsupported("矩形实例含未登记的手柄位移。");
            }
        }
        var w = Vector3.TransformNormal(Axis(profile.Frame.WidthAxis), pose);
        var h = Vector3.TransformNormal(Axis(profile.Frame.HeightAxis), pose);
        var normal = Vector3.Cross(w, h);
        var center = origin - normal * profile.Frame.SurfaceOffset + w * handles[width].Dimension / 2 + h * handles[height].Dimension / 2;
        return new(center, w, h, normal, angles, handles[width], handles[height]);
    }

    private static bool MatchesPath(Element config, SmartPropControl control) =>
        Field(config, "elementPath") is IList<int> path && path.SequenceEqual(control.ElementPath);

    private static void RequireDefaultPitch(Element node, string? parameter)
    {
        if (parameter is null) return;
        var data = RequireElement(node, "nodeData");
        if (Field(data, "parameters") is not Element { Stub: false } parameters ||
            Field(parameters, "values") is not IList<Element> entries || entries.Any(entry => entry is null || entry.Stub))
            throw Unsupported("矩形实例的参数不可读。");
        var matches = entries.Select(entry => RequireElement(entry, "value"))
            .Where(value => Equals(Field(value, "parameterName"), parameter)).ToArray();
        if (matches.Length > 1 || matches.Length == 1 &&
            !(Field(matches[0], "value") is float angle && MathF.Abs(angle) <= 0.001f))
            throw Unsupported("当前只支持资产内部倾角为零的矩形改尺寸。");
    }

    private static bool PassiveConfiguration(Element config)
    {
        if (Field(config, "m_LocatorConfig") is not IList<Element> wrappers) return false;
        foreach (var wrapper in wrappers)
        {
            if (wrapper is null || wrapper.Stub) return false;
            var locator = RequireElement(wrapper, "value");
            if (locator.Any(field => field.Key is not ("m_LocatorName" or "m_nReferenceID") &&
                !(field.Key == "m_flDeltaValue" && field.Value is float turn && MathF.Abs(turn) <= 0.001f)))
                return false;
        }
        return true;
    }

    private static IList<float> Offsets(Element locator, string field) => Field(locator, field) switch
    {
        null => new float[3], // Hammer omits all-zero endpoint arrays.
        IList<float> { Count: 3 } values => values,
        _ => throw Unsupported("矩形实例的尺寸手柄位移字段不可读。")
    };

    private static Vector3[] Corners(AnchoredPlacement.Surface surface, Vector3 center, Vector3 w, Vector3 h, float width, float height)
    {
        var dw = w * width / 2;
        var dh = h * height / 2;
        Vector3[] corners = [center - dw - dh, center + dw - dh, center + dw + dh, center - dw + dh];
        foreach (var corner in corners) surface.RequireContact(corner);
        return corners;
    }

    private static Vector3 Origin(Vector3 corner, Vector3 normal, SmartPropProfile profile)
    {
        var origin = corner + normal * profile.Frame.SurfaceOffset;
        if (!PathGeometry.InBounds(origin))
            throw new QueryException("PLACEMENT_NOT_SUPPORTED", "矩形资产原点超出地图坐标范围。");
        return origin;
    }

    private static SmartPropControl Control(SmartPropProfile profile, string key)
    {
        if (profile.Controls.GetValueOrDefault(key) is not { ElementPath.Length: > 0, Component: >= 0 and <= 2,
            Field: "m_vDeltaMin" or "m_vDeltaMax" } control)
            throw SmartPropInstance.Unsupported($"矩形档案缺少有效的 {key} 尺寸手柄。");
        return control;
    }

    private static void CheckSize(SmartPropControl control, string key, float dimension)
    {
        if (!float.IsFinite(dimension) || dimension < control.Min || dimension > control.Max)
            throw new QueryException("SMARTPROP_RECT_SIZE_INVALID", $"{key} 须在 {control.Min}–{control.Max} Hammer 单位内。");
    }

    private static (SmartPropControl Control, float Delta) Size(SmartPropProfile profile, string key, float dimension)
    {
        var control = Control(profile, key);
        CheckSize(control, key, dimension);
        return (control, control.Field == "m_vDeltaMin" ? control.DefaultValue - dimension : dimension - control.DefaultValue);
    }

    private static SmartPropLocator Locator(string name, IEnumerable<(SmartPropControl Control, float Delta)> values,
        ulong reference)
    {
        float[] min = new float[3], max = new float[3];
        var written = new HashSet<(string, int)>();
        foreach (var (control, delta) in values)
        {
            if (!written.Add((control.Field, control.Component)))
                throw SmartPropInstance.Unsupported("矩形档案重复绑定同一尺寸手柄分量。");
            (control.Field == "m_vDeltaMin" ? min : max)[control.Component] = delta;
        }
        return new(name, reference, min, max);
    }

    private static Vector3 Axis(string? name) => name switch
    {
        "+X" => Vector3.UnitX, "-X" => -Vector3.UnitX,
        "+Y" => Vector3.UnitY, "-Y" => -Vector3.UnitY,
        "+Z" => Vector3.UnitZ, "-Z" => -Vector3.UnitZ,
        _ => throw SmartPropInstance.Unsupported("矩形档案缺少局部轴。")
    };
}
