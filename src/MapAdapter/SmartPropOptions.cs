using System.Text.Json;
using Datamodel;
using static Cs2MapAdapter.SmartPropInstance;

namespace Cs2MapAdapter;

internal static class SmartPropOptions
{
    internal static bool Requested(JsonElement operation) => operation.TryGetProperty("parameters", out _) ||
        operation.TryGetProperty("variant", out _) || operation.TryGetProperty("seed", out _);

    private static object ParameterValue(string name, SmartPropParameterProfile definition, JsonElement value)
    {
        var invalid = new QueryException("SMARTPROP_PARAMETER_INVALID", $"参数 {name} 的类型或数值超出登记范围。");
        object typed = definition.Type switch
        {
            "bool" when value.ValueKind is JsonValueKind.True or JsonValueKind.False => value.GetBoolean(),
            "int" when value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var integer) => integer,
            "float" when value.ValueKind == JsonValueKind.Number && value.TryGetSingle(out var number) && float.IsFinite(number) => number,
            "string" when value.ValueKind == JsonValueKind.String && value.GetString() is { Length: <= 256 } text => text,
            _ => throw invalid,
        };
        if (typed is int or float)
        {
            var numeric = value.GetDouble();
            if (numeric < definition.Min || numeric > definition.Max) throw invalid;
        }
        return typed;
    }

    private static Element? FindValue(IList<Element> entries, Func<Element, bool> matches, string label)
    {
        if (entries.Any(entry => entry is not { Stub: false, ClassName: "DmElement" }))
            throw Unsupported("输入列表含有无法识别的元素。");
        var results = entries.Select(entry => RequireElement(entry, "value")).Where(matches).ToArray();
        if (results.Length > 1) throw Unsupported($"{label} 存在重复输入。");
        return results.SingleOrDefault();
    }

    private static Element AppendValue(MapDocument doc, IList<Element> entries, Func<Guid> id)
    {
        var wrapper = new Element(doc.Data, $"array_{entries.Count}", id(), "DmElement");
        var fields = new Element(doc.Data, "value", id(), "DmElement");
        wrapper["value"] = fields;
        entries.Add(wrapper);
        return fields;
    }

    internal static bool Apply(MapDocument doc, Element node, JsonElement operation, Func<Guid> id, bool editing)
    {
        var asset = Field(node, "smartPropFilename") as string;
        var profile = SmartPropProfiles.Find(asset) ?? throw new QueryException("SMARTPROP_PROFILE_NOT_FOUND", "该资产未登记可编辑输入。");
        if (!Equals(Field(node, "evaluationLocked"), false)) throw Unsupported("SmartProp 求值已锁定。");
        var config = RequireConfiguration(node, profile);
        if (editing) RequireSingleOwner(doc, node.ID);
        var changed = false;

        if (operation.TryGetProperty("parameters", out var requested))
        {
            var parameters = RequireElement(RequireElement(node, "nodeData"), "parameters");
            if (Field(parameters, "values") is not IList<Element> entries || entries.Count > 128 ||
                requested.ValueKind != JsonValueKind.Object || requested.EnumerateObject().Count() is < 1 or > 32)
                throw Unsupported("无法识别参数值列表。");
            if (editing) RequireSingleOwner(doc, parameters.ID);
            foreach (var (name, value) in requested.EnumerateObject().Select(field => (field.Name, field.Value)))
            {
                var definition = profile.Parameters?.GetValueOrDefault(name) ??
                    throw new QueryException("SMARTPROP_PARAMETER_INVALID", $"参数 {name} 未登记为可覆盖输入。");
                var typed = ParameterValue(name, definition, value);
                var existing = FindValue(entries, fields => Equals(Field(fields, "parameterName"), name) ||
                    Equals(Field(fields, "parameterID"), definition.Id), name);
                if (existing is not null)
                {
                    if (!Equals(Field(existing, "parameterName"), name) || !Equals(Field(existing, "parameterID"), definition.Id) ||
                        Field(existing, "value")?.GetType() != typed.GetType())
                        throw Unsupported($"既有参数 {name} 的 ID、名称或 DMX 类型与档案不一致。");
                    if (Equals(existing["value"], typed)) continue;
                    if (editing) RequireSingleOwner(doc, existing.ID);
                }
                var fields = existing ?? AppendValue(doc, entries, id);
                if (existing is null)
                {
                    fields["parameterID"] = definition.Id;
                    fields["parameterName"] = name;
                }
                fields["value"] = typed;
                changed = true;
            }
        }

        if (operation.TryGetProperty("variant", out var variant))
        {
            var name = variant.GetString()!;
            var choice = profile.Variants?.GetValueOrDefault(name) ??
                throw new QueryException("SMARTPROP_VARIANT_INVALID", $"变体 {name} 未在资产档案中登记。");
            var existing = FindValue(config, fields => Field(fields, "elementPath") is IEnumerable<int> ids &&
                ids.SequenceEqual(choice.ElementPath), name);
            if (!Equals(existing is null ? null : Field(existing, "choiceValue"), choice.Choice))
            {
                if (editing) RequireSingleOwner(doc, existing?.ID ?? RequireElement(node, "nodeData").ID);
                var fields = existing ?? AppendValue(doc, config, id);
                if (existing is null)
                {
                    fields["elementPath"] = new IntArray(choice.ElementPath);
                    fields["randomSeed"] = int.MinValue;
                    fields["m_LocatorConfig"] = new ElementArray();
                }
                fields["choiceValue"] = choice.Choice;
                changed = true;
            }
        }

        if (operation.TryGetProperty("seed", out var seed))
        {
            if (!seed.TryGetInt32(out var value) || value < 0)
                throw new QueryException("SMARTPROP_PARAMETER_INVALID", "SmartProp 随机种子须为非负 int32。");
            if (!Equals(Field(node, "randomSeed"), value))
            {
                node["randomSeed"] = value;
                changed = true;
            }
        }
        return changed;
    }

    internal static (Guid Id, object Details) Edit(MapDocument doc, JsonElement operation, JsonElement saved)
    {
        var node = Read(doc, operation.GetProperty("objectId").GetGuid());
        if (!IsWorldChild(doc, node)) throw Unsupported("参数编辑需要 world 直属的 SmartProp。");
        var replay = saved.ValueKind != JsonValueKind.Undefined;
        var expected = replay ? saved.GetProperty("allocatedIds").EnumerateArray().Select(item => item.GetGuid()).ToArray() : [];
        var used = doc.Data.AllElements.Select(element => element.ID).ToHashSet();
        used.Add(doc.Data.PrefixElementId);
        var ids = new List<Guid>();
        Guid Allocate()
        {
            var id = replay && ids.Count < expected.Length ? expected[ids.Count] : replay ? Guid.Empty : Guid.NewGuid();
            if (id == Guid.Empty || !used.Add(id)) throw new QueryException("PLAN_INVALID", "SmartProp 输入标识无效或冲突。");
            ids.Add(id);
            return id;
        }
        if (!Apply(doc, node, operation, Allocate, true)) throw new QueryException("NO_CHANGE", "SmartProp 输入已符合请求。");
        if (replay && expected.Length != ids.Count) throw new QueryException("PLAN_INVALID", "SmartProp 输入标识数量不符。");
        return (node.ID, new { asset = Field(node, "smartPropFilename"), allocatedIds = ids });
    }
}
