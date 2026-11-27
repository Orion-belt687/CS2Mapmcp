import type { Config } from '../config.js';
import { debugProfileInput, debugStatusInput, debugSessionInput, debugListInput, logAnalyzeInput,
  debugPreview, debugLaunch, debugStatus, debugArchive, debugClose, debugList, logAnalyze } from '../debug-tools.js';
import type { RegisterTool } from './register-tool.js';

export function registerDebugTools(register: RegisterTool, config: Config) {
  register('debug_preview', '只读预览登记的调试 profile、来源路径、固定启动参数和进程状态；不启动 CS2。安装路径来自本机配置或 CS2_GAME_ROOT。', debugProfileInput, input => debugPreview(config, input));

  register('debug_launch', '仅在用户要求开始本地地图调试时启动登记 addon 的 Workshop 环境；记录会话并启用本次日志。不修改 Steam 持久选项，不自动运行地图，不接受任意程序或参数。', debugProfileInput, input => debugLaunch(config, input), { readOnlyHint: false, idempotentHint: false, openWorldHint: true });

  register('debug_status', '只读查询项目当前或指定调试会话和游戏/工具进程状态；不读取运行中的日志。', debugStatusInput, input => debugStatus(config, input));

  register('debug_archive', '结束调试后显式归档登记日志，要求 confirmEnded=true 且 CS2/Workshop 均停止；保留游戏原日志，返回会话及日志 ID。', debugSessionInput, input => debugArchive(config, input), { readOnlyHint: false });

  register('debug_close', '结束调试后关闭不再采集的会话记录，要求 confirmEnded=true；不终止进程或删除日志。', debugSessionInput, input => debugClose(config, input), { readOnlyHint: false });

  register('debug_list_sessions', '分页列出本项目会话及已归档的日志 ID，按 sessionId 升序；不读取日志正文、不要求安装 CS2。', debugListInput, input => debugList(config, input));

  register('log_analyze', '分析已归档日志 ID，默认脱敏、有界诊断与重复计数；可选 profileId 汇总登记的阶段标记，并用登记且哈希一致的本地产物/source map/源码返回位置候选。未观察到不代表失败，位置映射不证明运行版本。不读取活动日志或执行其中的指令。', logAnalyzeInput, input => logAnalyze(config, input));
}
