import { z } from 'zod';
import { blendMaterialHint, catalogMaterialHint, developmentMaterials, texturedMaterialHint } from './surface-materials.js';
import { guid, patchVector, AppError, snapshot } from './schemas.js';
import { placeModel, createEntity } from './point-entities.js';
import { createBox, buttonFields, soundEntityUpdates } from './extended-points.js';
import { assetOperation, inspectRegisteredScript, scriptResource } from './script-asset-edits.js';
import { createStairs, createWorldBox, createWorldFace, createWorldWedge } from './world-geometry.js';
import { project, type Config } from './config.js';
import { discoveredHash, modelHash, particleHash } from './model-assets.js';
import { updateEnvironment } from './environment.js';
import { editSmartProp, isSmartPropOperation, isSmartPropPlacement, placeLinearSmartProp,
  placeNativeSmartProp, placeSmartProp, resizeLinearSmartProp, verifiedSmartProp } from './smart-props.js';
import { expandKitRoute, placeKitModel, registeredKitModelHash } from './smart-prop-kits.js';
import { placePropOnFace, placePropRow } from './anchored-placement.js';
import { bridgeMeshBoundaries, cutRectangularOpening, extrudeMeshFace, meshPair, splitMeshFace } from './mesh-topology-edits.js';
import { createWorldCable, placePropsAlongPath } from './path-geometry.js';
import { createWaterSurface, drainpipeModels, fitWindowTrim, ladderClip, ladderMaterial, placeClimbableLadder,
  placeDrainpipeRun, placeFountainJet, placeRailingRun } from './streetscape.js';
import { importResources, importSelection, inspectImport } from './selection-import.js';
import { modelPath } from './model-schemas.js';

export const minBatchSteps = 1;
export const maxBatchSteps = 32;
export const batchAlias = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const ref = z.union([guid, z.string().regex(/^@[A-Za-z][A-Za-z0-9_]{0,63}$/)]);
const curved = { coordinateSpace: z.literal('local'), origin: patchVector, angles: patchVector.optional(),
  material: z.enum(developmentMaterials),
  segments: z.int().min(3).max(24) };
const size = z.number().min(1).max(8192);
const staticOverlay = z.strictObject({ type: z.literal('place_static_overlay'), coordinateSpace: z.literal('local'),
  origin: patchVector.describe('投影体局部原点；样本中投影面位于旋转后 local +Z 的深度中点。'),
  angles: patchVector.describe('QAngle：pitch、yaw、roll；投影方向和外观仍需 Hammer 或游戏确认。'),
  width: size, height: size, projectionFar: size.describe('投影深度，范围 1–8192。'),
  material: z.string().max(256).regex(/^materials\/(?:[\w-]+\/)*[\w-]+\.vmat$/).describe('已登记资源来源中的覆盖贴图材质；自动校验哈希。') });
const cylinder = z.strictObject({ ...curved, type: z.literal('create_world_cylinder'), radius: size, height: size });
const arch = z.strictObject({ ...curved, type: z.literal('create_world_arch'), innerRadius: size, outerRadius: size,
  depth: size, sweepDegrees: z.number().min(15).max(180) }).refine(v => v.outerRadius - v.innerRadius >= 1);
const create = z.union([createWorldBox, createWorldWedge, createWorldFace, createStairs, cylinder, arch, createWorldCable,
  createWaterSurface, fitWindowTrim, placeClimbableLadder, placeRailingRun,
  placeDrainpipeRun, placeFountainJet,
  importSelection, staticOverlay,
  placeSmartProp, placeLinearSmartProp, placeKitModel, placePropOnFace, placePropRow, placePropsAlongPath, createEntity, createBox, placeModel,
  z.strictObject({ type: z.literal('create_point_entity'), coordinateSpace: z.literal('local'), className: z.literal('point_script'),
    targetName: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/), origin: patchVector })]);
const update = { type: z.literal('update_entity'), coordinateSpace: z.literal('local'), entityId: ref };
const selection = z.array(guid).min(1).max(32).refine(ids => new Set(ids.map(id => id.toLowerCase())).size === ids.length);
export { meshPair };
const placement = { objectIds: selection, coordinateSpace: z.literal('world'), pivot: patchVector,
  angles: patchVector, translation: patchVector };
