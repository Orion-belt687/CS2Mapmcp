import { z } from 'zod';
import { type Config, project, mapPath } from './config.js';
import { AppError } from './schemas.js';
import { query } from './adapter.js';
import { analyzeBindingSources } from './script-projects.js';
import { assetInput, bindingsInput, connectionInput, graphOutput } from './binding-schemas.js';
import { digest } from './script-project-fs.js';
import { inspectResource } from './resource-declarations.js';
import { queryMap } from './map-edit-input.js';

function page<T>(items: T[], input: { limit: number; cursor?: string }, identity: unknown) {
  const binding = digest(JSON.stringify(identity)); let offset = 0;
  if (input.cursor) {
    try { const c = JSON.parse(Buffer.from(input.cursor, 'base64url').toString());
      if (c.binding !== binding || !Number.isSafeInteger(c.offset) || c.offset < 0 || c.offset > items.length) throw new Error(); offset = c.offset;
    } catch { throw new AppError('INVALID_CURSOR', '输入版本或筛选条件变化，请重新查询。'); }
  }
  const end = offset + input.limit;
  return { total: items.length, items: items.slice(offset, end), nextCursor: end < items.length ? Buffer.from(JSON.stringify({ binding, offset: end })).toString('base64url') : null };
}
export async function getConnections(config: Config, input: z.infer<typeof connectionInput>) {
  const graph = await queryMap(config, 'connections', input, { snapshotId: input.snapshotId }, graphOutput);
  if (input.entityId && !graph.entities.some(e => e.entityId === input.entityId)) throw new AppError('ENTITY_NOT_FOUND', '没有找到实体。');
  const selected = graph.connections.filter(c => !input.entityId ||
    input.direction !== 'incoming' && c.sourceEntityId === input.entityId || input.direction !== 'outgoing' && c.targetEntityIds.includes(input.entityId!));
  const { cursor: _, ...identity } = input;
  return { snapshotId: graph.snapshotId, ...('candidatePlanId' in graph ? { candidatePlanId: graph.candidatePlanId } : {}), ...page(selected, input, identity),
    unresolvedTargetCount: graph.connections.filter(c => c.resolution === 'unresolved').length, limitations: graph.limitations };
}
function profileFor(config: Config, projectId: string, profileId: string) {
  const p = project(config, projectId), profile = p.analysisProfiles.find(x => x.profileId === profileId);
  if (!profile) throw new AppError('ANALYSIS_PROFILE_NOT_FOUND', '关联配置未登记。');
  return { p, profile };
}
export async function inspectAsset(config: Config, input: z.infer<typeof assetInput>) {
  const { p, profile } = profileFor(config, input.projectId, input.profileId);
  const resource = profile.resources.find(r => r.resourceId === input.resourceId);
  if (!resource) throw new AppError('RESOURCE_NOT_CONFIGURED', '资源未登记。');
  const result = await inspectResource(p.rootPath, profile.resourceRoot, resource.path);
  const matches = result.declarations.filter(d => (!input.kind || d.kind === input.kind) && (input.name === undefined || d.name === input.name));
  return { projectId: input.projectId, profileId: input.profileId, resourceId: input.resourceId, ...result, matches,
    matchResolution: result.resolution !== 'resolved' ? result.resolution : input.name === undefined ? 'not_requested' : matches.length === 0 ? 'not_found_in_scope' : matches.length > 1 ? 'ambiguous' : 'resolved',
    limitations: ['仅检查登记的源资源声明；不验证编译产物、挂载或运行表现。', 'references 是声明引用清单，未自动检查材质和纹理的存在性。'] };
}
export async function checkBindings(config: Config, input: z.infer<typeof bindingsInput>) {
  const { p, profile } = profileFor(config, input.projectId, input.profileId);
  const graph = await query('connections', await mapPath(config, input.projectId, profile.mapId), {}, graphOutput);
  if (input.entityId && !graph.entities.some(e => e.entityId === input.entityId)) throw new AppError('ENTITY_NOT_FOUND', '没有找到实体。');
  const source = await analyzeBindingSources(config, input.projectId, profile.scriptProjectId);
  const scriptEntities = graph.entities.filter(e => e.className === 'point_script' && e.targetName === profile.scriptEntityName && e.resources.cs_script === profile.scriptAsset);
  const registrations = source.calls.filter(c => c.method === 'OnScriptInput' && c.confirmedApi && c.name !== null);
  const relations: any[] = [];
  const addRelation = (relation: any) => {
    if (relations.length >= 20000) throw new AppError('BINDING_INPUT_LIMIT', '本次静态关联超过 20000 项。');
    relations.push(relation);
  };
  const resources = new Map<string, Awaited<ReturnType<typeof inspectResource>>>();
  const resource = async (file: string) => {
    if (!resources.has(file)) {
      if (resources.size >= 16) throw new AppError('RESOURCE_INPUT_LIMIT', '本次关联资源超过 16 文件。');
      resources.set(file, await inspectResource(p.rootPath, profile.resourceRoot, file));
    }
    return resources.get(file)!;
  };
  for (const c of graph.connections.filter(c => !input.entityId || c.sourceEntityId === input.entityId)) {
    let resolution = c.resolution;
    const targets = graph.entities.filter(e => c.targetEntityIds.includes(e.entityId));
    const callbacks = c.input === 'RunScriptInput' ? registrations.filter(r => r.name === c.parameter) : [];
    let rule = 'saved_io';
    if (c.input === 'RunScriptInput' && resolution === 'resolved') {
      rule = 'script_input';
      const mapped = targets.length === 1 && scriptEntities.length === 1 && targets[0].entityId === scriptEntities[0].entityId;
      resolution = !mapped ? 'unresolved' : callbacks.length === 1 ? 'resolved' : callbacks.length > 1 ? 'ambiguous' : 'not_found_in_scope';
    }
    addRelation({ rule, resolution, connection: c, callbacks, mapping: rule === 'script_input' ? 'configured_mapping' : null });
  }
  for (const call of source.calls) {
    if (call.method === 'OnScriptInput') {
      if (!call.confirmedApi || call.name === null) addRelation({ rule: 'script_registration', resolution: 'unresolved', call });
      continue;
    }
    if (!call.confirmedApi || !['EntFireAtName', 'EntFireAtTarget'].includes(call.method) || !call.target || !call.input || /[!*?]/.test(call.target)) {
      addRelation({ rule: 'script_call', resolution: 'unresolved', call }); continue;
    }
    const targets = graph.entities.filter(e => e.targetName === call.target);
    if (input.entityId && !targets.some(e => e.entityId === input.entityId)) continue;
    if (targets.length !== 1) { addRelation({ rule: 'script_target', resolution: targets.length ? 'ambiguous' : 'not_found_in_scope', call, targets }); continue; }
    const target = targets[0];
    const file = target.className === 'point_pulse' ? target.resources.graph_def : call.input === 'SetMaterialGroup' ? target.resources.model : null;
    const kind = target.className === 'point_pulse' ? 'pulse_entry' : 'material_group';
    const name = kind === 'pulse_entry' ? call.input : call.value;
    if (!file || !name) { addRelation({ rule: 'script_target', resolution: 'unresolved', call, targets, reason: '目标可匹配，输入语义或参数未解析。' }); continue; }
    const asset = await resource(file), matches = asset.declarations.filter(d => d.kind === kind && d.name === name);
    addRelation({ rule: kind, resolution: asset.resolution !== 'resolved' ? asset.resolution : matches.length === 1 ? 'resolved' : matches.length > 1 ? 'ambiguous' : 'not_found_in_scope', call, target, resource: asset.file, matches });
    if (kind === 'pulse_entry' && matches.length === 1) {
      for (const use of asset.animationUses?.filter(u => u.entry === name) ?? []) {
        const animationTargets = use.targetName && !/[!*?]/.test(use.targetName) ? graph.entities.filter(e => e.targetName === use.targetName) : [];
        if (!use.targetName || /[!*?]/.test(use.targetName) || animationTargets.length !== 1) {
          addRelation({ rule: 'animation_parameter', resolution: !use.targetName || /[!*?]/.test(use.targetName) ? 'unresolved' : animationTargets.length ? 'ambiguous' : 'not_found_in_scope',
            call, use, targets: animationTargets, reason: 'Pulse 目标为未解析状态变量、动态名称或非唯一实体；不推断跨入口调用顺序。' }); continue;
        }
        const animated = animationTargets[0], modelPath = animated.resources.model;
        if (!modelPath) { addRelation({ rule: 'animation_parameter', resolution: 'unresolved', call, use, target: animated, reason: '实体没有已支持的模型引用。' }); continue; }
        const model = await resource(modelPath), graphRefs = model.references.filter(r => r.field === 'anim_graph_name');
        if (model.resolution !== 'resolved' || graphRefs.length !== 1) {
          addRelation({ rule: 'animation_parameter', resolution: model.resolution !== 'resolved' ? model.resolution : graphRefs.length > 1 ? 'ambiguous' : 'unresolved', call, use, target: animated, model }); continue;
        }
        const animation = await resource(graphRefs[0].path), parameters = animation.declarations.filter(d => d.kind === 'animation_parameter' && d.name === use.parameter);
        addRelation({ rule: 'animation_parameter', resolution: animation.resolution !== 'resolved' ? animation.resolution : parameters.length === 1 ? 'resolved' : parameters.length ? 'ambiguous' : 'not_found_in_scope',
          call, use, target: animated, model: { file: model.file, sha256: model.sha256 }, reference: graphRefs[0], animation: { file: animation.file, sha256: animation.sha256 }, matches: parameters });
      }
    }
  }
  const resourceInputs = [...resources.values()].map(r => ({ file: r.file, sha256: r.sha256, resolution: r.resolution }));
  const inputs = { mapSnapshotId: graph.snapshotId, scriptInputSnapshotId: source.report.inputSnapshotId, profileHash: digest(JSON.stringify(profile)), resources: resourceInputs, ruleVersion: 2 };
  const { cursor: _, ...filter } = input;
  return { projectId: input.projectId, profileId: input.profileId, inputs, ...page(relations, input, { inputs, filter }),
    registrations, coverage: { status: source.report.coverage.status === 'partial' || relations.some(r => r.resolution !== 'resolved') ? 'partial' : 'complete',
      scriptCoverage: source.report.coverage, unresolvedRelations: relations.filter(r => r.resolution === 'unresolved').length, scriptMappingMatched: scriptEntities.length === 1 },
    limitations: [...graph.limitations, '脚本关联基于配置的源码/产物映射，不证明当前产物来自这些源码。', '注册存在不证明注册代码已执行；不推断运行顺序。', '仅解析直接字面量、const 字符串及 FindEntityByName const 句柄；包装函数和可变状态仍未解析。', 'Pulse 动画链仅支持已验证的直线指令和固定目标；不模拟跨入口状态或引擎执行。'] };
}
