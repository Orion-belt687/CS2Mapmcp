import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { runProcess } from './adapter.js';
import { Config, mapPath, project } from './config.js';
import { hashFile, noLinks, patchRoot } from './patches.js';
import { AppError, applyInput, candidateOutput, guid, id, mapInput, patchVector, snapshot } from './schemas.js';
import { analyzeBindingSources } from './script-projects.js';
import { assetEvidence, assetOperation, assetPreview, inspectScriptChange } from './script-asset-edits.js';
import { digest } from './script-project-fs.js';
import { createEntity, placeModel, updateEntity } from './point-entities.js';
import { discoveredHash, modelHash, environmentResourceHash } from './model-assets.js';
import { environmentResourceNames } from './environment.js';
import { createBox } from './extended-points.js';
import { geometryFields, geometryOperation, withStairDefaults } from './world-geometry.js';
import { wiringOperation, wiringDetails, wiringEvidence, checkWiringScript } from './wiring-edits.js';
import { batchOperation, batchFields, batchPreview, batchResources, expandSmartPropRoutes, inspectBatch, inspectBatchMaterials } from './batch-edits.js';
import { checkedImportPaths } from './selection-import.js';
import { isSmartPropOperation } from './smart-props.js';

const root = path.join(patchRoot, 'edits');
const param = z.string().min(1).max(256).regex(/^[^\x00-\x1F\x7F]+$/);
const operation = z.object({ type: z.literal('update_connection'), sourceEntityId: guid, connectionId: guid,
  oldParam: param, newParam: param }).strict();
const pointOperation = z.object({ type: z.literal('create_point_entity'), className: z.literal('point_script'),
  targetName: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/), coordinateSpace: z.literal('local'), origin: patchVector }).strict();
const pointIds = z.object({ entity: guid, properties: guid, plugs: guid, pin: guid }).strict();
const pointFields = { schemaVersion: z.literal(3), operation: pointOperation, ids: pointIds, worldId: guid,
  nodeId: z.number().int().positive(), referenceId: z.string().regex(/^[1-9][0-9]{0,19}$/) };
const pointPreview = z.object({ ...pointFields, snapshotId: snapshot, randomSeed: z.number().int().nonnegative() });
const createFields = { ...pointFields, schemaVersion: z.literal(4), operation: createEntity };
const createPreview = pointPreview.extend(createFields);
const propFields = { ...pointFields, schemaVersion: z.literal(6), operation: placeModel };
const propPreview = pointPreview.extend(propFields);
const boxFields = { ...pointFields, schemaVersion: z.literal(7), operation: createBox,
  mesh: z.strictObject({ ids: z.array(guid).length(20), nodeId: z.int().positive(), referenceId: pointFields.referenceId }) };
const boxPreview = pointPreview.extend(boxFields);
const updateFields = { schemaVersion: z.literal(5), operation: updateEntity,
  changes: z.array(candidateOutput.shape.changes.element).min(1) };
const updatePreview = z.object({ ...updateFields, snapshotId: snapshot });
export const editInput = mapInput.extend({ snapshotId: snapshot, profileId: id.optional(),
  selectedMaterials: z.array(z.string().regex(/^materials\/(?:[\w-]+\/)*[\w-]+\.vmat$/).max(256)).max(32).optional(),
  operation: z.union([operation, assetOperation, pointOperation, createEntity, updateEntity, placeModel, createBox, geometryOperation, wiringOperation, batchOperation]) });
const preview = z.object({ schemaVersion: z.literal(1), snapshotId: snapshot, operation, sourceName: z.string().nullable(),
  output: z.literal('OnPressed'), targetEntityId: guid, targetName: z.string(), scriptAsset: z.string(), input: z.literal('RunScriptInput') });
const location = z.object({ file: z.string(), line: z.number().int().positive(), column: z.number().int().positive() });
const planIdentity = { planId: z.string().uuid(), projectId: id, mapId: id, profileId: id, sourcePath: z.string() };
const connectionPlan = preview.extend({ ...planIdentity,
  scriptInputSnapshotId: snapshot, oldRegistration: location, newRegistration: location }).strict();
const assetPlan = assetPreview.extend({ ...planIdentity, assets: assetEvidence }).strict();
const pointIdentity = { ...mapInput.shape, planId: planIdentity.planId, sourcePath: planIdentity.sourcePath,
  environmentResources: z.record(z.string(), snapshot).optional() };
