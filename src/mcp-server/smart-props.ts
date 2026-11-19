import { z } from 'zod';
import { patchVector, guid, snapshot, AppError } from './schemas.js';
import type { Config } from './config.js';
import { smartPropHash } from './model-assets.js';

const gutter = 'models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart';
const railing = 'models/generic/trimkit_01/trimkit_01_railing_generic.vsmart';
const profiles = {
  [gutter]: '38C758DE34AC0DA614F914AE109FC72CA85B92CAB49C480FE536DEF70C0C3AC7',
  [railing]: '8C7277CB3A7BBDD2FF96453245D0A3EC3CC4A6EC65366544458898C117F301DA',
};

export const placeSmartProp = z.strictObject({
  type: z.literal('place_linear_smartprop'), asset: z.enum([gutter, railing]), coordinateSpace: z.literal('local'),
  start: patchVector, end: patchVector,
});

export const resizeSmartProp = z.strictObject({
  type: z.literal('resize_linear_smartprop'), objectId: guid, length: z.number().min(64).max(640),
});

export async function verifiedSmartProp(config: Config, projectId: string, asset: unknown) {
  if (asset !== gutter && asset !== railing) throw new AppError('SMARTPROP_UNSUPPORTED', '当前仅支持已登记的檐沟和栏杆直段。');
  const hash = await smartPropHash(config, projectId, asset);
  if (hash !== profiles[asset]) throw new AppError('SMARTPROP_RESOURCE_CHANGED', '资源版本变化，请重新核对定位器结构。');
  return { asset, hash };
}

export const smartPropSelection = { objectId: guid, snapshotId: snapshot };
