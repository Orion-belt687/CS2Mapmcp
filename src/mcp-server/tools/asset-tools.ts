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
  register('asset_search', '按路径查模型、材质、SmartProp、后处理和声音。sound 查录音，soundevent_bank 查库，播放名用 sound_list_events。', searchInput, input => searchAssets(config, input));

  register('sound_list_events', '按名称筛选并分页读取已登记 .vsndevts 库的地图事件名。', soundEventListInput, input => listSoundEvents(config, input));

  register('asset_inspect_declarations', '核对已登记 KV3 Pulse、模型或动画图的入口、材质组及参数；游戏行为另验。', assetInput, input => inspectAsset(config, input));

  register('smartprop_describe', '查 SmartProp 档案；已发现但未登记的资产返回提取草稿。',
    describeSmartPropInput, input => describeSmartProp(config, input));

  register('smartprop_extract', '从已登记来源的编译 SmartProp 提取配置草稿与证据。',
    extractSmartPropInput, input => extractSmartProp(config, input));

  register('smartprop_infer_ports', '从已登记模型 LOD0 开口推算接口，附置信度和截面证据。',
    inferPortsInput, input => inferPorts(config, input));

  register('map_inspect_smartprop', '查快照中 SmartProp 的输入及支持等级；支持的直段、矩形和路径附尺寸或节点。',
    mapQueryInput.extend(smartPropSelection).strict(),
    async input => queryMap(config, 'smartprop', input, input,
      z.object({ snapshotId: snapshot, locatorId: guid.optional(), parentId: guid.nullable(), instance: z.object({
        objectId: guid, asset: z.string().nullable(),
      }).passthrough() }).passthrough()));
}
