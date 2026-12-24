import type { Config } from '../config.js';
import { debugProfileInput, debugStatusInput, debugSessionInput, debugListInput, logAnalyzeInput, logSearchInput,
  debugPreview, debugLaunch, debugStatus, debugArchive, debugClose, debugList, logAnalyze, logSearch } from '../debug-tools.js';
import type { RegisterTool } from './register-tool.js';

export function registerDebugTools(register: RegisterTool, config: Config) {
  register('debug_preview', '预览调试配置、路径、固定参数和进程，不启动游戏。安装路径取本机配置或 CS2_GAME_ROOT。', debugProfileInput, input => debugPreview(config, input));

  register('debug_launch', '仅按用户要求启动登记 addon 的 Workshop 调试并记录日志。禁止自定义程序和参数，不改 Steam 持久设置、不自动进图。', debugProfileInput, input => debugLaunch(config, input), { readOnlyHint: false, idempotentHint: false, openWorldHint: true });

  register('debug_status', '查询当前或指定调试会话和进程，不读运行中日志。', debugStatusInput, input => debugStatus(config, input));

  register('debug_archive', '调试结束后归档登记日志，保留原件并返回 ID。须 confirmEnded=true 且 CS2/Workshop 已停止。', debugSessionInput, input => debugArchive(config, input), { readOnlyHint: false });

  register('debug_close', '调试结束后用 confirmEnded=true 关闭会话记录，不杀进程、不删日志。', debugSessionInput, input => debugClose(config, input), { readOnlyHint: false });

  register('debug_list_sessions', '按 sessionId 升序分页列出会话和归档日志 ID，无须安装 CS2，不读正文。', debugListInput, input => debugList(config, input));

  register('log_analyze', '归档日志分阶段统计，返回 diagnosticId。view=full 展开栈、上下文和位置；profileId 汇总标记，full 校验 source map 哈希并关联源码。日志无法证明加载版本或试玩通过。', logAnalyzeInput, input => logAnalyze(config, input), {},
    report => {
      const counts = report.severityCounts;
      const categories = [...new Set(report.events.map(event => event.category))].slice(0, 6);
      const found = categories.length ? `。主要类型 ${categories.join('、')}` : '';
      return `已分析归档 ${report.logId} 的 ${report.totalLines} 行，识别 ${counts.error} 次错误、${counts.warning} 次警告和 ${counts.info} 次提示${found}。详情见 structuredContent，可用 log_search 定位证据。`;
    });

  register('log_search', '按字面 query 忽略大小写搜索归档，或按 diagnosticId 取证。返回脱敏行及去重上下文，query 用 nextAfterLine 续页。排除聊天行。', logSearchInput, input => logSearch(config, input), {},
    report => `归档 ${report.logId} 共匹配 ${report.totalMatches} 行，本页返回 ${report.matches.length} 行。行文与续页位置见 structuredContent。`);
}