const pointPlan = pointPreview.extend(pointIdentity).strict();
const createPlan = createPreview.extend(pointIdentity).strict();
const updatePlan = updatePreview.extend(pointIdentity).strict();
const propPlan = propPreview.extend({ ...pointIdentity, modelSha256: snapshot }).strict();
const boxPlan = boxPreview.extend(pointIdentity).strict();
const geometryPreview = z.object({ ...geometryFields, snapshotId: snapshot });
const materialEvidence = z.record(z.string(), snapshot).optional();
const geometryPlan = geometryPreview.extend({ ...pointIdentity, materialHashes: materialEvidence }).strict();
const wiringFields = { schemaVersion: z.literal(9), operation: wiringOperation, details: wiringDetails.extend({point: pointPreview.nullable()}) };
const wiringPreview = z.object({ ...wiringFields, snapshotId: snapshot });
const wiringPlan = wiringPreview.extend({ ...pointIdentity, profileId: id.optional(), script: wiringEvidence.nullable() }).strict();
const batchPlan = batchPreview.extend({ ...pointIdentity, profileId: id.optional(), resources: batchResources, materialHashes: materialEvidence }).strict();
const planRecord = z.discriminatedUnion('schemaVersion', [connectionPlan, assetPlan, pointPlan, createPlan, updatePlan, propPlan, boxPlan, geometryPlan, wiringPlan, batchPlan]);
const resultBase = candidateOutput.omit({ origin: true, entityId: true });
const candidate = z.discriminatedUnion('schemaVersion', [resultBase.extend({ operation }),
  resultBase.extend({ schemaVersion: z.literal(2), operation: assetOperation }),
  resultBase.omit({ changes: true }).extend({ ...pointFields, changeCount: z.number().int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...createFields, changeCount: z.number().int().positive() }),
  resultBase.extend(updateFields),
  resultBase.omit({ changes: true }).extend({ ...propFields, changeCount: z.number().int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...boxFields, changeCount: z.number().int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...geometryFields, changeCount: z.int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...wiringFields, changeCount: z.int().positive() }),
  resultBase.omit({ changes: true }).extend({ ...batchFields, changeCount: z.int().positive() })]);
const reportRecord = z.intersection(candidate, z.object({ planHash: snapshot, planId: z.string().uuid(), candidatePath: z.string() }));

async function registrationEvidence(config: Config, input: { projectId: string; profileId: string; mapId: string }, target: z.infer<typeof preview>) {
  const profile = project(config, input.projectId).analysisProfiles.find(p => p.profileId === input.profileId);
  if (!profile || profile.mapId !== input.mapId || profile.scriptEntityName !== target.targetName || profile.scriptAsset !== target.scriptAsset)
    throw new AppError('SCRIPT_MAPPING_MISMATCH', '分析配置与地图、目标名称或 cs_script 不符。');
  const { report, calls } = await analyzeBindingSources(config, input.projectId, profile.scriptProjectId);
  if (report.coverage.status !== 'complete') throw new AppError('SCRIPT_COVERAGE_INCOMPLETE', '登记源码依赖未完整解析。');
  const registrations = calls.filter(c => c.method === 'OnScriptInput' && c.confirmedApi && c.callback);
  function unique(name: string) {
    const matches = registrations.filter(c => c.name === name);
    if (matches.length !== 1) throw new AppError('SCRIPT_REGISTRATION_UNRESOLVED', '回调 ' + name + ' 缺少唯一的直接字面量注册。');
    return location.parse(matches[0].evidence);
  }
  return { scriptInputSnapshotId: report.inputSnapshotId, oldRegistration: unique(target.operation.oldParam), newRegistration: unique(target.operation.newParam) };
}

