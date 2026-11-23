import { z } from 'zod';
import { patchVector, guid, snapshot, AppError } from './schemas.js';
import type { Config } from './config.js';
import { smartPropHash } from './model-assets.js';
import { smartPropPath } from './model-schemas.js';
import { pathShape } from './path-geometry.js';
import { kitRouteFit } from './smart-prop-kits.js';
import { profileList, registeredSmartProp } from './smart-prop-profiles.js';
import { extractSmartProp } from './smartprop-extract.js';
export { smartPropAssets } from './smart-prop-profiles.js';

const endpoints = { start: patchVector, end: patchVector };
const legacyProfiles = profileList.flatMap(p => p.legacyLinear && 'length' in p.controls
  ? [{ asset: p.asset, length: p.controls.length }] : []);
export const placeLinearSmartProp = z.strictObject({
  type: z.literal('place_linear_smartprop'), asset: z.enum(legacyProfiles.map(p => p.asset)),
  coordinateSpace: z.literal('local'), ...endpoints,
});
export const resizeLinearSmartProp = z.strictObject({
  type: z.literal('resize_linear_smartprop'), objectId: guid,
  length: z.number().min(Math.min(...legacyProfiles.map(p => p.length.min)))
    .max(Math.max(...legacyProfiles.map(p => p.length.max))),
});
const surface = z.strictObject({ meshId: guid, topologyHash: snapshot, faceId: z.int().min(0).max(127) });
const size = { width: z.number().positive(), height: z.number().positive() };
const options = {
  parameters: z.record(z.string().min(1).max(128), z.union([z.boolean(), z.number(), z.string().max(256)]))
    .refine(values => Object.keys(values).length > 0 && Object.keys(values).length <= 32).optional(),
  variant: z.string().min(1).max(128).optional(), seed: z.int32().nonnegative().optional(),
};
export const placeNativeSmartProp = z.strictObject({
  type: z.literal('place_smartprop'), asset: smartPropPath, coordinateSpace: z.literal('local'), ...options,
  fit: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('line'), ...endpoints }),
    z.strictObject({
      kind: z.literal('rect'),
      surface,
      center: patchVector.describe('world 直属网格上的矩形中心，坐标基与 world 一致。'),
      ...size,
      widthDirection: z.array(z.number().min(-1).max(1)).length(3).optional()
        .describe('宽边的参考方向，投影到目标面。水平面默认沿 +X。'),
    }),
    z.strictObject({ kind: z.literal('path'), path: pathShape }),
    z.strictObject({ kind: z.literal('point'), origin: patchVector, angles: patchVector.optional() }),
  ]),
});
export const placeSmartProp = z.union([placeNativeSmartProp,
  z.strictObject({ type: z.literal('place_smartprop'), coordinateSpace: z.literal('local'), fit: kitRouteFit }),
]);
export const editSmartProp = z.union([
  z.strictObject({ type: z.literal('edit_smartprop'), objectId: guid, length: z.number().positive() }),
  z.strictObject({ type: z.literal('edit_smartprop'), objectId: guid, ...endpoints }),
  z.strictObject({ type: z.literal('edit_smartprop'), objectId: guid, size: z.strictObject(size), surface }),
  z.strictObject({ type: z.literal('edit_smartprop'), objectId: guid, path: pathShape }),
  z.strictObject({ type: z.literal('edit_smartprop'), objectId: guid, ...options })
    .refine(value => value.parameters !== undefined || value.variant !== undefined || value.seed !== undefined),
]);

export function isSmartPropPlacement(type: unknown) {
  return type === 'place_linear_smartprop' || type === 'place_smartprop';
}

export function isSmartPropOperation(type: unknown) {
  return isSmartPropPlacement(type) || type === 'resize_linear_smartprop' || type === 'edit_smartprop';
}

export async function verifiedSmartProp(config: Config, projectId: string, asset: unknown) {
  const profile = typeof asset === 'string' ? registeredSmartProp(asset) : undefined;
  if (!profile) throw new AppError('SMARTPROP_PROFILE_NOT_FOUND', '该资产没有可用的 SmartProp 档案。');
  const hash = await smartPropHash(config, projectId, profile.asset);
  if (hash !== profile.sha256) throw new AppError('SMARTPROP_RESOURCE_CHANGED', '资源版本变化，请重新核对定位器结构。');
  return { asset: profile.asset, hash };
}

export const describeSmartPropInput = z.strictObject({ projectId: z.string().min(1), asset: smartPropPath });
export async function describeSmartProp(config: Config, { projectId, asset }: z.infer<typeof describeSmartPropInput>) {
  const profile = registeredSmartProp(asset);
  if (!profile) return { ...await extractSmartProp(config, { projectId, asset }), sourceWrite: false };
  await verifiedSmartProp(config, projectId, asset);
  return { ...profile, sourceWrite: false };
}

export const smartPropSelection = { objectId: guid, snapshotId: snapshot };
