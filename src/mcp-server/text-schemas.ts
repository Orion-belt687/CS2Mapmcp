import path from 'node:path';
import { z } from 'zod';
import { id, snapshot, guid } from './schemas.js';

export const textFileConfig = z.object({ fileId: id, path: z.string().min(1).max(1024).refine(s =>
  !path.isAbsolute(s) && !/[\x00-\x1f:]/.test(s) && !s.replaceAll('\\', '/').split('/').some(p => ['..', '.git', '.local', 'node_modules'].includes(p.toLowerCase())) &&
  /\.(?:ts|js|cfg|json|vsndevts)$/i.test(s), '仅支持登记工程内 TS/JS/cfg/json/vsndevts 文件，不能登记控制目录或越界路径') }).strict();
export const textIdentity = z.object({ projectId: id, fileId: id }).strict();
export const textReadInput = textIdentity.extend({ expectedSnapshotId: snapshot.optional(), offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(16000).default(8000) });
const edit = z.object({ oldText: z.string().min(1).max(65536), newText: z.string().max(65536) }).strict();
export const textSnapshot = z.union([snapshot, z.literal('absent')]);
export const textCandidateInput = textIdentity.extend({ snapshotId: textSnapshot, edits: z.array(edit).min(1).max(16).optional(), content: z.string().max(65536).optional() });
export const textRestoreInput = textIdentity.extend({ planId: guid, expectedSourceSnapshotId: textSnapshot, editorClosed: z.literal(true) });
export const textCommitInput = textRestoreInput.extend({ candidateSnapshotId: snapshot });
export const textPlan = z.object({ schemaVersion: z.literal(1), status: z.literal('candidate_ready'), projectId: id, fileId: id,
  planId: guid, sourcePath: z.string(), sourceSnapshotId: textSnapshot, candidateSnapshotId: snapshot,
  encoding: z.enum(['utf8', 'utf8_bom', 'utf16le_bom']), newline: z.enum(['lf', 'crlf', 'none']),
  editCount: z.number().int().min(1).max(16), createdAtUtc: z.string(), diffSha256: snapshot,
  validation: z.object({ syntax: z.literal('not_run'), build: z.literal('not_run'), gameplay: z.literal('not_run') }).strict() }).strict();
