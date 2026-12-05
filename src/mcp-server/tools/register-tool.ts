import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { errorHint } from '../guidance.js';
import { AppError } from '../schemas.js';

const defaults = { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: false };

export function createToolRegistrar(server: McpServer) {
  return function register<S extends z.ZodRawShape, Output extends object>(
    name: string,
    description: string,
    schema: z.ZodObject<S>,
    handler: (input: z.infer<typeof schema>) => Promise<Output>,
    annotations: Partial<typeof defaults> = {},
    formatText: (output: Output) => string = JSON.stringify,
  ) {
    server.registerTool<z.ZodRawShape, z.ZodObject<S>>(name, {
      description, inputSchema: schema, annotations: { ...defaults, ...annotations },
    }, async input => {
      try {
        const output = await handler(schema.parse(input));
        return { content: [{ type: 'text' as const, text: formatText(output) }], structuredContent: output as Record<string, unknown> };
      } catch (e) {
        const code = e instanceof AppError ? e.code : e instanceof z.ZodError ? 'INVALID_ARGUMENT' : 'INTERNAL_ERROR';
        const hint = errorHint(code);
        const output = { status: 'error', operation: name, code, message: e instanceof Error ? e.message : String(e), ...(hint ? { hint } : {}) };
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(output) }], structuredContent: output };
      }
    });
  };
}

export type RegisterTool = ReturnType<typeof createToolRegistrar>;
