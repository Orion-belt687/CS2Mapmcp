import { z } from 'zod';
import { assetInput } from '../binding-schemas.js';
import type { Config } from '../config.js';
import { searchAssets, searchInput } from '../model-assets.js';
import { guid, snapshot, mapQueryInput } from '../schemas.js';
import { inspectAsset } from '../script-bindings.js';
import { queryMap } from '../map-edit-input.js';
import { describeSmartProp, describeSmartPropInput, smartPropSelection } from '../smart-props.js';
import { extractSmartProp, extractSmartPropInput } from '../smartprop-extract.js';
import { inferPorts, inferPortsInput } from '../smartprop-ports.js';
import { listSoundEvents, soundEventListInput } from '../sound-assets.js';
import type { RegisterTool } from './register-tool.js';

export function registerAssetTools(register: RegisterTool, config: Config) {
  register('asset_search', '按路径片段搜索模型、材质、SmartProp、后处理及声音资源。kind=sound 搜录音，kind=soundevent_bank 搜事件库，库内可播放名称用 sound_list_events。', searchInput, input => searchAssets(config, input));

  register('sound_list_events', '从已登记资源来源中的一个 .vsndevts 事件库读取可用于地图的事件名，支持按名字过滤和分页。', soundEventListInput, input => listSoundEvents(config, input));

  register('asset_inspect_declarations', '读取登记的文本 KV3 Pulse、模型或动画图声明，核对入口、材质组及参数名；不验证游戏行为。', assetInput, input => inspectAsset(config, input));

  register('smartprop_describe', '核对 SmartProp 资源。已登记资产返回档案，其他已发现资源返回提取草稿。',
    describeSmartPropInput, input => describeSmartProp(config, input));

  register('smartprop_extract', '读取已登记来源的编译 SmartProp，提取配置草稿和资源证据。',
    extractSmartPropInput, input => extractSmartProp(config, input));

  register('smartprop_infer_ports', '从已登记模型的 LOD0 开口边界推算接口草稿，返回置信度和截面证据。',
    inferPortsInput, input => inferPorts(config, input));

  register('map_inspect_smartprop', '读取指定快照上的 SmartProp 输入字段和支持等级。已支持的直段、矩形和路径另返回相应的尺寸或节点。',
    mapQueryInput.extend(smartPropSelection).strict(),
    async input => queryMap(config, 'smartprop', input, input,
      z.object({ snapshotId: snapshot, locatorId: guid.optional(), parentId: guid.nullable(), instance: z.object({
        objectId: guid, asset: z.string().nullable(),
      }).passthrough() }).passthrough()));
}
