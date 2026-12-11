import { spawn } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';
import { workspace } from './config.js';
import { AppError, errorOutput } from './schemas.js';

export const adapterPath = path.join(workspace, '.local/bin/MapAdapter/Debug/net10.0/MapAdapter.dll');
export function runProcess(args: string[], timeoutMs = 15000, maxBytes = 4 * 1024 * 1024,
  input?: string | Buffer, executable = adapterPath): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn('dotnet', [executable, ...args], { cwd: workspace, shell: false, windowsHide: true,
      env: { ...process.env, DOTNET_CLI_HOME: path.join(workspace, '.local/dotnet-home'), DOTNET_CLI_TELEMETRY_OPTOUT: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.on('error', () => { /* Process exit/error below reports an early close. */ });
    child.stdin.end(input, 'utf8');
    const out: Buffer[] = [], err: Buffer[] = [];
    let bytes = 0;
    let failure: AppError | undefined;
    const stop = (error: AppError) => { failure ??= error; child.kill(); };
    const timer = setTimeout(() => stop(new AppError('ADAPTER_TIMEOUT', 'adapter 超时。')), timeoutMs);
    for (const [stream, chunks] of [[child.stdout, out], [child.stderr, err]] as const) stream.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) stop(new AppError('ADAPTER_OUTPUT_LIMIT', 'adapter 输出超过限制。'));
      else if (!failure) chunks.push(chunk);
    });
    child.on('error', () => { clearTimeout(timer); reject(new AppError('ADAPTER_UNAVAILABLE', '无法启动 dotnet adapter。')); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (err.length) console.error(Buffer.concat(err).toString('utf8'));
      try {
        const value: unknown = JSON.parse(Buffer.concat(out).toString('utf8'));
        if (code !== 0) {
          const error = errorOutput.safeParse(value);
          return reject(error.success ? new AppError(error.data.code, error.data.message) : new AppError('ADAPTER_FAILED', `adapter 退出码 ${code}`));
        }
        resolve(value);
      } catch { reject(new AppError('ADAPTER_INVALID_OUTPUT', `adapter 返回无效 JSON，退出码 ${code}`)); }
    });
  });
}
export async function query<T>(action: string, map: string, input: unknown, schema: z.ZodType<T>): Promise<T> {
  const value = await runProcess([action, '--map', map, '--query', JSON.stringify(input)]);
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError('ADAPTER_INVALID_OUTPUT', 'adapter 输出不符合接口约定。');
  return result.data;
}
