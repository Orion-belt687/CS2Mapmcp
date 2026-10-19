import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadConfig, mapPath, project } from './config.js';
import { query, runProcess } from './adapter.js';
import { AppError, id, mapInput, findInput, getInput, summaryOutput, findOutput, getOutput } from './schemas.js';

const config = await loadConfig();
const server = new McpServer({ name: 'cs2-map-mcp', version: '0.1.0' });
function register<S extends z.ZodRawShape>(name: string, description: string, schema: z.ZodObject<S>, handler: (input: z.infer<typeof schema>) => Promise<object>) {
  server.registerTool<z.ZodRawShape, z.ZodObject<S>>(name, { description, inputSchema: schema, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } }, async (input) => {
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
  return { projectId, maps: p.maps.map(m => ({ mapId: m.mapId })), adapterAvailable, querySupport: ['summary', 'find', 'get'], readOnly: true };
});
register('map_summary', '读取当前地图快照和统计，不包含实体列表。', mapInput, async input => query('summary', await mapPath(config, input.projectId, input.mapId), {}, summaryOutput));
register('map_find_entities', '按 classname/targetname 精确匹配；局部坐标；翻页须保留筛选条件与 limit。', findInput,
  async input => query('find', await mapPath(config, input.projectId, input.mapId), input, findOutput));
register('map_get_entity', '按实体 UUID 和快照读取属性、局部朝向及直接父级。属性 float 使用 IEEE754 十六进制位模式。', getInput,
  async input => query('get', await mapPath(config, input.projectId, input.mapId), input, getOutput));
await server.connect(new StdioServerTransport());
