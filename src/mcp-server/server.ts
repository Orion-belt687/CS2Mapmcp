import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { instructions, registerPrompts } from './guidance.js';
import { createToolRegistrar } from './tools/register-tool.js';
import { registerProjectTools } from './tools/project-tools.js';
import { registerMapTools } from './tools/map-tools.js';
import { registerAssetTools } from './tools/asset-tools.js';
import { registerScriptTools } from './tools/script-tools.js';
import { registerTextTools } from './tools/text-tools.js';
import { registerDebugTools } from './tools/debug-tools.js';

const config = await loadConfig();
const server = new McpServer({ name: 'cs2-map-mcp', version: '0.1.0' }, { instructions });
const register = createToolRegistrar(server);

registerProjectTools(register, config);
registerMapTools(register, config);
registerAssetTools(register, config);
registerScriptTools(register, config);
registerTextTools(register, config);
registerDebugTools(register, config);
registerPrompts(server);
await server.connect(new StdioServerTransport());
