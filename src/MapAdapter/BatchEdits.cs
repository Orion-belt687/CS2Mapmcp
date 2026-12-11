using System.Text.Json;
using System.Text.Json.Nodes;

namespace Cs2MapAdapter;

internal sealed record BatchStep(JsonElement Operation, Guid ObjectId, JsonElement Detail);
internal sealed record BatchPlan(int SchemaVersion, string SnapshotId, JsonElement Operation,
    List<BatchStep> Steps, Dictionary<string, Guid> Aliases);

internal static class BatchEdits
{
    internal static bool Requested(JsonElement op) => op.GetProperty("type").GetString() == "compose"
        && op.GetProperty("steps").GetArrayLength() > 0 && op.GetProperty("steps")[0].TryGetProperty("operation", out _);
    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value, JsonFiles.Options);

    internal static BatchPlan Build(MapDocument doc, JsonElement input, bool replay)
    {
        ConnectionEdits.ValidateDocument(doc, input);
        var op = input.GetProperty("operation");
        var requests = op.GetProperty("steps");
        if (requests.GetArrayLength() is < 1 or > 32) throw new QueryException("INVALID_ARGUMENT", "批量计划支持 1–32 步。");
        var aliases = new Dictionary<string, Guid>(StringComparer.Ordinal);
        var results = new List<BatchStep>();
        foreach (var step in requests.EnumerateArray())
        {
            int index = results.Count;
            var body = JsonNode.Parse(step.GetProperty("operation").GetRawText())!.AsObject();
            var type = (string?)body["type"];
            try
            {
                foreach (var field in new[] { "entityId", "parentButtonId", "parentMoverId", "sourceEntityId", "targetEntityId" })
                {
                    if ((string?)body[field] is not string reference || !reference.StartsWith('@')) continue;
                    if (!aliases.TryGetValue(reference[1..], out var id))
                        throw new QueryException("ALIAS_INVALID", $"找不到先前定义的别名 {reference}。");
                    body[field] = id.ToString();
                }
                var resolved = Json(body);
                var saved = replay ? input.GetProperty("steps")[index].GetProperty("detail") : default;
                var request = Json(new { snapshotId = doc.FileHash, operation = resolved, details = replay ? (JsonElement?)saved : null });
                Guid root;
                JsonElement detail;
                switch (type)
                {
                    case "import_selection":
                        var sourceMapId = resolved.GetProperty("sourceMapId").GetString()!;
                        if (!input.TryGetProperty("importPaths", out var paths) || !paths.TryGetProperty(sourceMapId, out var from))
                            throw new QueryException("IMPORT_SOURCE_INVALID", "跨图源路径须由 MCP 地图配置解析。");
                        (root, var imported) = SelectionImport.Apply(doc, resolved, saved, from.GetString()!);
                        detail = Json(imported);
                        break;
                    case "transform_objects": case "copy_objects": case "delete_objects": case "rename_entity":
                    case "edit_world_box": case "join_static_meshes": case "sculpt_ground": case "mirror_meshes":
                    case "extrude_mesh_face": case "split_mesh_face": case "bridge_mesh_boundaries": case "cut_rectangular_opening":
                        (root, detail) = LayoutEdits.Apply(doc, resolved, saved);
                        break;
                    case "edit_mesh_faces":
                        (root, var surfaceChanges) = MeshSurfaceEdits.Apply(doc, resolved);
                        detail = Json(new { changes = surfaceChanges });
                        break;
                    case "paint_mesh_blend":
                        (root, var paintChanges) = MeshBlendEdits.Apply(doc, resolved);
                        detail = Json(paintChanges);
                        break;
                    case "resize_linear_smartprop":
                    case "edit_smartprop":
                        if (resolved.TryGetProperty("size", out _))
                        {
                            (root, var changedRect) = RectSmartProp.Edit(doc, resolved);
                            detail = Json(changedRect);
                        }
                        else if (resolved.TryGetProperty("path", out _))
                        {
                            (root, var changedPath) = PathSmartProp.Edit(doc, resolved);
                            detail = Json(changedPath);
                        }
                        else if (SmartPropOptions.Requested(resolved))
                        {
                            (root, var changedOptions) = SmartPropOptions.Edit(doc, resolved, saved);
                            detail = Json(changedOptions);
                        }
                        else
                        {
                            var resized = LinearSmartProp.Edit(doc, resolved);
                            root = resized.ObjectId;
                            detail = Json(resized);
                        }
                        break;
                    case "place_prop_on_face":
                    case "place_prop_row":
                        (root, detail) = AnchoredPlacement.Apply(doc, resolved, saved);
                        break;
                    case "place_props_along_path":
                        (root, detail) = PathPlacement.Apply(doc, resolved, saved);
                        break;
                    case "create_entity":
                    case "create_point_entity":
                    case "place_kit_model":
                        var allocation = replay ? saved : Json(PointCreation.Plan(doc, request));
                        if (!JsonElement.DeepEquals(resolved, allocation.GetProperty("operation")))
                            throw new QueryException("PLAN_INVALID", "创建参数与身份清单不符。");
                        var point = PointCreation.Apply(doc, allocation);
                        root = point.Ids.Entity;
                        detail = Json(point);
                        break;
                    case "create_world_box":
                    case "place_static_overlay":
                    case "create_world_wedge":
                    case "create_world_face":
                    case "create_water_surface":
                    case "fit_window_trim":
                    case "place_climbable_ladder":
                    case "place_railing_run":
                    case "place_fountain_jet":
                    case "place_drainpipe_run":
                    case "create_stairs":
                    case "create_world_cylinder":
                    case "create_world_arch":
                    case "create_world_cable":
                    case "place_linear_smartprop":
                    case "place_smartprop":
                        var seed = replay ? saved.GetProperty("seed").GetGuid() : Guid.NewGuid();
                        var geometry = WorldGeometry.Build(doc, request, seed).Plan;
                        root = geometry.RootId;
                        detail = Json(geometry);
                        break;
                    case "update_entity":
                        var changes = PointFields.Update(doc, request).Diff.Changes;
                        root = resolved.GetProperty("entityId").GetGuid();
                        detail = Json(new { changes });
                        break;
                    case "set_script_asset":
                        var mount = ScriptAssetEdits.Resolve(doc, request);
                        if (mount.Preview.Operation.OldAsset != "") throw new QueryException("INVALID_ARGUMENT", "批量挂载要求脚本槽为空。");
                        mount.Properties["cs_script"] = mount.Preview.Operation.NewAsset;
                        root = mount.Preview.Operation.EntityId;
                        detail = Json(mount.Preview);
                        break;
                    case "add_connection":
                        var wire = WiringEdits.Build(doc, request, replay).Details;
                        root = wire.ConnectionId;
                        detail = Json(wire);
                        break;
                    default: throw new QueryException("INVALID_ARGUMENT", "批量计划不支持该操作。");
                }
                if (step.TryGetProperty("alias", out var alias) && !aliases.TryAdd(alias.GetString()!, root))
                    throw new QueryException("ALIAS_INVALID", "计划内别名重复。");
                var result = new BatchStep(resolved, root, detail);
                if (replay && !JsonElement.DeepEquals(input.GetProperty("steps")[index], Json(result)))
                    throw new QueryException("PLAN_INVALID", "步骤身份或字段差异与计划不符。");
                results.Add(result);
            }
            catch (QueryException ex) { throw new QueryException(ex.Code, $"步骤 {index + 1} ({type})：{ex.Message}"); }
        }
        if (replay && (input.GetProperty("schemaVersion").GetInt32() != 10 ||
            input.GetProperty("steps").GetArrayLength() != results.Count || !JsonElement.DeepEquals(input.GetProperty("aliases"), Json(aliases))))
            throw new QueryException("PLAN_INVALID", "批量计划版本、步骤数或别名与重建结果不符。");
        return new(10, doc.FileHash, op.Clone(), results, aliases);
    }
}