function invoke(action: 'edit-plan' | 'edit-apply', source: string, directory: string, input: unknown) {
  if (batchOperation.safeParse((input as { operation: unknown }).operation).success)
    return runProcess([action, '--map', source, '--directory', directory, '--query', '-'], 120000, undefined, JSON.stringify(input));
  return runProcess([action, '--map', source, '--directory', directory, '--query', JSON.stringify(input)]);
}
export async function planEdit(config: Config, input: z.infer<typeof editInput>) {
  if ((input.operation.type === 'update_connection' || input.operation.type === 'set_script_asset') && !input.profileId)
    throw new AppError('INVALID_ARGUMENT', '修改连接或脚本资源需要 profileId。');
  const sourcePath = await mapPath(config, input.projectId, input.mapId);
  const planId = randomUUID(), directory = path.join(root, planId);
  await noLinks(directory);
  await mkdir(root, { recursive: true });
  await mkdir(directory);
  let materialHashes: Record<string,string> | undefined;
  const parsedBatch = batchOperation.safeParse(input.operation);
  const batch = parsedBatch.success ? expandSmartPropRoutes(parsedBatch.data) : null;
  // Normalize new requests in schema order for replay. Saved plans keep their authored joinSteps value.
  const operation = editInput.shape.operation.parse(batch
    ? { ...batch, steps: batch.steps.map(step => ({ ...step, operation: withStairDefaults(step.operation) })) }
    : withStairDefaults(input.operation));
  let importPaths: Record<string, string> | undefined;
  if (batch) {
    importPaths = await checkedImportPaths(config, input, sourcePath, batch);
    const hashes = await inspectBatchMaterials(config, input.projectId, batch, input.selectedMaterials ?? []);
    if (Object.keys(hashes).length) materialHashes = hashes;
  } else if (input.selectedMaterials?.length) {
    if (!geometryOperation.safeParse(input.operation).success)
      throw new AppError('INVALID_ARGUMENT', 'selectedMaterials 需要几何或批量操作。');
    materialHashes = {};
    for (const name of new Set(input.selectedMaterials))
      materialHashes[name] = await discoveredHash(config, input.projectId, name);
  }
  const raw = await invoke('edit-plan', sourcePath, directory, { ...input, operation, materialHashes, importPaths });
  const environmentResources: Record<string,string> = {};
  for (const name of environmentResourceNames(input.operation))
    environmentResources[name] = await environmentResourceHash(config, input.projectId, name);
  const identity = { projectId: input.projectId, mapId: input.mapId, sourcePath, planId,
    ...(Object.keys(environmentResources).length ? { environmentResources } : {}) };
  let plan: z.infer<typeof planRecord>;
  if (batch) {
    const edit = batchPreview.parse(raw);
    plan = batchPlan.parse({ ...edit, ...identity, materialHashes, profileId: input.profileId, resources: await inspectBatch(config, input, edit) });
  } else if (wiringOperation.safeParse(input.operation).success) {
    const edit = wiringPreview.parse(raw);
    const script = await checkWiringScript(config, input, edit.details);
    plan = wiringPlan.parse({ ...edit, ...identity, profileId: input.profileId, script });
  } else if (input.operation.type === 'create_world_box' || input.operation.type === 'create_world_wedge' || input.operation.type === 'create_world_face' || input.operation.type === 'create_mesh_group' || input.operation.type === 'create_stairs' || input.operation.type === 'place_instance') {
    plan = geometryPlan.parse({ ...geometryPreview.parse(raw), ...identity, materialHashes });
  } else if (input.operation.type === 'create_point_entity') {
    plan = pointPlan.parse({ ...pointPreview.parse(raw), ...identity });
  } else if (input.operation.type === 'create_entity' && 'model' in input.operation) {
    const edit = propPreview.parse(raw);
    const modelSha256 = await modelHash(config, input.projectId, edit.operation.className, edit.operation.model);
    plan = propPlan.parse({ ...edit, ...identity, modelSha256 });
  } else if (input.operation.type === 'create_entity' && 'size' in input.operation) {
    plan = boxPlan.parse({ ...boxPreview.parse(raw), ...identity });
  } else if (input.operation.type === 'create_entity') {
    plan = createPlan.parse({ ...createPreview.parse(raw), ...identity });
  } else if (input.operation.type === 'update_entity') {
    plan = updatePlan.parse({ ...updatePreview.parse(raw), ...identity });
  } else {
    const mapping = { ...identity, profileId: input.profileId! };
    if (input.operation.type === 'set_script_asset') {
      const edit = assetPreview.parse(raw);
      const assets = await inspectScriptChange(config, mapping, edit, path.join(directory, 'baseline.vmap'));
      plan = assetPlan.parse({ ...edit, ...mapping, assets });
    } else {
      const edit = preview.parse(raw);
      const evidence = await registrationEvidence(config, mapping, edit);
      plan = connectionPlan.parse({ ...edit, ...mapping, ...evidence });
    }
  }
  if (importPaths && Object.keys(importPaths).length && batch)
    await checkedImportPaths(config, input, sourcePath, batch);
  await writeFile(path.join(directory, 'plan.json'), JSON.stringify(plan, null, 2), { flag: 'wx' });
  const { sourcePath: _, ...visible } = plan;
  if ('worldId' in plan || plan.schemaVersion === 8) return { ...visible, status: 'planned', parentArray: 'root.world.children' };
  if (plan.schemaVersion === 5 || plan.schemaVersion >= 9) return { ...visible, status: 'planned' };
  return { ...visible, status: 'planned', allowedField: plan.schemaVersion === 2 ? 'cs_script' : 'overrideParam' };
}

