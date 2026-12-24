import { diffInput, diffApi } from '../api-diff.js';
import { captureInput, listInput, readInput, captureApi, listApi, readApi } from '../api-snapshots.js';
import { bindingsInput } from '../binding-schemas.js';
import type { Config } from '../config.js';
import { checkBindings } from '../script-bindings.js';
import { scriptProjectInput } from '../script-project-schemas.js';
import { checkScriptProject } from '../script-projects.js';
import { apiLookupInput, scriptCheckInput, lookupApi, checkScript } from '../scripts.js';
import type { RegisterTool } from './register-tool.js';

export function registerScriptTools(register: RegisterTool, config: Config) {
  register('script_api_lookup', '查本机 point_script.d.ts 声明、行号及 API 基线，不执行脚本。', apiLookupInput,
    input => lookupApi(config, input));

  register('script_api_capture', '保存本机 API 声明与配置快照，保留旧基线。', captureInput, input => captureApi(config, input), { readOnlyHint: false });

  register('script_api_list', '按 baselineId 分页列出项目历史基线，不读取游戏文件。', listInput, input => listApi(config, input));

  register('script_api_read', '校验并分页读取已保存的声明或配置；比较版本用 script_api_diff。', readInput, input => readApi(config, input));

  register('script_api_diff', '比较两份 API 基线，可用相同工程输入和检查器对照诊断变化，不执行源码。', diffInput, input => diffApi(config, input));

  register('script_check', '用本机 API 声明检查登记 JS 的语法与类型，不执行或编译资源。', scriptCheckInput,
    input => checkScript(config, input));

  register('script_check_project', '用本机声明检查 TS/JS 入口和依赖，返回诊断与覆盖范围。缺依赖不能判通过，不执行源码或构建。', scriptProjectInput,
    input => checkScriptProject(config, input));

  register('script_check_bindings', '静态核对地图与脚本的回调、字面量 Pulse 和材质组调用；动态关系标为未解析。', bindingsInput, input => checkBindings(config, input));
}
