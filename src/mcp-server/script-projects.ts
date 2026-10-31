import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { type Config, project } from './config.js';
import { AppError } from './schemas.js';
import { scriptProjectInput, scriptProjectOutput } from './script-project-schemas.js';
import { z } from 'zod';

// Separate worker retains its native compiler handles and acknowledges cleanup over IPC.
export function supervisedCheck(worker: string, input: unknown, timeoutMs = 30000, maxBytes = 1024 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worker], { shell: false, windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'] });
    let failure: AppError | undefined;
    let bytes = 0;
    const chunks: Buffer[] = [];
    let cleaned = false;
    let cleanupTimer: NodeJS.Timeout | undefined;
    child.on('message', (message: unknown) => { if ((message as { type?: string })?.type === 'cleaned') cleaned = true; });
    const stop = (error: AppError) => {
      if (failure) return;
      failure = error;
      if (child.connected) child.send({ type: 'cancel' }, () => {});
      cleanupTimer = setTimeout(() => {
        if (!child.kill('SIGKILL')) {
          child.stdin?.destroy(); child.stdout?.destroy(); child.stderr?.destroy();
          if (child.connected) child.disconnect();
          child.unref();
          reject(new AppError('SCRIPT_CLEANUP_FAILED', '无法确认工作进程停止，请核对进程状态。'));
        }
      }, 2000);
    };
    const timer = setTimeout(() => stop(new AppError('SCRIPT_CHECK_TIMEOUT', '工程检查超时，已停止本次检查进程。')), timeoutMs);
    child.stdout!.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > maxBytes) stop(new AppError('SCRIPT_OUTPUT_LIMIT', '工程检查输出超过限制。')); else if (!failure) chunks.push(chunk); });
    child.stderr!.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > maxBytes) stop(new AppError('SCRIPT_OUTPUT_LIMIT', '工程检查输出超过限制。')); });
    child.stdin!.on('error', () => {});
    child.once('error', () => { clearTimeout(timer); reject(new AppError('COMPILER_UNAVAILABLE', '无法启动工程检查进程。')); });
    child.once('close', async code => {
      clearTimeout(timer); clearTimeout(cleanupTimer);
      if (failure) { reject(cleaned ? failure : new AppError('SCRIPT_CLEANUP_FAILED', '检查未完成，工作进程已退出，但未确认所有编译子进程清理；请核对进程状态。')); return; }
      try {
        const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (result.error) reject(new AppError(result.error.code, result.error.message));
        else if (code !== 0) reject(new AppError('SCRIPT_COMPILER_FAILED', `工程检查进程退出码 ${code}`));
        else resolve(result);
      } catch { reject(new AppError('SCRIPT_COMPILER_FAILED', `工程检查返回无效结果，退出码 ${code}`)); }
    });
    child.stdin!.end(JSON.stringify(input));
  });
}

let busy = false;
export async function checkScriptProject(config: Config, input: z.infer<typeof scriptProjectInput>) {
  const p = project(config, input.projectId);
  if (!p.scripts) throw new AppError('SCRIPTS_NOT_CONFIGURED', '项目未配置 scripts。');
  if (!p.scripts.projects.some(s => s.scriptProjectId === input.scriptProjectId)) throw new AppError('SCRIPT_PROJECT_NOT_FOUND', '脚本工程未配置。');
  if (busy) throw new AppError('SCRIPT_CHECK_BUSY', '已有工程检查正在执行。');
  busy = true;
  try {
    return scriptProjectOutput.parse(await supervisedCheck(fileURLToPath(new URL('./script-project-worker.js', import.meta.url)), { config: { configVersion: 1, projects: [p] }, input }));
  } finally { busy = false; }
}


export async function analyzeBindingSources(config: Config, projectId: string, scriptProjectId: string): Promise<{ report: z.infer<typeof scriptProjectOutput>; calls: any[] }> {
  const p = project(config, projectId);
  if (!p.scripts?.projects.some(s => s.scriptProjectId === scriptProjectId)) throw new AppError('SCRIPT_PROJECT_NOT_FOUND', '脚本工程未配置。');
  if (busy) throw new AppError('SCRIPT_CHECK_BUSY', '已有工程检查正在执行。');
  busy = true;
  try {
    const result = await supervisedCheck(fileURLToPath(new URL('./script-project-worker.js', import.meta.url)), { config: { configVersion: 1, projects: [p] }, input: { projectId, scriptProjectId }, bindingMode: true });
    return z.object({ report: scriptProjectOutput, calls: z.array(z.any()).max(1000) }).parse(result);
  } finally { busy = false; }
}
