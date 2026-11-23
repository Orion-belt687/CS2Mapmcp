import { z } from 'zod';
import { snapshot } from './schemas.js';
import { smartPropPath } from './model-schemas.js';
import profileData from '../MapAdapter/SmartPropProfiles.json' with { type: 'json' };

const axis = z.enum(['+X', '-X', '+Y', '-Y', '+Z', '-Z']);
const control = z.strictObject({
  elementPath: z.array(z.int().nonnegative()).min(1), locator: z.string(),
  field: z.enum(['m_vDeltaMin', 'm_vDeltaMax']), component: z.int().min(0).max(2),
  default: z.number(), min: z.number().positive(), max: z.number().positive(),
}).refine(entry => entry.min <= entry.max);
const parameter = z.discriminatedUnion('type', [
  z.strictObject({ id: z.int().nonnegative(), type: z.literal('bool'), default: z.boolean() }),
  z.strictObject({ id: z.int().nonnegative(), type: z.literal('int'), default: z.int32(), min: z.int32().optional(), max: z.int32().optional() }),
  z.strictObject({ id: z.int().nonnegative(), type: z.literal('float'), default: z.number(), min: z.number().optional(), max: z.number().optional() }),
  z.strictObject({ id: z.int().nonnegative(), type: z.literal('string'), default: z.string() }),
]);
const profile = z.strictObject({
  asset: smartPropPath, sha256: snapshot,
  level: z.enum(['default_only', 'fit_verified', 'compiled', 'playtested']),
  classNames: z.array(z.string()).min(1),
  parameters: z.record(z.string(), parameter), variants: z.record(z.string(), z.strictObject({
    elementPath: z.array(z.int().nonnegative()).min(1), choice: z.int32().nonnegative(),
  })).nullable(),
  legacyLinear: z.boolean(), allowAdditionalConfigurations: z.boolean(), notes: z.string().optional(),
});
const lineProfile = profile.extend({
  fits: z.tuple([z.literal('line')]),
  frame: z.strictObject({ lengthAxis: z.literal('+Y'),
    slope: z.strictObject({ maxRisePerUnit: z.number().nonnegative(), via: z.literal('roll'), allowVertical: z.boolean().optional() }) }),
  controls: z.strictObject({ length: control.refine(entry => entry.field === 'm_vDeltaMax' && entry.component === 1) }),
});
const rectProfile = profile.extend({
  fits: z.tuple([z.literal('rect')]), legacyLinear: z.literal(false),
  frame: z.strictObject({ widthAxis: axis, heightAxis: axis, surfaceOffset: z.number().min(0).max(16),
    horizontalOnly: z.boolean(), planeRotationParameter: z.string().min(1).optional() })
    .refine(frame => frame.widthAxis[1] !== frame.heightAxis[1]),
  controls: z.strictObject({ width: control, height: control }),
});
const shapeProfile = profile.extend({
  legacyLinear: z.literal(false),
  frame: z.strictObject({}), controls: z.strictObject({}),
});
const pathProfile = shapeProfile.extend({
  fits: z.tuple([z.literal('path')]), pathReference: z.string().min(1), usesTrace: z.boolean(),
});
const pointProfile = shapeProfile.extend({ fits: z.tuple([z.literal('point')]) });
export const profileList = z.array(z.union([lineProfile, rectProfile, pathProfile, pointProfile]))
  .refine(list => new Set(list.map(p => p.asset)).size === list.length).parse(profileData);
const profiles = new Map(profileList.map(profile => [profile.asset, profile]));
export const registeredSmartProp = (asset: string) => profiles.get(asset);
export const smartPropAssets = profileList.map(({ asset, level, fits }) => ({ asset, level, fits }));