async function readOptional(file: string) {
  await noLinks(file);
  try { return await readFile(file, 'utf8'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
}
type EditPlan = z.infer<typeof planRecord>;
async function checkResources(config: Config, plan: EditPlan, source: string) {
  if ('environmentResources' in plan && plan.environmentResources) {
    for (const [name, expected] of Object.entries(plan.environmentResources))
      if (await environmentResourceHash(config, plan.projectId, name) !== expected)
        throw new AppError('RESOURCE_CHANGED', '环境资源已变化：' + name);
  }
  if ('materialHashes' in plan && plan.materialHashes) {
    for (const [name, expected] of Object.entries(plan.materialHashes))
      if (await discoveredHash(config, plan.projectId, name) !== expected)
        throw new AppError('RESOURCE_CHANGED', '材质已变化：' + name);
  }
  if (plan.schemaVersion === 10 && JSON.stringify(await inspectBatch(config, plan, plan)) !== JSON.stringify(plan.resources))
    throw new AppError('RESOURCE_CHANGED', '批量计划的登记资源已变化。');
  if (plan.schemaVersion === 6 && await modelHash(config, plan.projectId, plan.operation.className, plan.operation.model) !== plan.modelSha256)
    throw new AppError('MODEL_CHANGED', '登记模型内容已变化，请重新生成计划。');
  if (plan.schemaVersion === 9 && JSON.stringify(await checkWiringScript(config, plan, plan.details)) !== JSON.stringify(plan.script))
    throw new AppError('SCRIPT_CHANGED', '目标脚本资源或注册在规划后变化。');
  if (plan.schemaVersion === 2) {
    const evidence = await inspectScriptChange(config, plan, plan, source);
    if (JSON.stringify(evidence) !== JSON.stringify(plan.assets))
      throw new AppError('SCRIPT_CHANGED', '脚本资源、产物或源码注册与计划不符。');
  } else if (plan.schemaVersion === 1) {
    const evidence = await registrationEvidence(config, plan, plan);
    if (evidence.scriptInputSnapshotId !== plan.scriptInputSnapshotId)
      throw new AppError('SCRIPT_CHANGED', '登记源码快照已变化，请重新生成计划。');
  }
}

function checkReport(plan: EditPlan, report: z.infer<typeof reportRecord>, planHash: string, candidatePath: string) {
  if (report.schemaVersion !== plan.schemaVersion || report.planHash !== planHash || report.planId !== plan.planId || report.candidatePath !== candidatePath
      || report.sourceSnapshotId !== plan.snapshotId || JSON.stringify(report.operation) !== JSON.stringify(plan.operation))
    throw new AppError('PLAN_INVALID', '候选报告与计划不符。');
  if ('worldId' in plan && (report.schemaVersion !== plan.schemaVersion || JSON.stringify(report.ids) !== JSON.stringify(plan.ids)
      || report.worldId !== plan.worldId || report.nodeId !== plan.nodeId || report.referenceId !== plan.referenceId))
    throw new AppError('PLAN_INVALID', '新增实体身份与报告不符。');
  if (plan.schemaVersion === 7 && (report.schemaVersion !== 7 || JSON.stringify(report.mesh) !== JSON.stringify(plan.mesh)))
    throw new AppError('PLAN_INVALID', '体积网格身份与报告不符。');
  if (plan.schemaVersion === 8 && (report.schemaVersion !== 8 || report.rootId !== plan.rootId
      || report.parentId !== plan.parentId || report.seed !== plan.seed || report.originalInstanceId !== plan.originalInstanceId || report.targetMemberCount !== plan.targetMemberCount
      || JSON.stringify(report.memberIds) !== JSON.stringify(plan.memberIds)
      || JSON.stringify(report.targetMemberIds) !== JSON.stringify(plan.targetMemberIds)
      || JSON.stringify(report.wedges) !== JSON.stringify(plan.wedges)
      || JSON.stringify(report.stairs) !== JSON.stringify(plan.stairs)
      || JSON.stringify(report.face) !== JSON.stringify(plan.face)))
    throw new AppError('PLAN_INVALID', '世界几何或组合件身份与报告不符。');
  if (plan.schemaVersion === 9 && (report.schemaVersion !== 9 || JSON.stringify(report.details) !== JSON.stringify(plan.details)))
    throw new AppError('PLAN_INVALID', '组合候选身份与计划不符。');
  if (plan.schemaVersion === 5 && (report.schemaVersion !== 5 || JSON.stringify(report.changes) !== JSON.stringify(plan.changes)))
    throw new AppError('PLAN_INVALID', '实体字段差异与报告不符。');
  if (plan.schemaVersion === 10 && (report.schemaVersion !== 10 || JSON.stringify(plan.steps) !== JSON.stringify(report.steps)
      || JSON.stringify(plan.aliases) !== JSON.stringify(report.aliases))) throw new AppError('PLAN_INVALID', '批量操作身份与报告不符。');
}

export async function applyEdit(config: Config, input: z.infer<typeof applyInput>) {
  const source = await mapPath(config, input.projectId, input.mapId);
  const directory = path.join(root, input.planId), candidatePath = path.join(directory, 'candidate.vmap');
  const reportPath = path.join(directory, 'report.json');
  const raw = await readOptional(path.join(directory, 'plan.json'));
  if (!raw) throw new AppError('PLAN_NOT_FOUND', '未找到已完成的连接编辑计划。');
  const plan = planRecord.parse(JSON.parse(raw)), planHash = digest(raw);
  if (plan.projectId !== input.projectId || plan.mapId !== input.mapId || plan.planId !== input.planId || plan.sourcePath !== source)
    throw new AppError('PLAN_INVALID', '计划与项目、地图或源路径不匹配。');
  if (await hashFile(source) !== plan.snapshotId) throw new AppError('MAP_CHANGED', '源图已变化，请重新生成计划。');
  const importPaths = plan.schemaVersion === 10 ? await checkedImportPaths(config, plan, source, plan.operation) : undefined;
  await checkResources(config, plan, source);
  const previous = await readOptional(reportPath);
  if (previous !== null) {
    const report = reportRecord.parse(JSON.parse(previous));
    await noLinks(candidatePath);
    checkReport(plan, report, planHash, candidatePath);
    if (await hashFile(candidatePath) !== report.candidateSnapshotId) throw new AppError('CANDIDATE_CHANGED', '候选内容已变化。');
    return report;
  }
  // Exclusive claim stays on disk. A crash never causes a partial candidate to be reused.
  try { await mkdir(path.join(directory, 'apply.lock')); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('PLAN_BUSY', '计划正在生成候选或已中断。请稍后重试或重新生成计划。'); throw e; }
  const result = candidate.parse(await invoke('edit-apply', source, directory, { ...plan, importPaths }));
  if (plan.schemaVersion === 10 && importPaths && Object.keys(importPaths).length)
    await checkedImportPaths(config, plan, source, plan.operation);
  if (result.schemaVersion !== plan.schemaVersion || JSON.stringify(result.operation) !== JSON.stringify(plan.operation))
    throw new AppError('PLAN_INVALID', '候选操作与计划不符。');
  if (plan.schemaVersion === 9 && (result.schemaVersion !== 9 || JSON.stringify(result.details) !== JSON.stringify(plan.details)))
    throw new AppError('PLAN_INVALID', '组合候选身份与计划不符。');
  const report = reportRecord.parse({ ...result, planId: plan.planId, planHash, candidatePath });
  if (plan.schemaVersion === 8 || plan.schemaVersion === 10) checkReport(plan, report, planHash, candidatePath);
  const temporary = path.join(directory, 'report.tmp');
  await writeFile(temporary, JSON.stringify(report, null, 2), { flag: 'wx' });
  await rename(temporary, reportPath);
  return report;
}

export async function publishedEdit(config: Config, input: z.infer<typeof applyInput>) {
  const source = await mapPath(config, input.projectId, input.mapId);
  const directory = path.join(root, guid.parse(input.planId));
  const identity = await editWriteRecord(config, input, source, directory, false);
  return { ...identity, source, candidatePath: path.join(directory, 'candidate.vmap') };
}

export async function editWriteRecord(config: Config, input: z.infer<typeof applyInput>, source: string, directory: string, committing: boolean) {
  const raw = await readOptional(path.join(directory, 'plan.json'));
  const reportRaw = await readOptional(path.join(directory, 'report.json'));
  if (!raw || !reportRaw) throw new AppError('PLAN_INVALID', '连接计划或候选报告缺失。');
  const plan = planRecord.parse(JSON.parse(raw)), report = reportRecord.parse(JSON.parse(reportRaw));
  if (plan.planId !== input.planId || plan.projectId !== input.projectId || plan.mapId !== input.mapId || plan.sourcePath !== source)
    throw new AppError('PLAN_INVALID', `计划 ${input.planId} 登记于 ${plan.projectId}/${plan.mapId}，请求为 ${input.projectId}/${input.mapId}；请核对地图和源路径。`);
  checkReport(plan, report, digest(raw), path.join(directory, 'candidate.vmap'));
  if (committing) {
    if (plan.schemaVersion === 10 && plan.steps.some(({ operation }) =>
      ['create_water_surface', 'place_fountain_jet', 'fit_window_trim', 'place_climbable_ladder',
        'place_railing_run', 'import_selection', 'place_drainpipe_run'].includes(String(operation.type))))
      throw new AppError('CANDIDATE_ONLY', '街景组件目前只生成候选，等待 Hammer 和游戏验收。');
    if ((plan.schemaVersion === 8 && (plan.face || plan.stairs?.joined)) ||
        (plan.schemaVersion === 10 && plan.steps.some(({ operation }) => operation.type === 'create_world_face'
          || operation.type === 'create_stairs' && operation.joinSteps === true)))
      throw new AppError('CANDIDATE_ONLY', '开放单面和拼接楼梯当前只生成候选，等待 Hammer 另存和编译验收。');
    if (plan.schemaVersion === 10 && plan.steps.some(step => step.operation.type === 'join_static_meshes'))
      throw new AppError('CANDIDATE_ONLY', '静态网格拼接目前只开放候选，待 Hammer 另存和编译验收后开放源图替换。');
    if (plan.schemaVersion === 10 && plan.steps.some(step => ['edit_mesh_faces', 'paint_mesh_blend'].includes(String(step.operation.type))))
      throw new AppError('CANDIDATE_ONLY', '面材质、UV 与混合权重编辑目前只生成候选。');
    if (plan.schemaVersion === 10 && plan.steps.some(step => step.operation.type === 'sculpt_ground'))
      throw new AppError('CANDIDATE_ONLY', '局部地形目前只生成候选，等待 Hammer 另存、编译和通行验收。');
    if (plan.schemaVersion === 10 && plan.steps.some(step =>
      ['mirror_meshes', 'place_props_along_path', 'create_world_cable'].includes(String(step.operation.type))))
      throw new AppError('CANDIDATE_ONLY', '镜像、沿路径摆件和连续管线目前只生成候选，等待 Hammer 和游戏验收。');
    if (plan.schemaVersion === 10 && plan.steps.some(step => isSmartPropOperation(step.operation.type) || step.operation.type === 'place_kit_model'))
      throw new AppError('CANDIDATE_ONLY', 'SmartProp 目前只生成独立候选。');
    if (plan.schemaVersion === 10 && plan.steps.some(step =>
      step.operation.type === 'place_prop_row' || step.operation.type === 'place_prop_on_face'))
      throw new AppError('CANDIDATE_ONLY', '贴面与等距摆放目前只生成候选，等待 Hammer 和游戏验收。');
    if (plan.schemaVersion === 10 && plan.steps.some(step =>
      ['extrude_mesh_face', 'split_mesh_face', 'bridge_mesh_boundaries', 'cut_rectangular_opening'].includes(String(step.operation.type))))
      throw new AppError('CANDIDATE_ONLY', '挤出、分割、桥接和开洞目前只生成候选，等待 Hammer 和游戏验收。');
    if (plan.schemaVersion === 10 && plan.steps.some(step =>
      step.operation.type === 'create_world_cylinder' || step.operation.type === 'create_world_arch'))
      throw new AppError('CANDIDATE_ONLY', '圆柱和拱形目前只生成候选，等待 Hammer 和游戏验收。');
    if ((plan.schemaVersion === 8 && plan.wedges?.length) ||
        (plan.schemaVersion === 10 && plan.steps.some(step => step.operation.type === 'create_world_wedge')))
      throw new AppError('CANDIDATE_ONLY', '楔体生成目前只开放候选，待 Hammer 另存和编译验收后开放源图替换。');
    const baseline = path.join(directory, 'baseline.vmap');
    await noLinks(baseline);
    if (await hashFile(baseline) !== plan.snapshotId) throw new AppError('BASELINE_CHANGED', '计划基准文件已变化。');
    await checkResources(config, plan, baseline);
  }
  return { schemaVersion: plan.schemaVersion, snapshotId: plan.snapshotId, candidateSnapshotId: report.candidateSnapshotId };
}
