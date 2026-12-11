import { z } from 'zod';
import { catalogMaterialHint } from './surface-materials.js';
import { patchVector } from './schemas.js';

const local = z.literal('local');
const material = z.string().max(256).regex(/^materials\/(?:[\w-]+\/)*[\w-]+\.vmat$/).describe(catalogMaterialHint);
const dimension = z.number().min(0.125).max(4096);
const horizontal = patchVector.describe('水平单位向量 [x, y, 0]');
export const waterMaterial = 'materials/de_aztec/hr_aztec/hr_aztec_water_shallow.vmat';
export const ladderMaterial = 'materials/tools/toolsinvisibleladder.vmat';
export const ladderClip = 'materials/tools/toolsclip.vmat';
export const fountainEffect = 'particles/maps/de_inferno/inferno_fountain_top_spout.vpcf';
export const drainpipeModels = ['128_a', 'transition_01_a', 'cap_a'].map(suffix =>
  'models/generic/gutter_kit_01/gk01_pipe_01_' + suffix + '.vmdl');

export const createWaterSurface = z.strictObject({
  type: z.literal('create_water_surface'), coordinateSpace: local,
  min: patchVector.describe('池内左下角 [x, y, 池底标高]'),
  max: patchVector.describe('池内右上角 [x, y, 水位]'),
  material: z.literal(waterMaterial).describe('此材质须可从已登记资源来源读取，规划时自动核对资源哈希。'),
}).refine(({ min, max }) => min.every((n, i) => max[i] - n >= 0.125), '需要有序的池内边界与池底到水面的深度');

export const fitWindowTrim = z.strictObject({
  type: z.literal('fit_window_trim'), coordinateSpace: local,
  bottomCenter: patchVector.describe('洞口的外墙面底边中心'), outward: horizontal,
  width: dimension, height: dimension, frameWidth: dimension, frameDepth: dimension,
  sillProjection: dimension, sillDrop: dimension, sillThickness: dimension, material,
});

const ladderResources = '项目资源来源须包含梯子用到的 ' + ladderClip + ' 和 ' + ladderMaterial + '。';
const ladderPlacement = z.strictObject({
  type: z.literal('place_climbable_ladder'), coordinateSpace: local,
  bottom: patchVector.describe('梯子底部的墙面中心'), topZ: z.number(), outward: horizontal,
  width: z.number().min(16).max(64), standOff: z.number().min(4).max(24),
});
export const placeClimbableLadder = z.union([
  ladderPlacement.extend({ rungSpacing: z.number().min(8).max(24), material }).describe(ladderResources),
  ladderPlacement.extend({ visualAsset: z.literal('train_ladder_a')
    .describe('Valve Train 的 32、64、128 单位梯段。梯高须为 32 的倍数，项目资源来源须包含该模型。') }).describe(ladderResources),
]);

const railingPlacement = z.strictObject({
  type: z.literal('place_railing_run'), coordinateSpace: local,
  points: z.array(patchVector).min(2).max(5).describe('沿阶梯至平台的扶手底线端点'),
});
export const placeRailingRun = z.union([
  railingPlacement.extend({ height: z.number().min(16).max(64), maxPostSpacing: z.number().min(24).max(128),
    thickness: z.number().min(1).max(8), material }),
  railingPlacement.extend({ assetKit: z.literal('cbble_metal_railing')
    .describe('Valve Cobblestone 的水平扶手、立柱和专用斜梯扶手。预览列出每件模型、变换与拼接端点。') }),
]);

export const placeFountainJet = z.strictObject({
  type: z.literal('place_fountain_jet'), coordinateSpace: local, origin: patchVector, angles: patchVector.optional(),
  effect: z.literal(fountainEffect).describe('使用已验证的粒子路径，项目资源来源须包含其编译资源。'), startActive: z.boolean().optional().describe('默认随图启动。'),
});

export const placeDrainpipeRun = z.strictObject({
  type: z.literal('place_drainpipe_run'), coordinateSpace: local, outlet: patchVector, foot: patchVector,
  offsetBaseZ: z.number().describe('原生偏置管件低端标高。高端降低到墙脚的水平偏置为 6，管件高度为 16。'),
}).describe('项目资源来源须包含落水管模型 ' + drainpipeModels.join('、') + '。');
