import { z } from 'zod';
import { patchVector, guid, snapshot, AppError } from './schemas.js';
import type { Config } from './config.js';
import { smartPropHash } from './model-assets.js';
import { smartPropPath } from './model-schemas.js';
import { pathShape } from './path-geometry.js';
import { kitRouteFit } from './smart-prop-kits.js';
import profileData from '../MapAdapter/SmartPropProfiles.json' with { type: 'json' };

const axis = z.enum(['+X', '-X', '+Y', '-Y', '+Z', '-Z']);
const control = z.strictObject({
  elementPath: z.array(z.int().nonnegative()).min(1), locator: z.string(),
  field: z.enum(['m_vDeltaMin', 'm_vDeltaMax']), component: z.int().min(0).max(2),
  default: z.number(), min: z.number().positive(), max: z.number().positive(),
}).refine(entry => entry.min <= entry.max);
const profile = z.strictObject({
  asset: smartPropPath, sha256: snapshot,
  level: z.enum(['default_only', 'fit_verified', 'compiled', 'playtested']),
  classNames: z.array(z.string()).min(1),
  parameters: z.record(z.string(), z.unknown()), variants: z.null(),
  legacyLinear: z.boolean(), allowAdditionalConfigurations: z.boolean(), notes: z.string().optional(),
});
const lineProfile = profile.extend({
  fits: z.tuple([z.literal('line')]),
  frame: z.strictObject({ lengthAxis: z.literal('+Y'),
    slope: z.strictObject({ maxRisePerUnit: z.number().nonnegative(), via: z.literal('roll') }) }),
  controls: z.strictObject({ length: control.refine(entry => entry.field === 'm_vDeltaMax' && entry.component === 1) }),
});
const rectProfile = profile.extend({
  level: profile.shape.level.nullable(), fits: z.tuple([z.literal('rect')]), legacyLinear: z.literal(false),
  frame: z.strictObject({ widthAxis: axis, heightAxis: axis, surfaceOffset: z.number().min(0).max(16),
    horizontalOnly: z.boolean(), planeRotationParameter: z.string().min(1).optional() })
    .refine(frame => frame.widthAxis[1] !== frame.heightAxis[1]),
  controls: z.strictObject({ width: control, height: control }),
});
const shapeProfile = profile.extend({
  level: profile.shape.level.nullable(), legacyLinear: z.literal(false),
  frame: z.strictObject({}), controls: z.strictObject({}),
});
const pathProfile = shapeProfile.extend({
  fits: z.tuple([z.literal('path')]), pathReference: z.string().min(1), usesTrace: z.boolean(),
});
const pointProfile = shapeProfile.extend({ fits: z.tuple([z.literal('point')]) });
const profileList = z.array(z.union([lineProfile, rectProfile, pathProfile, pointProfile]))
  .refine(list => new Set(list.map(p => p.asset)).size === list.length).parse(profileData);
const profiles = new Map(profileList.map(profile => [profile.asset, profile]));
export const smartPropAssets = profileList.map(({ asset, level, fits }) => ({ asset, level, fits }));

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
export const placeNativeSmartProp = z.strictObject({
  type: z.literal('place_smartprop'), asset: smartPropPath, coordinateSpace: z.literal('local'),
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
]);

export function isSmartPropPlacement(type: unknown) {
  return type === 'place_linear_smartprop' || type === 'place_smartprop';
}

export function isSmartPropOperation(type: unknown) {
  return isSmartPropPlacement(type) || type === 'resize_linear_smartprop' || type === 'edit_smartprop';
}

export async function verifiedSmartProp(config: Config, projectId: string, asset: unknown) {
  const profile = typeof asset === 'string' ? profiles.get(asset) : undefined;
  if (!profile) throw new AppError('SMARTPROP_PROFILE_NOT_FOUND', '该资产没有可用的 SmartProp 档案。');
  const hash = await smartPropHash(config, projectId, profile.asset);
  if (hash !== profile.sha256) throw new AppError('SMARTPROP_RESOURCE_CHANGED', '资源版本变化，请重新核对定位器结构。');
  return { asset: profile.asset, hash };
}

export const describeSmartPropInput = z.strictObject({ projectId: z.string().min(1), asset: smartPropPath });
export async function describeSmartProp(config: Config, { projectId, asset }: z.infer<typeof describeSmartPropInput>) {
  await verifiedSmartProp(config, projectId, asset);
  return { ...profiles.get(asset), sourceWrite: false };
}

export const smartPropSelection = { objectId: guid, snapshotId: snapshot };
