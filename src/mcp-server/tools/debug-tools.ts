import type { Config } from '../config.js';
import { debugProfileInput, debugStatusInput, debugSessionInput, debugListInput, logAnalyzeInput, logSearchInput,
  debugPreview, debugLaunch, debugStatus, debugArchive, debugClose, debugList, logAnalyze, logSearch } from '../debug-tools.js';
import type { RegisterTool } from './register-tool.js';

export function registerDebugTools(register: RegisterTool, config: Config) {
  register('debug_preview', '只读预览登记的调试 profile、来源路径、固定启动参数和进程状态；不启动 CS2。安装路径来自本机配置或 CS2_GAME_ROOT。', debugProfileInput, input => debugPreview(config, input));

  register('debug_launch', '仅在用户要求开始本地地图调试时启动登记 addon 的 Workshop 环境；记录会话并启用本次日志。不修改 Steam 持久选项，不自动运行地图，不接受任意程序或参数。', debugProfileInput, input => debugLaunch(config, input), { readOnlyHint: false, idempotentHint: false, openWorldHint: true });

  register('debug_status', '只读查询项目当前或指定调试会话和游戏/工具进程状态；不读取运行中的日志。', debugStatusInput, input => debugStatus(config, input));

  register('debug_archive', '结束调试后显式归档登记日志，要求 confirmEnded=true 且 CS2/Workshop 均停止；保留游戏原日志，返回会话及日志 ID。', debugSessionInput, input => debugArchive(config, input), { readOnlyHint: false });

  register('debug_close', '结束调试后关闭不再采集的会话记录，要求 confirmEnded=true；不终止进程或删除日志。', debugSessionInput, input => debugClose(config, input), { readOnlyHint: false });

  register('debug_list_sessions', '分页列出本项目会话及已归档的日志 ID，按 sessionId 升序；不读取日志正文、不要求安装 CS2。', debugListInput, input => debugList(config, input));

  register('log_analyze', '分析已归档日志。默认返回分阶段简报、诊断次数和可用于 log_search 的 diagnosticId。view=full 展开调用栈、上下文和位置候选；profileId 可汇总登记的阶段标记，在 full 中按哈希校验本地 source map 关联源码。日志证据不证明试玩通过或加载版本。', logAnalyzeInput, input => logAnalyze(config, input), {},
    report => {
      const counts = report.severityCounts;
      const categories = [...new Set(report.events.map(event => event.category))].slice(0, 6);
      const found = categories.length ? `。主要类型 ${categories.join('、')}` : '';
      return `已分析归档 ${report.logId} 的 ${report.totalLines} 行，识别 ${counts.error} 次错误、${counts.warning} 次警告和 ${counts.info} 次提示${found}。详情见 structuredContent，可用 log_search 定位证据。`;
    });

  register('log_search', '在指定会话的已归档日志中按不区分大小写的字面文本 query 检索，或按简报的 diagnosticId 取证。返回脱敏的命中行及去重上下文；query 可用 nextAfterLine 续页。聊天行不会被检索或返回原文。', logSearchInput, input => logSearch(config, input), {},
    report => `归档 ${report.logId} 共匹配 ${report.totalMatches} 行，本页返回 ${report.matches.length} 行。行文与续页位置见 structuredContent。`);
}