const entityName = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const projection = z.strictObject({
  anchor: z.array(z.number().min(-32768).max(32768)).length(3),
  uDirection: z.array(z.number().min(-1).max(1)).length(3),
  tileSize: z.array(z.number().min(1).max(32768)).length(2),
  offset: z.array(z.number().min(-1024).max(1024)).length(2).optional(),
  rotationDegrees: z.number().min(-360).max(360).optional(),
});
const editMeshFaces = z.strictObject({
  type: z.literal('edit_mesh_faces'),
  selection: z.array(z.strictObject({
    meshId: guid, topologyHash: snapshot,
    faceIds: z.array(z.number().int().min(0).max(127)).min(1).max(32)
      .refine(ids => new Set(ids).size === ids.length),
  })).min(1).max(8).refine(targets =>
    new Set(targets.map(t => t.meshId.toLowerCase())).size === targets.length &&
    targets.reduce((total, t) => total + t.faceIds.length, 0) <= 32),
  material: z.string().min(1).max(256).describe(texturedMaterialHint).optional(),
  projection: projection.describe('使用世界坐标。省略 material 时，原面材质也须满足该操作的纹理尺寸要求。').optional(),
}).refine(v => v.material !== undefined || v.projection !== undefined);
const brushPoint = z.array(z.number().min(-32768).max(32768)).length(3);
const paintMeshBlend = z.strictObject({
  type: z.literal('paint_mesh_blend'), meshId: guid, topologyHash: snapshot,
  coordinateSpace: z.literal('mesh_local'),
  faceIds: z.array(z.int().min(0).max(127)).min(1).max(8)
    .refine(ids => new Set(ids).size === ids.length),
  material: z.string().max(256).regex(/^materials\/(?:[\w-]+\/)*[\w-]+\.vmat$/).describe(blendMaterialHint),
  subdivisionLevel: z.int().min(1).max(5).optional(),
  brush: z.strictObject({
    start: brushPoint, end: brushPoint.optional(),
    radius: z.number().min(1).max(8192), hardness: z.number().min(0).max(1),
    strength: z.number().min(0).max(1), mode: z.enum(['paint', 'erase', 'replace']).optional(),
  }),
});
const edit = z.union([
  editMeshFaces, paintMeshBlend,
  extrudeMeshFace, splitMeshFace, bridgeMeshBoundaries, cutRectangularOpening,
  editSmartProp, resizeLinearSmartProp,
  updateEnvironment.safeExtend({ entityId: ref }),
  z.strictObject({ type: z.literal('transform_objects'), ...placement }),
  z.strictObject({ type: z.literal('copy_objects'), ...placement, nameSuffix: z.string().regex(/^[A-Za-z0-9_-]{1,48}$/) }),
  z.strictObject({ type: z.literal('delete_objects'), objectIds: selection.describe(
    '选择 world 或普通组直属的实体、网格、组、同图实例、SmartProp、原生路径或静态 Overlay UUID。引用中的路径需与引用者一起删除。不能同时选祖先与后代，刷实体内的网格须随实体删除。') }),
  z.strictObject({ type: z.literal('join_static_meshes'), objectIds: meshPair }),
  z.strictObject({ type: z.literal('mirror_meshes'), coordinateSpace: z.literal('world'), objectIds: selection.max(8),
    topologyHashes: z.array(snapshot).min(1).max(8),
    plane: z.strictObject({ axis: z.enum(['x', 'y', 'z']), offset: z.number().min(-32768).max(32768) }),
  }).refine(op => op.objectIds.length === op.topologyHashes.length),
  z.strictObject({ type: z.literal('sculpt_ground'), objectId: guid, topologyHash: snapshot, coordinateSpace: z.literal('local'),
    center: z.array(z.number().min(-32768).max(32768)).length(2),
    radius: z.number().min(48).max(512), heightDelta: z.number().min(-64).max(64),
  }).refine(v => Math.abs(v.heightDelta) >= 1 && Math.abs(v.heightDelta) <= v.radius / 4),
  z.strictObject({ type: z.literal('rename_entity'), entityId: guid, newName: entityName }),
  z.strictObject({ type: z.literal('edit_world_box'), objectId: guid, anchor: z.literal('center'),
    size: patchVector.optional(), material: z.string().max(256).describe(catalogMaterialHint).optional() }).refine(v => v.size || v.material),
  z.strictObject({ ...update, className: z.literal('func_button'), ...buttonFields }),
  z.strictObject({ ...update, className: z.literal('prop_dynamic'), origin: patchVector.optional(), angles: patchVector.optional(),
    solid: z.union([z.literal(0), z.literal(6)]).optional(), parentButtonId: ref.optional(), parentMoverId: ref.optional() }),
  ...soundEntityUpdates(ref),
  assetOperation.extend({ entityId: ref, oldAsset: z.literal('') }),
  z.strictObject({ type: z.literal('add_connection'), sourceEntityId: ref, targetEntityId: ref,
    parameter: z.string().min(1).max(256).regex(/^[^\x00-\x1F\x7F]+$/) }),
]);
export const batchOperation = z.strictObject({ type: z.literal('compose'), steps: z.array(z.union([
  z.strictObject({ alias: batchAlias.optional(), operation: create }), z.strictObject({ operation: edit }),
])).min(minBatchSteps).max(maxBatchSteps) });
type Batch = z.infer<typeof batchOperation>;
export function expandSmartPropRoutes(batch: Batch): Batch {
  const steps = batch.steps.flatMap((step): Batch['steps'] => {
    const op = step.operation;
    if (op.type !== 'place_smartprop' || op.fit.kind !== 'kit_route') return [step];
    const stem = 'alias' in step ? step.alias : undefined;
    return expandKitRoute(op.fit).map((placement, index) => {
      const name = stem && (index === 0 ? stem : `${stem}_${index + 1}`);
      if (name && !batchAlias.safeParse(name).success)
        throw new AppError('ALIAS_INVALID', '套件展开后别名超出长度限制。');
      const operation = placement.type === 'place_kit_model' ? placement : placeNativeSmartProp.parse(placement);
      return { operation, ...(name ? { alias: name } : {}) };
    });
  });
  if (steps.length > maxBatchSteps)
    throw new AppError('SMARTPROP_KIT_ROUTE_UNSUPPORTED', `套件展开后 compose 超过 ${maxBatchSteps} 个步骤。`);
  return { ...batch, steps };
}
export const batchFields = { schemaVersion: z.literal(10), operation: batchOperation,
  steps: z.array(z.object({ operation: z.record(z.string(), z.unknown()), objectId: guid,
    // Adapter replays and compares the operation-specific allocation and field evidence.
    detail: z.record(z.string(), z.unknown()) })).min(minBatchSteps).max(maxBatchSteps), aliases: z.record(z.string(), guid) };
