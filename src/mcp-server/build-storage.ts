import path from 'node:path';
import { mkdir, rename, writeFile, realpath, open } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { workspace } from './config.js';
import { noLinks } from './patches.js';
import { readTextBytes } from './text-files.js';
import { within, digest } from './script-project-fs.js';
import { AppError, candidateBase, guid } from './schemas.js';
import { buildTask } from './build-schemas.js';
import { z } from 'zod';

export const buildRoot = path.join(workspace, '.local/p4/builds');
export const buildDir = (id: string) => path.join(buildRoot, guid.parse(id));
export function checkInputBytes(total: number) {
  if (total > 256 * 1024 * 1024) throw new AppError('BUILD_INPUT_LIMIT', '构建输入总计超过 256 MiB。');
}
export async function safeChild(root: string, relative: string) {
  const file = path.resolve(root, relative);
  if (!within(root, file)) throw new AppError('BUILD_PATH_NOT_ALLOWED', '构建路径越界。');
  await noLinks(file);
  return file;
}
export async function stableBytes(file: string, max = 16 * 1024 * 1024) {
  const b = await readTextBytes(file, max); return { bytes: b, sha256: digest(b) };
}
export async function fileIdentity(file: string, maximum = 256 * 1024 * 1024) {
  await noLinks(file); const handle = await open(file, 'r');
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.size > BigInt(maximum)) throw new AppError('BUILD_FILE_LIMIT', '构建文件不是普通文件或超过限制。');
    const hash = createHash('sha256'), buffer = Buffer.alloc(65536); let bytes = 0;
    for (;;) { const n = (await handle.read(buffer, 0, buffer.length, null)).bytesRead; if (!n) break;
      bytes += n; if (bytes > maximum) throw new AppError('BUILD_FILE_LIMIT', '构建文件读取量超过限制。'); hash.update(buffer.subarray(0, n)); }
    const after = await handle.stat({ bigint: true });
    if (BigInt(bytes) !== before.size || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs)
      throw new AppError('BUILD_INPUT_CHANGED', '读取构建文件时发生变化。');
    return { sha256: hash.digest('hex').toUpperCase(), bytes };
  } finally { await handle.close(); }
}
export async function saveRecord(directory: string, value: unknown) {
  await noLinks(directory);
  const temporary = path.join(directory, `record-${randomUUID()}.tmp`);
  await writeFile(temporary, JSON.stringify(value, null, 2), { flag: 'wx' });
  await rename(temporary, path.join(directory, 'record.json'));
}
const file = z.object({ path: z.string().max(512), sha256: z.string().regex(/^[A-F0-9]{64}$/), bytes: z.number().int().nonnegative() }).strict();
export const buildRecord = z.object({ schemaVersion: z.literal(1), projectId: z.string(), taskId: z.string(), buildId: guid,
  task: buildTask, state: z.enum(['preparing', 'queued', 'running', 'succeeded', 'failed', 'interrupted']),
  createdAtUtc: z.string(), finishedAtUtc: z.string().nullable(), workerPid: z.number().int().nullable(),
  playtest: z.literal(true).optional(),
  sourceRoot: z.string(), lockKey: z.string().regex(/^[A-F0-9]{64}$/),
  inputs: z.array(file).max(10000), inputsSha256: z.string(), configSha256: z.string(),
  executable: z.string(), executableSha256: z.string(), toolVersion: z.string().nullable(),
  mapCandidate: z.object({ mapId: z.string(), planId: guid, inputPath: z.string(), sourceSnapshotId: z.string(),
    candidateSnapshotId: z.string(), baseCandidate: candidateBase.optional() }).nullable().default(null),
  dependencyVersions: z.array(z.object({ path: z.string(), name: z.string(), version: z.string() })).max(1000),
  candidate: z.object({ planId: guid, fileId: z.string(), sourceSnapshotId: z.string(), candidateSnapshotId: z.string() }).nullable(),
  candidateBatch: z.object({ batchId: guid, batchSnapshotId: z.string(), planIds: z.array(guid).max(16) }).nullable().default(null),
  exitCode: z.number().int().nullable(), failureCode: z.string().nullable(), failureMessage: z.string().max(512).optional(),
  log: file.nullable(), artifacts: z.array(file).max(128), terminationConfirmed: z.boolean(),
  validation: z.object({ build: z.enum(['not_run', 'passed', 'failed']), deployment: z.literal('not_run'), gameplay: z.literal('not_run'), runtimeIdentity: z.literal('unknown') })
}).strict();
export type BuildRecord = z.infer<typeof buildRecord>;
export async function loadBuild(buildId: string) {
  const directory = buildDir(buildId); await noLinks(directory);
  const record = buildRecord.parse(JSON.parse((await stableBytes(path.join(directory, 'record.json'), 4 * 1024 * 1024)).bytes.toString('utf8')));
  if (record.buildId !== buildId || record.task.taskId !== record.taskId) throw new AppError('BUILD_RECORD_INVALID', '构建记录身份不符。');
  return { directory, record };
}
export async function makeDirectory(file: string) { await noLinks(file); await mkdir(file, { recursive: true }); await noLinks(file); }
export async function projectRoot(file: string) { await noLinks(file); return realpath(file); }
