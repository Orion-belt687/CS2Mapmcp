import path from 'node:path';
import { z } from 'zod';
import { id, snapshot } from './schemas.js';

const relative = z.string().min(1).max(1024).refine(s => !path.isAbsolute(s) && !s.includes(':'), '必须为相对路径');
const declaration = relative.refine(s => s.endsWith('.d.ts'), '声明路径必须以 .d.ts 结尾');
export const scriptProjectConfig = z.object({
  scriptProjectId: id, sourceRoot: relative, entry: relative, tsconfigPath: relative,
  replacedApiDeclarations: z.array(declaration).max(32).default([]),
  ambientDeclarations: z.array(declaration).max(32).default([]),
  allowedPackages: z.array(z.object({ name: z.string().regex(/^(?:@[\w.-]+\/)?[\w.-]+$/), root: relative }).strict()).max(32).default([])
}).strict();
export type ScriptProjectConfig = z.infer<typeof scriptProjectConfig>;
export const scriptProjectInput = z.object({ projectId: id, scriptProjectId: id, expectedBaselineId: snapshot.optional() }).strict();
export const projectDiagnostic = z.object({ code: z.string(), category: z.string(), message: z.string(),
  file: z.string().nullable(), line: z.number().nullable(), column: z.number().nullable(),
  classification: z.string(), evidence: z.array(z.object({ file: z.string(), line: z.number(), symbol: z.string() })).default([]) });
export const scriptProjectOutput = z.object({
  schemaVersion: z.literal(1), executionStatus: z.literal('completed'),
  verdict: z.enum(['passed', 'errors_found', 'incomplete']), projectId: id, scriptProjectId: id,
  scope: z.literal('entry_dependency_closure'), entry: z.string(), inputSnapshotId: snapshot,
  baseline: z.object({ baselineId: snapshot }).passthrough(), checkerVersion: z.string(),
  effectiveOptions: z.record(z.string(), z.unknown()), configAdjustments: z.array(z.object({ option: z.string(), before: z.unknown(), after: z.unknown() })),
  coverage: z.object({ status: z.enum(['complete', 'partial']), fileCount: z.number(),
    files: z.array(z.string()), reasons: z.array(z.object({ code: z.string(), file: z.string(), detail: z.string() })),
    activeApiDeclaration: z.string(), replacedApiDeclarations: z.array(z.string()),
    suppressedFiles: z.array(z.string()), inputSemantics: z.literal('captured_inputs') }),
  inputs: z.array(z.object({ file: z.string(), sha256: snapshot, bytes: z.number() })),
  dependencies: z.array(z.object({ name: z.string(), root: z.string(), version: z.string().nullable(), available: z.boolean() })),
  projectVersions: z.record(z.string(), z.unknown()), diagnostics: z.array(projectDiagnostic),
  summary: z.object({ errorCount: z.number(), totalDiagnostics: z.number(), diagnosticsTruncated: z.boolean() }),
  limitations: z.array(z.string())
}).strict();
export type ScriptProjectOutput = z.infer<typeof scriptProjectOutput>;
