import { spawn, execFile } from 'node:child_process';
import path from 'node:path';
import { open, unlink } from 'node:fs/promises';
import { loadBuild, saveRecord, safeChild, fileIdentity, stableBytes } from './build-storage.js';
import { digest } from './script-project-fs.js';
import { AppError } from './schemas.js';
import { buildRoot } from './build-storage.js';
import { prunePlaytestBuilds, withPlaytest } from './playtest-storage.js';

// This worker belongs to a single persisted build. It can outlive the stdio MCP server.
const { directory, record } = await loadBuild(process.argv[2]);
const lock = path.join(buildRoot, 'locks', `${record.lockKey}.lock`);
if (record.state !== 'queued' || record.configSha256 !== digest(JSON.stringify(record.task)) ||
    JSON.parse((await stableBytes(lock, 4096)).bytes.toString('utf8')).buildId !== record.buildId)
  throw new AppError('BUILD_RECORD_INVALID', 'Worker 记录或输出锁身份不符。');
const workerLock = await open(path.join(directory, 'worker.lock'), 'wx');
record.workerPid = process.pid; record.state = 'running'; await saveRecord(directory, record);
const work = path.join(directory, 'work'), cwd = await safeChild(work, record.task.workingDirectory);
const output = await safeChild(work, record.task.outputDirectory);
let allStopped = true;

async function stopTree(pid: number) {
  if (process.platform === 'win32') {
    if (!process.env.SystemRoot) return false;
    return new Promise<boolean>(resolve => {
      execFile(path.join(process.env.SystemRoot!, 'System32/taskkill.exe'), ['/PID', String(pid), '/T', '/F'],
        { windowsHide: true, timeout: 10000, maxBuffer: 65536 }, error => {
          if (!error) return resolve(true);
          // The process can finish between the timeout and taskkill. An unknown failure stays locked.
          resolve(false);
        });
    });
  }
  try { process.kill(-pid, 'SIGKILL'); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === 'ESRCH'; }
}

async function execute(args: string[], timeoutMs: number, limit: number, onData: (b: Buffer) => void) {
  return new Promise<{ code: number | null; failure: string | null }>((resolve) => {
    // No shell, no npm install; the only executable/arguments come from the saved fixed task.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => value !== undefined &&
      !/^(?:NODE_OPTIONS|NODE_PATH|NPM_CONFIG_.*|CS2_MCP_.*)$/i.test(key))) as Record<string, string>;
    env.INIT_CWD = cwd; env.PWD = cwd;
    const child = spawn(record.executable, args, { cwd, env, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let count = 0, failure: string | null = null, closing = false, settled = false, treeStopping: Promise<void> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const finish = async (code: number | null) => {
      if (settled) return; settled = true; closing = true; clearTimeout(timer); clearTimeout(watchdog); await treeStopping;
      resolve({ code, failure: failure ?? (code === 0 ? null : 'BUILD_EXIT_NONZERO') });
    };
    const stop = (code: string) => {
      if (failure || closing) return;
      failure = code;
      if (child.pid) treeStopping = stopTree(child.pid).then(ok => { allStopped &&= ok; if (!ok) child.kill(); });
      watchdog = setTimeout(() => { allStopped = false; child.stdout.destroy(); child.stderr.destroy(); void finish(null); }, 12000);
    };
    const timer = setTimeout(() => stop('BUILD_TIMEOUT'), timeoutMs);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (b: Buffer) => {
      const remaining = Math.max(0, limit - count); if (remaining) onData(b.subarray(0, remaining)); count += b.length;
      if (count > limit) stop('BUILD_OUTPUT_LIMIT');
    });
    child.once('error', () => { clearTimeout(timer); failure ??= 'BUILD_SPAWN_FAILED'; });
    child.once('close', code => { void finish(code); });
  });
}

try {
  if ((await fileIdentity(record.executable)).sha256 !== record.executableSha256)
    throw new AppError('BUILD_TOOL_CHANGED', '登记工具在准备后发生变化。');
  const version: Buffer[] = [];
  const probe = await execute(record.task.versionArgs, 5000, 65536, b => version.push(b));
  record.toolVersion = Buffer.concat(version).toString('utf8').trim().slice(0, 4096) || null;
  if (probe.failure) throw new AppError(probe.failure, '固定工具版本探测失败。');
  const log = await open(path.join(directory, 'build.log'), 'wx');
  const chunks: Buffer[] = []; let result;
  try {
    const args = record.task.args.map(v => v.replaceAll('{work}', work).replaceAll('{output}', output));
    result = await execute(args, record.task.timeoutMs, 8 * 1024 * 1024, b => chunks.push(b));
    // At most 8 MiB retained. Persist only after streams close; status never reads a changing log.
    await log.writeFile(Buffer.concat(chunks));
  } finally { await log.close(); }
  record.log = { path: 'build.log', ...await fileIdentity(path.join(directory, 'build.log'), 8 * 1024 * 1024) };
  record.exitCode = result.code;
  if (result.failure) throw new AppError(result.failure, '固定构建进程失败。');
  for (const input of record.inputs) if ((await fileIdentity(await safeChild(work, input.path), 16 * 1024 * 1024)).sha256 !== input.sha256)
    throw new AppError('BUILD_INPUT_MUTATED', '构建过程修改了输入副本，不能沿用构建前身份。');
  let total = 0;
  for (const relative of record.task.artifacts) {
    const identity = await fileIdentity(await safeChild(output, relative)); total += identity.bytes;
    if (total > 256 * 1024 * 1024) throw new AppError('BUILD_ARTIFACT_LIMIT', '产物总量超过 256 MiB。');
    record.artifacts.push({ path: relative.replaceAll('\\', '/'), ...identity });
  }
  record.state = 'succeeded'; record.validation.build = 'passed';
} catch (e) {
  record.state = allStopped ? 'failed' : 'interrupted'; record.validation.build = 'failed';
  record.failureCode = e instanceof AppError ? e.code : (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'BUILD_REQUIRED_FILE_MISSING' : 'BUILD_WORKER_FAILED';
  record.artifacts = [];
} finally {
  record.finishedAtUtc = new Date().toISOString(); record.terminationConfirmed = allStopped;
  try {
    if (record.state === 'succeeded' && record.playtest && record.task.mapId) {
      const mapId = record.task.mapId;
      await withPlaytest(record.projectId, mapId, async (state, save) => {
        if (state.latest && state.staged) state.retiredBuilds.push(state.latest);
        state.latest = record.buildId;
        state.staged = true;
        await saveRecord(directory, record);
        await save();
        await prunePlaytestBuilds(record.projectId, mapId, state);
        await save();
      });
    } else {
      await saveRecord(directory, record);
      if (record.playtest && record.state === 'failed' && allStopped) {
        for (const artifact of record.task.artifacts.filter(file => /\.vpk$/i.test(file))) {
          try {
            const file = await safeChild(output, artifact);
            if (!record.inputs.some(input => path.resolve(work, input.path).toLowerCase() === file.toLowerCase()))
              await unlink(file);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
              process.stderr.write(`清理失败的试玩包时出错：${String(error)}\n`);
          }
        }
      }
    }
  } finally {
    await workerLock.close();
    if (allStopped) { await unlink(path.join(directory, 'worker.lock')); await unlink(lock); }
  }
}