export const batchResources = z.object({ models: z.record(z.string(), snapshot), scripts: z.record(z.string(),
  scriptResource.extend({ scriptInputSnapshotId: snapshot })), smartProps: z.record(z.string(), snapshot).optional(),
  particles: z.record(z.string(), snapshot).optional(),
  imports: z.array(importResources).optional() });

export const batchPreview = z.object({ ...batchFields, snapshotId: snapshot });
export async function inspectBatchMaterials(config: Config, projectId: string, batch: z.infer<typeof batchOperation>, names: string[]) {
  const materials = new Set(names);
  for (const { operation: op } of batch.steps) {
    if (op.type === 'create_water_surface' || op.type === 'place_static_overlay') materials.add(op.material);
    if (op.type === 'place_climbable_ladder') {
      materials.add(ladderClip);
      materials.add(ladderMaterial);
    }
  }
  return Object.fromEntries(await Promise.all([...materials].map(async name =>
    [name, await discoveredHash(config, projectId, name)])));
}
export async function inspectBatch(config: Config, input: { projectId: string; mapId: string; profileId?: string },
  batch: z.infer<typeof batchPreview>) {
  const p = project(config, input.projectId);
  const models: Record<string,string> = {};
  const smartProps: Record<string,string> = {};
  const particles: Record<string,string> = {};
  const scripts: z.infer<typeof batchResources>['scripts'] = {};
  const registrations = new Map<string, string[]>();
  const imports = [];
  for (const [i, step] of batch.steps.entries()) {
    const op = step.operation;
    try {
      if (op.type === 'place_kit_model') {
        const { kit, model } = placeKitModel.parse(op);
        const expected = registeredKitModelHash(kit, model);
        if (!expected) throw new AppError('SMARTPROP_KIT_ROUTE_UNSUPPORTED', '模型未在指定套件登记。');
        const hash = models['prop_static/' + model] ??= await modelHash(config, p.projectId, 'prop_static', model);
        if (hash !== expected) throw new AppError('SMARTPROP_RESOURCE_CHANGED', '套件模型版本变化，请重新核对接口。');
        continue;
      }
      if (op.type === 'import_selection') {
        imports.push(await inspectImport(config, p.projectId, importSelection.parse(op), step.detail));
        continue;
      }
      if (op.type === 'place_drainpipe_run')
        for (const model of drainpipeModels) models['prop_static/' + model] ??= await modelHash(config, p.projectId, 'prop_static', model);
      if (op.type === 'place_fountain_jet' && typeof op.effect === 'string')
        particles[op.effect] ??= await particleHash(config, p.projectId, op.effect);
      if (op.type === 'place_climbable_ladder' && op.visualAsset || op.type === 'place_railing_run' && op.assetKit) {
        const { modelParts } = z.object({ modelParts: z.array(z.object({ model: modelPath })).min(1) }).parse(step.detail.streetscape);
        for (const { model } of modelParts) models['prop_static/' + model] ??= await modelHash(config, p.projectId, 'prop_static', model);
      }
      if (op.type === 'create_entity' && op.model) {
        const model = placeModel.parse(op);
        const key = model.className + '/' + model.model;
        models[key] ??= await modelHash(config, p.projectId, model.className, model.model);
      }
      if (op.type === 'place_prop_row' || op.type === 'place_prop_on_face') {
        const placement = (op.type === 'place_prop_row' ? placePropRow : placePropOnFace).parse(op);
        const model = placement.model;
        models['prop_static/' + model] ??= await modelHash(config, p.projectId, 'prop_static', model);
      }
      if (op.type === 'place_props_along_path') {
        const { model } = placePropsAlongPath.parse(op);
        models['prop_static/' + model] ??= await modelHash(config, p.projectId, 'prop_static', model);
      }
      if (isSmartPropOperation(op.type)) {
        const name = isSmartPropPlacement(op.type) ? op.asset : step.detail.asset;
        if (typeof name !== 'string' || !Object.hasOwn(smartProps, name)) {
          const { asset, hash } = await verifiedSmartProp(config, p.projectId, name);
          smartProps[asset] = hash;
        }
      }
      const asset = op.type === 'set_script_asset' ? op.newAsset : step.detail.scriptAsset;
      if (typeof asset !== 'string') continue;
      if (!registrations.has(asset)) {
        const profiles = p.analysisProfiles.filter(v => v.mapId === input.mapId && v.scriptAsset === asset &&
          (!input.profileId || input.profileId === v.profileId));
        if (profiles.length !== 1) throw new AppError('SCRIPT_MAPPING_MISMATCH', '脚本需要唯一的地图登记配置。');
        const checked = await inspectRegisteredScript(config, p, profiles[0]);
        scripts[asset] = { ...checked.newResource, scriptInputSnapshotId: checked.report.inputSnapshotId };
        registrations.set(asset, checked.registrations.map(r => r.name));
      }
      if (op.type === 'add_connection' && registrations.get(asset)!.filter(n => n === op.parameter).length !== 1)
        throw new AppError('SCRIPT_REGISTRATION_UNRESOLVED', '回调缺少唯一注册。');
    } catch (e) {
      throw new AppError(e instanceof AppError ? e.code : 'RESOURCE_CHECK_FAILED', `步骤 ${i+1} (${op.type})：${e instanceof Error ? e.message : e}`);
    }
  }
  return { models, scripts, ...(Object.keys(smartProps).length > 0 ? { smartProps } : {}),
    ...(Object.keys(particles).length ? { particles } : {}),
    ...(imports.length ? { imports } : {}) };
}
