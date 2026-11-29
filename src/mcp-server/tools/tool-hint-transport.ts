import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';

// SDK 1.32.1 emits a text-only CallToolResult when its per-tool input validation fails.
// This regex depends on SDK wording. After any SDK upgrade, rebuild and rerun
// node tests/tool-schema-smoke.mjs to verify SDK argument errors still receive hints.
const inputValidationError = /^MCP error -32602: Input validation error: Invalid arguments for tool ([a-z][a-z0-9_]*): ([\s\S]+)$/;

export class ToolHintStdioTransport extends StdioServerTransport {
  override send(message: JSONRPCMessage): Promise<void> {
    if (!('result' in message)) return super.send(message);
    const { result } = message;
    if (result.isError !== true || result.structuredContent !== undefined ||
        !Array.isArray(result.content) || result.content.length !== 1) return super.send(message);

    const [block] = result.content as unknown[];
    if (!block || typeof block !== 'object' || !('type' in block) || block.type !== 'text' ||
        !('text' in block) || typeof block.text !== 'string') return super.send(message);

    const match = inputValidationError.exec(block.text);
    if (!match) return super.send(message);

    const [, operation, detail] = match;
    const hint = operation === 'map_plan_edit' && / at snapshotId\b/.test(detail)
      ? '先用 map_summary 读取同一地图或候选的 snapshotId，再规划编辑。'
      : '用 tools/list 查看该工具的 inputSchema，按报错字段核对必填项和参数类型。';
    return super.send({ ...message, result: {
      ...result,
      content: [block, { type: 'text', text: hint }],
      structuredContent: { status: 'error', operation, code: 'INVALID_ARGUMENT', message: detail, hint },
    } });
  }
}
