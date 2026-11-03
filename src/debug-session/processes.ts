import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { z } from 'zod';
import { workspace } from '../mcp-server/config.js';
import { AppError } from '../mcp-server/schemas.js';

export type DebugProcess = { pid: number; name: string; executablePath: string; commandLine: string; createdAtUtc: string | null };
export type ProcessDriver = { inspect(): Promise<DebugProcess[]>; launch(executable: string, args: string[], cwd: string): Promise<number> };
export const windowsDriver: ProcessDriver = {
  async inspect() {
    if (process.platform !== 'win32') throw new AppError('PLATFORM_NOT_SUPPORTED', '调试入口首版仅支持 Windows。');
    return new Promise((resolve, reject) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(workspace, 'scripts/debug-processes.ps1')],
        { windowsHide: true, timeout: 10000, maxBuffer: 256 * 1024, encoding: 'utf8' }, (error, stdout) => {
          if (error) { reject(new AppError('DEBUG_PROCESS_CHECK_FAILED', '进程检查失败，未启动或归档。')); return; }
          try { resolve(z.object({ processes: z.array(z.object({ pid: z.number().int(), name: z.string(), executablePath: z.string(), commandLine: z.string(), createdAtUtc: z.string().nullable() })) }).parse(JSON.parse(stdout.replace(/^\uFEFF/, ''))).processes); }
          catch { reject(new AppError('DEBUG_PROCESS_CHECK_FAILED', '进程检查结果无效。')); }
        });
    });
  },
  async launch(executable, args, cwd) {
    return new Promise((resolve, reject) => {
      // Hide the launcher's console; CS2 creates its own interactive tools window.
      const child = spawn(executable, args, { cwd, shell: false, detached: true, windowsHide: true, stdio: 'ignore' });
      child.once('error', () => reject(new AppError('DEBUG_LAUNCH_FAILED', '无法启动登记的 CS2 工具进程。')));
      child.once('spawn', () => { child.unref(); resolve(child.pid!); });
    });
  }
};
export async function requireStopped(driver: ProcessDriver) {
  const processes = await driver.inspect();
  if (processes.length) throw new AppError('DEBUG_PROCESS_RUNNING', `仍有 CS2/Workshop 进程：${processes.map(p => `${p.name}(${p.pid})`).join(', ')}。请自行结束后重试；工具不会终止进程。`);
}
