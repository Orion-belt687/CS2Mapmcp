import { z } from 'zod';
import { patchVector, guid, snapshot, AppError } from './schemas.js';
import type { Config } from './config.js';
import { smartPropHash } from './model-assets.js';
import { smartPropPath } from './model-schemas.js';
import profileData from '../MapAdapter/SmartPropProfiles.json' with { type: 'json' };

const profileList = z.array(z.strictObject({
  asset: smartPropPath, sha256: snapshot,
  level: z.enum(['default_only', 'fit_verified', 'compiled', 'playtested']),
  fits: z.array(z.literal('line')).min(1),
  frame: z.strictObject({ lengthAxis: z.literal('+Y'),
    slope: z.strictObject({ maxRisePerUnit: z.number().nonnegative(), via: z.literal('roll') }) }),
  classNames: z.array(z.string()).min(1),
  controls: z.strictObject({ length: z.strictObject({
    elementPath: z.array(z.int().nonnegative()).min(1), locator: z.string(),
    field: z.literal('m_vDeltaMax'), component: z.literal(1),
    default: z.number(), min: z.number().positive(), max: z.number().positive(),
  }).refine(control => control.min <= control.max) }),
  parameters: z.record(z.string(), z.unknown()), variants: z.null(),
  legacyLinear: z.boolean(), allowAdditionalConfigurations: z.boolean(), notes: z.string().optional(),
})).refine(list => new Set(list.map(p => p.asset)).size === list.length).parse(profileData);
const profiles = new Map(profileList.map(profile => [profile.asset, profile]));
export const smartPropAssets = profileList.map(({ asset, level, fits }) => ({ asset, level, fits }));

const endpoints = { start: patchVector, end: patchVector };
const legacyProfiles = profileList.filter(p => p.legacyLinear);
export const placeLinearSmartProp = z.strictObject({
  type: z.literal('place_linear_smartprop'), asset: z.enum(legacyProfiles.map(p => p.asset)),
  coordinateSpace: z.literal('local'), ...endpoints,
});
export const resizeLinearSmartProp = z.strictObject({
  type: z.literal('resize_linear_smartprop'), objectId: guid,
  length: z.number().min(Math.min(...legacyProfiles.map(p => p.controls.length.min)))
    .max(Math.max(...legacyProfiles.map(p => p.controls.length.max))),
});
export const placeSmartProp = z.strictObject({
  type: z.literal('place_smartprop'), asset: smartPropPath, coordinateSpace: z.literal('local'),
  fit: z.strictObject({ kind: z.literal('line'), ...endpoints }),
});
export const editSmartProp = z.union([
  z.strictObject({ type: z.literal('edit_smartprop'), objectId: guid, length: z.number().positive() }),
  z.strictObject({ type: z.literal('edit_smartprop'), objectId: guid, ...endpoints }),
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
