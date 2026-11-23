using ValveKeyValue;

internal static class SmartPropData
{
    private static KVObject? Get(KVObject node, string key) => node.TryGetValue(key, out var value) ? value : null;
    private static string? Text(KVObject node, string key) => Get(node, key) is { ValueType: KVValueType.String } value ? (string)value : null;
    private static int? Id(KVObject node) => Get(node, "m_nElementID") switch
    {
        { ValueType: KVValueType.Int32 } value => (int)value,
        { ValueType: KVValueType.UInt32 } value when (uint)value <= int.MaxValue => (int)(uint)value,
        _ => null,
    };
    private static IEnumerable<KVObject> Items(KVObject node, string key) => Get(node, key) is { IsArray: true } array ? array.Values : [];

    private static object? Raw(KVObject? value) => value?.ValueType switch
    {
        KVValueType.String => (string)value,
        KVValueType.Boolean => (bool)value,
        KVValueType.Int32 => (int)value,
        KVValueType.FloatingPoint or KVValueType.FloatingPoint64 => double.IsFinite((double)value) ? (double)value : null,
        KVValueType.Array => value.Values.Select(Raw).ToArray(),
        KVValueType.Collection => value.Children.ToDictionary(field => field.Key, field => Raw(field.Value)),
        _ => null,
    };

    private sealed record Axis(string Field, int Component, string? OutputVariable, object? Default);
    private sealed record Handle(string Kind, int? ElementId, int[] ElementPath, string Locator,
        Axis[] Axes, Dictionary<string, string> OutputVariables, object? RotationAxis, object? InitialValue,
        Dictionary<string, object?> RawFields);

    private static Handle ReadHandle(KVObject node, string kind, int[] elementPath)
    {
        var axes = new List<Axis>();
        if (kind == "CreateSizer")
            foreach (var side in new[] { "Min", "Max" })
                foreach (var (axis, index) in "XYZ".Select((axis, index) => (axis, index)))
                {
                    var output = Text(node, "m_OutputVariable" + side + axis);
                    var initial = Raw(Get(node, "m_flInitial" + side + axis));
                    if (output is not null || initial is not null) axes.Add(new($"m_vDelta{side}", index, output, initial));
                }
        var raw = node.Children.Where(field => field.Key != "_editor")
            .ToDictionary(field => field.Key, field => Raw(field.Value));
        var outputs = raw.Where(field => field.Key.StartsWith("m_OutputVariable", StringComparison.Ordinal) && field.Value is string)
            .ToDictionary(field => field.Key, field => (string)field.Value!);
        return new(kind, Id(node) ?? (elementPath.Length > 0 ? elementPath[^1] : null),
            elementPath, Text(node, "m_Name") ?? "", axes.ToArray(), outputs,
            Raw(Get(node, "m_vRotationAxis")), Raw(Get(node, "m_flInitialAngle") ?? Get(node, "m_InitialTransform")), raw);
    }

    internal static object Extract(KVObject root)
    {
        if (Text(root, "generic_data_type") != "CSmartPropRoot" && Text(root, "_class") != "CSmartPropRoot")
            throw new InvalidDataException("DATA is not a SmartProp root.");
        var observed = new SortedSet<string>(StringComparer.Ordinal);
        var models = new SortedSet<string>(StringComparer.Ordinal);
        var handles = new List<Handle>();
        var choices = new List<object>();
        var paths = new List<object>();
        var pathNames = new HashSet<string>(StringComparer.Ordinal);
        var visits = 0;
        void Walk(KVObject node, int[] elementPath, int depth)
        {
            if (++visits > 200000 || depth > 96) throw new InvalidDataException("SmartProp tree exceeds extraction limits.");
            if (node.ValueType == KVValueType.String)
            {
                var text = (string)node;
                if (text.StartsWith("models/", StringComparison.Ordinal) && text.EndsWith(".vmdl", StringComparison.Ordinal)) models.Add(text);
                return;
            }
            if (node.IsArray || !node.IsCollection)
            {
                foreach (var value in node.Values) Walk(value, elementPath, depth + 1);
                return;
            }
            var cls = Text(node, "_class");
            if (cls is not null) observed.Add(cls);
            if (cls?.StartsWith("CSmartPropElement_", StringComparison.Ordinal) == true && Id(node) is int element)
                elementPath = [.. elementPath, element];
            if (cls is "CSmartPropOperation_CreateSizer" or "CSmartPropOperation_CreateRotator" or "CSmartPropOperation_CreateLocator")
                handles.Add(ReadHandle(node, cls["CSmartPropOperation_".Length..], elementPath));
            if (cls == "CSmartPropElement_PickOne")
                choices.Add(new { elementId = Id(node), elementPath, optionCount = Items(node, "m_Children").Count() });
            if (cls == "CSmartPropElement_PlaceOnPath")
            {
                var name = Text(node, "m_PathName");
                if (!string.IsNullOrEmpty(name)) pathNames.Add(name);
                paths.Add(new { elementId = Id(node), elementPath, name });
            }
            foreach (var (key, value) in node.Children)
                if (key != "_editor") Walk(value, elementPath, depth + 1);
        }
        Walk(root, [], 0);
        var parameters = Items(root, "m_Variables")
            .Where(node => Get(node, "m_bExposeAsParameter") is { ValueType: KVValueType.Boolean } expose && (bool)expose)
            .Select(node => new { id = Id(node), name = Text(node, "m_VariableName"),
                type = Text(node, "_class") is string cls && cls.StartsWith("CSmartPropVariable_", StringComparison.Ordinal)
                    ? cls["CSmartPropVariable_".Length..] : null,
                @default = Raw(Get(node, "m_DefaultValue")),
                min = Raw(Get(node, "m_flParamaterMinValue") ?? Get(node, "m_nParamaterMinValue")),
                max = Raw(Get(node, "m_flParamaterMaxValue") ?? Get(node, "m_nParamaterMaxValue")) }).ToArray();
        var classNames = observed.Where(name => !name.StartsWith("CSmartPropVariable_", StringComparison.Ordinal) &&
                !name.StartsWith("CSmartPropSelectionCriteria_", StringComparison.Ordinal))
            .Append("CSmartPropRoot").Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        return new { classNames, parameters, handles, choices, models, observedClasses = observed,
            pathReference = pathNames.Count == 1 ? pathNames.Single() : null, paths,
            features = new { placeOnPath = paths.Count != 0, fitOnLine = observed.Contains("CSmartPropElement_FitOnLine"),
                nestedSmartProp = observed.Contains("CSmartPropElement_SmartProp"),
                usesTrace = observed.Any(name => name.StartsWith("CSmartPropOperation_Trace", StringComparison.Ordinal)) } };
    }
}
