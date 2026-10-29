import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadConfig, mapPath, project } from './config.js';
import { query, runProcess } from './adapter.js';
import { AppError, id, mapInput, findInput, getInput, summaryOutput, findOutput, getOutput } from './schemas.js';
import { planInput, applyInput, commitInput, restoreInput } from './schemas.js';
import { planPatch, applyPatch } from './patches.js';
import { writeSource } from './source-writes.js';
import { apiLookupInput, scriptCheckInput, lookupApi, checkScript } from './scripts.js';

const config = await loadConfig();
const server = new McpServer({ name: 'cs2-map-mcp', version: '0.1.0' });
function register<S extends z.ZodRawShape>(name: string, description: string, schema: z.ZodObject<S>, handler: (input: z.infer<typeof schema>) => Promise<object>, readOnlyHint = true, idempotentHint = true, destructiveHint = false) {
  server.registerTool<z.ZodRawShape, z.ZodObject<S>>(name, { description, inputSchema: schema, annotations: { readOnlyHint, destructiveHint, idempotentHint, openWorldHint: false } }, async (input) => {
    try {
      const output = await handler(schema.parse(input));
      return { content: [{ type: 'text' as const, text: JSON.stringify(output) }], structuredContent: output as Record<string, unknown> };
    } catch (e) {
      const output = { status: 'error', operation: name, code: e instanceof AppError ? e.code : e instanceof z.ZodError ? 'INVALID_ARGUMENT' : 'INTERNAL_ERROR', message: e instanceof Error ? e.message : String(e) };
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(output) }], structuredContent: output };
    }
  });
}
register('project_inspect', '列出项目配置的地图及 adapter 可用状态。', z.object({ projectId: id }).strict(), async ({ projectId }) => {
  const p = project(config, projectId);
  let adapterAvailable = false;
  try { z.object({ schemaVersion: z.literal(1), queries: z.array(z.string()) }).parse(await runProcess(['capabilities'])); adapterAvailable = true; } catch { /* reported explicitly */ }
  return { projectId, maps: p.maps.map(m => ({ mapId: m.mapId })), adapterAvailable, querySupport: ['summary', 'find', 'get'], readOnly: false, patchSupport: ['plan', 'candidate', 'commit', 'restore'], sourceOverwriteSupported: true, sourceWritesEnabled: p.sourceWritesEnabled,
    scriptsConfigured: !!p.scripts, scripts: p.scripts?.files.map(s => ({ scriptId: s.scriptId })) ?? [],
    scriptSupport: p.scripts ? ['api_lookup', 'check'] : [] };
});
register('map_summary', '读取当前地图快照和统计，不包含实体列表。', mapInput, async input => query('summary', await mapPath(config, input.projectId, input.mapId), {}, summaryOutput));
register('map_find_entities', '按 classname/targetname 精确匹配；局部坐标；翻页须保留筛选条件与 limit。', findInput,
  async input => query('find', await mapPath(config, input.projectId, input.mapId), input, findOutput));
register('map_get_entity', '按实体 UUID 和快照读取属性、局部朝向及直接父级。属性 float 使用 IEEE754 十六进制位模式。', getInput,
  async input => query('get', await mapPath(config, input.projectId, input.mapId), input, getOutput));
register('map_plan_patch', '预览单个 CT 出生点局部位置修改；保存计划和基准副本，不生成候选、不覆盖源图。', planInput,
  input => planPatch(config, input), false, false);
register('map_apply_patch', '应用已有计划，仅在 .local/p2 生成独立候选地图，不覆盖源图。重复成功计划返回原结果。', applyInput,
  input => applyPatch(config, input), false, true);
register('map_commit_candidate', '将指定候选替换为配置中的源图，先保存备份。仅在用户要求提交且编辑器已关闭时调用；必须启用项目源图写入。', commitInput,
  input => writeSource(config, 'commit', input), false, true, true);
register('map_restore_backup', '恢复该计划提交前的源图，先备份当前文件。只撤销对应提交；有后续编辑则拒绝。仅在用户要求恢复且编辑器已关闭时调用。', restoreInput,
  input => writeSource(config, 'restore', input), false, true, true);
register('script_api_lookup', '查询配置的本机 point_script.d.ts；返回直接声明、来源行号和 API 基线，不执行脚本。', apiLookupInput,
  input => lookupApi(config, input));
register('script_check', '只读检查一个已配置的 JS 脚本；使用本机 API 声明，返回语法和类型诊断；不执行或编译游戏资源。', scriptCheckInput,
  input => checkScript(config, input));
await server.connect(new StdioServerTransport());
