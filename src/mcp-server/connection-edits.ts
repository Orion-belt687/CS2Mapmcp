import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { runProcess } from './adapter.js';
import { Config, mapPath, project } from './config.js';
import { hashFile, noLinks } from './patches.js';
import { AppError, applyInput } from './schemas.js';
import { analyzeBindingSources } from './script-projects.js';
import { assetPreview, inspectScriptChange } from './script-asset-edits.js';
import { discoveredHash, modelHash, environmentResourceHash } from './model-assets.js';
import { assembleDefaultButton, defaultButton } from './extended-points.js';
import { environmentResourceNames } from './environment.js';
import { geometryOperation, withStairDefaults } from './world-geometry.js';
import { wiringOperation, checkWiringScript } from './wiring-edits.js';
import { batchOperation, batchPreview, expandSmartPropRoutes, inspectBatch, inspectBatchMaterials } from './batch-edits.js';
import { checkedImportPaths } from './selection-import.js';
import { isSmartPropOperation } from './smart-props.js';
import { editDirectory, editInput, preview, location, connectionPlan, assetPlan, pointPreview, pointPlan,
  createPreview, createPlan, updatePreview, updatePlan, propPreview, propPlan, boxPreview, boxPlan, geometryPreview,
  geometryPlan, wiringPreview, wiringPlan, batchPlan, candidate, reportRecord, checkReport, loadEditPlan, readEditReport,
  verifyEditCandidate, type EditPlan } from './map-edit-records.js';
import { resolveCandidate } from './map-edit-input.js';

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
export async function planEdit(config: Config, request: z.infer<typeof editInput>) {
  const assembly = defaultButton.safeParse(request.operation);
  const input = assembly.success
    ? { ...request, operation: batchOperation.parse(assembleDefaultButton(assembly.data)) }
    : request;
  if ((input.operation.type === 'update_connection' || input.operation.type === 'set_script_asset') && !input.profileId)
    throw new AppError('INVALID_ARGUMENT', '修改连接或脚本资源需要 profileId。');
  const sourcePath = await mapPath(config, input.projectId, input.mapId);
  const parent = input.baseCandidatePlanId
    ? await resolveCandidate(config, { ...input, planId: input.baseCandidatePlanId }, sourcePath)
    : undefined;
  if (parent && parent.candidateSnapshotId !== input.snapshotId)
    throw new AppError('MAP_CHANGED', 'snapshotId 与指定父候选不符，请重新查询该候选。');
  const baseCandidate = parent && { planId: input.baseCandidatePlanId!, snapshotId: parent.candidateSnapshotId,
    rootSourceSnapshotId: parent.rootSourceSnapshotId };
  const planId = randomUUID(), directory = editDirectory(planId);
  await noLinks(directory);
  await mkdir(path.dirname(directory), { recursive: true });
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
  const raw = await invoke('edit-plan', parent?.candidatePath ?? sourcePath, directory, { ...input, operation, materialHashes, importPaths });
  const environmentResources: Record<string,string> = {};
  for (const name of environmentResourceNames(input.operation))
    environmentResources[name] = await environmentResourceHash(config, input.projectId, name);
  const identity = { projectId: input.projectId, mapId: input.mapId, sourcePath, planId,
    ...(baseCandidate ? { baseCandidate } : {}),
    ...(Object.keys(environmentResources).length ? { environmentResources } : {}) };
  let plan: EditPlan;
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

export async function checkEditResources(config: Config, plan: EditPlan, source: string) {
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


export async function applyEdit(config: Config, input: z.infer<typeof applyInput>) {
  const source = await mapPath(config, input.projectId, input.mapId);
  const record = await loadEditPlan(input, source);
  const { plan, planHash, directory, candidatePath } = record;
  const parent = plan.baseCandidate
    ? await resolveCandidate(config, { ...input, planId: plan.baseCandidate.planId }, source)
    : undefined;
  if (parent && (parent.candidateSnapshotId !== plan.snapshotId || parent.rootSourceSnapshotId !== plan.baseCandidate?.rootSourceSnapshotId))
    throw new AppError('CANDIDATE_CHANGED', '父候选身份与子计划不符。');
  const basePath = parent?.candidatePath ?? source;
  if (!parent && await hashFile(basePath) !== plan.snapshotId) throw new AppError('MAP_CHANGED', '源图已变化，请重新生成计划。');
  const importPaths = plan.schemaVersion === 10 ? await checkedImportPaths(config, plan, source, plan.operation) : undefined;
  await checkEditResources(config, plan, basePath);
  const previous = await readEditReport(record);
  if (previous) {
    await verifyEditCandidate(candidatePath, previous.candidateSnapshotId);
    return previous;
  }
  // Exclusive claim stays on disk. A crash never causes a partial candidate to be reused.
  try { await mkdir(path.join(directory, 'apply.lock')); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('PLAN_BUSY', '计划正在生成候选或已中断。请稍后重试或重新生成计划。'); throw e; }
  const result = candidate.parse(await invoke('edit-apply', basePath, directory, { ...plan, importPaths }));
  if (plan.schemaVersion === 10 && importPaths && Object.keys(importPaths).length)
    await checkedImportPaths(config, plan, source, plan.operation);
  if (result.schemaVersion !== plan.schemaVersion || JSON.stringify(result.operation) !== JSON.stringify(plan.operation))
    throw new AppError('PLAN_INVALID', '候选操作与计划不符。');
  if (plan.schemaVersion === 9 && (result.schemaVersion !== 9 || JSON.stringify(result.details) !== JSON.stringify(plan.details)))
    throw new AppError('PLAN_INVALID', '组合候选身份与计划不符。');
  const report = reportRecord.parse({ ...result, planId: plan.planId, planHash, candidatePath,
    ...(plan.baseCandidate ? { baseCandidate: plan.baseCandidate } : {}) });
  checkReport(plan, report, planHash, candidatePath);
  const temporary = path.join(directory, 'report.tmp');
  await writeFile(temporary, JSON.stringify(report, null, 2), { flag: 'wx' });
  await rename(temporary, path.join(directory, 'report.json'));
  return report;
}

export async function editWriteRecord(config: Config, input: z.infer<typeof applyInput>, source: string, committing: boolean) {
  const record = await loadEditPlan(input, source);
  const { plan, directory } = record;
  if (plan.baseCandidate) throw new AppError('CANDIDATE_ONLY', '接续编辑的候选只支持查询与构建。');
  const report = await readEditReport(record);
  if (!report) throw new AppError('PLAN_INVALID', '候选报告缺失。');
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
    await checkEditResources(config, plan, baseline);
  }
  return { schemaVersion: plan.schemaVersion, snapshotId: plan.snapshotId, candidateSnapshotId: report.candidateSnapshotId };
}
