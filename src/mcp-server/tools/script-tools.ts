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
  register('script_api_lookup', '查询配置的本机 point_script.d.ts；返回直接声明、来源行号和 API 基线，不执行脚本。', apiLookupInput,
    input => lookupApi(config, input));

  register('script_api_capture', '保存配置的本机 API 声明和配套配置快照；写入本地历史记录，不覆盖已有基线。', captureInput, input => captureApi(config, input), { readOnlyHint: false });

  register('script_api_list', '列出本项目保存的 API 基线，按 baselineId 排序分页，不读取当前游戏文件。', listInput, input => listApi(config, input));

  register('script_api_read', '校验并分页读取已保存的 API 声明或配套配置；不进行版本差异分析。', readInput, input => readApi(config, input));

  register('script_api_diff', '比较两份保存基线的 API 结构；可在同一捕获工程输入和检查器下定位新增、消失与已有诊断。不执行源码。', diffInput, input => diffApi(config, input));

  register('script_check', '只读检查一个已配置的 JS 脚本；使用本机 API 声明，返回语法和类型诊断；不执行或编译游戏资源。', scriptCheckInput,
    input => checkScript(config, input));

  register('script_check_project', '只读检查已配置的 TS/JS 入口及依赖；以本机声明替换旧 API，返回原始源码诊断与覆盖范围。缺依赖不代表通过，不执行源码或构建。', scriptProjectInput,
    input => checkScriptProject(config, input));

  register('script_check_bindings', '检查配置内地图与脚本静态关联；包含回调注册、字面量 Pulse/材质组调用，动态关系明确未解析。', bindingsInput, input => checkBindings(config, input));
}
