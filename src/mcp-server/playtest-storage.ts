import path from 'node:path';
import { createServer } from 'node:net';
import { unlink } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { z } from 'zod';
import { buildRoot, fileIdentity, loadBuild, makeDirectory, safeChild, saveRecord, stableBytes } from './build-storage.js';
import { AppError, guid } from './schemas.js';
import { digest } from './script-project-fs.js';

const stateSchema = z.object({
  latest: guid.nullable(),
  staged: z.boolean(),
  rollback: guid.nullable(),
  activated: z.boolean(),
  installing: z.object({ deploymentId: guid, buildId: guid, mode: z.enum(['apply', 'restore']) }).nullable(),
  retiredBuilds: z.array(guid),
  retiredBackups: z.array(guid),
}).strict();
export type PlaytestState = z.infer<typeof stateSchema>;

const identity = (projectId: string, mapId: string) => digest(JSON.stringify([projectId, mapId]));
const directoryFor = (id: string) => path.join(buildRoot, 'playtest', id);

export async function readPlaytest(projectId: string, mapId: string): Promise<PlaytestState> {
  const directory = directoryFor(identity(projectId, mapId));
  try {
    const file = await safeChild(directory, 'record.json');
    return stateSchema.parse(JSON.parse((await stableBytes(file)).bytes.toString('utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { latest: null, staged: false, rollback: null, activated: false, installing: null, retiredBuilds: [], retiredBackups: [] };
  }
}

export async function withPlaytest<T>(projectId: string, mapId: string,
  action: (state: PlaytestState, save: () => Promise<void>) => Promise<T>) {
  const id = identity(projectId, mapId), directory = directoryFor(id);
  const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\cs2-map-playtest-' + id : '\0cs2-map-playtest-' + id;
  const deadline = Date.now() + 30_000;
  let guard;
  for (;;) {
    const server = createServer(socket => socket.destroy());
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(endpoint, resolve);
      });
      guard = server;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      if (Date.now() >= deadline) throw new AppError('PLAYTEST_BUSY', '该地图正在更新试玩记录，请重试。');
      await setTimeout(100);
    }
  }
  try {
    await makeDirectory(directory);
    const state = await readPlaytest(projectId, mapId);
    return await action(state, () => saveRecord(directory, state));
  } finally {
    await new Promise<void>(resolve => guard.close(() => resolve()));
  }
}

export async function prunePlaytestBuilds(projectId: string, mapId: string, state: PlaytestState) {
  const stillNeeded: string[] = [];
  for (const buildId of state.retiredBuilds) {
    if (state.installing?.buildId === buildId) { stillNeeded.push(buildId); continue; }
    try {
      const { directory, record } = await loadBuild(buildId);
      if (!record.playtest || record.projectId !== projectId || record.task.mapId !== mapId) continue;
      for (const artifact of record.artifacts.filter(entry => /\.vpk$/i.test(entry.path))) {
        try {
          const output = await safeChild(path.join(directory, 'work'), record.task.outputDirectory);
          const file = await safeChild(output, artifact.path);
          if ((await fileIdentity(file)).sha256 !== artifact.sha256) continue;
          await unlink(file);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') stillNeeded.push(buildId);
    }
  }
  state.retiredBuilds = stillNeeded;
}
