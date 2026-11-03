import path from 'node:path';
import { loadDebugConfig, debugId, debugConfigPath } from './config.js';
import { AppError, guid } from '../mcp-server/schemas.js';
import { windowsDriver } from './processes.js';
import { launchDebug, archiveDebug, closeDebug, previewDebug, statusDebug } from './sessions.js';

try {
  const args = process.argv.slice(2), action = args.shift();
  if (!['preview', 'launch', 'status', 'archive', 'close'].includes(action ?? '')) throw new AppError('INVALID_ARGUMENT', '用法：debug-session.ps1 preview|launch|status|archive|close。');
  const options = new Map<string, string>(); let confirmed = false;
  while (args.length) {
    const name = args.shift()!;
    if (name === '--confirm-ended') { if (confirmed) throw new AppError('INVALID_ARGUMENT', '重复的结束确认。'); confirmed = true; continue; }
    if (!['--config', '--profile', '--session'].includes(name) || options.has(name) || !args.length) throw new AppError('INVALID_ARGUMENT', '未知、重复或缺值的参数。');
    options.set(name, args.shift()!);
  }
  const config = await loadDebugConfig(path.resolve(options.get('--config') ?? debugConfigPath()));
  const profileId = options.get('--profile') ?? (config.profiles.length === 1 ? config.profiles[0].profileId : undefined), sessionId = options.get('--session');
  if (profileId) debugId.parse(profileId);
  if ((action === 'launch' || action === 'preview') && !profileId) throw new AppError('DEBUG_PROFILE_REQUIRED', '多个调试配置时必须指定 -ProfileId。');
  if (sessionId) guid.parse(sessionId);
  if ((action === 'archive' || action === 'close') && !sessionId) throw new AppError('INVALID_ARGUMENT', 'archive/close 必须指定 -SessionId。');
  const result = action === 'preview' ? await previewDebug(config, profileId!, windowsDriver)
    : action === 'launch' ? await launchDebug(config, profileId!, windowsDriver)
    : action === 'archive' ? await archiveDebug(config, sessionId!, confirmed, windowsDriver)
    : action === 'close' ? await closeDebug(sessionId!, confirmed, windowsDriver) : await statusDebug(sessionId, windowsDriver);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} catch (e) {
  process.stderr.write(JSON.stringify({ status: 'error', code: e instanceof AppError ? e.code : 'DEBUG_FAILED', message: e instanceof Error ? e.message : String(e) }, null, 2) + '\n');
  process.exitCode = 1;
}
