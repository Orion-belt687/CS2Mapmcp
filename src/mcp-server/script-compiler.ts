import childProcess, { type ChildProcess, type SpawnOptions } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

// Installed only in the dedicated worker, never in the MCP process. The pinned native
// TypeScript API launches through node:child_process; retain owned handles so cleanup
// does not depend on Windows process enumeration/taskkill permissions.
export function installCompilerProcessGuard() {
  const originalSpawn = childProcess.spawn;
  const children = new Set<ChildProcess>();
  childProcess.spawn = ((command: string, args?: readonly string[] | SpawnOptions, options?: SpawnOptions) => {
    const child = Array.isArray(args)
      ? originalSpawn(command, args, { ...options, windowsHide: true })
      : originalSpawn(command, { ...(args as SpawnOptions | undefined), windowsHide: true });
    children.add(child);
    child.once('close', () => children.delete(child));
    return child;
  }) as typeof childProcess.spawn;
  syncBuiltinESMExports();
  let cancelling = false;
  process.on('message', async (message: unknown) => {
    if (cancelling || (message as { type?: string })?.type !== 'cancel') return;
    cancelling = true;
    try {
      await Promise.all([...children].map(child => new Promise<void>((resolve, reject) => {
        child.once('close', () => resolve());
        child.once('error', reject);
        child.stdin?.destroy();
        if (!child.kill('SIGKILL') && child.exitCode === null) reject(new Error('无法停止编译子进程'));
      })));
      process.send?.({ type: 'cleaned' }, () => process.exit(124));
    } catch {
      process.send?.({ type: 'cleanup_failed' }, () => process.exit(125));
    }
  });
  return { isCancelling: () => cancelling };
}
