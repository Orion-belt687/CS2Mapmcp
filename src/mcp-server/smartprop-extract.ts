import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { runProcess } from './adapter.js';
import { workspace, type Config } from './config.js';
import { probeAssetBytes } from './model-assets.js';
import { smartPropPath } from './model-schemas.js';
import { noLinks } from './patches.js';
import { AppError } from './schemas.js';
import { registeredSmartProp } from './smart-prop-profiles.js';

const probePath = path.join(workspace, '.local/bin/ResourceProbe/Debug/net10.0/ResourceProbe.dll');
export async function probeResource<T>(action: string, bytes: Buffer, output: z.ZodType<T>): Promise<T> {
  await noLinks(probePath);
  try {
    if (!(await stat(probePath)).isFile()) throw new AppError('RESOURCE_PROBE_UNAVAILABLE', '资源探针不是普通文件。');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new AppError('RESOURCE_PROBE_UNAVAILABLE', '请先构建 src/ResourceProbe/ResourceProbe.csproj。');
  }
  const result = output.safeParse(await runProcess([action], 30000, 4 * 1024 * 1024, bytes, probePath));
  if (!result.success) throw new AppError('RESOURCE_PROBE_FAILED', '资源探针输出不符合接口约定。');
  return result.data;
}

const track = { elementId: z.int().nullable(), elementPath: z.array(z.int()) };
const probeOutput = z.object({
  classNames: z.array(z.string()), observedClasses: z.array(z.string()),
  parameters: z.array(z.object({ id: z.int().nullable(), name: z.string().nullable(), type: z.string().nullable(),
    default: z.unknown(), min: z.unknown(), max: z.unknown() })),
  handles: z.array(z.object({ ...track, kind: z.string(), locator: z.string(), rawFields: z.record(z.string(), z.unknown()),
    outputVariables: z.record(z.string(), z.string()), rotationAxis: z.unknown(), initialValue: z.unknown(),
    axes: z.array(z.object({ field: z.string(), component: z.int().min(0).max(2), outputVariable: z.string().nullable(), default: z.unknown() })) })),
  choices: z.array(z.object({ ...track, optionCount: z.int().nonnegative() })),
  pathReference: z.string().nullable(), paths: z.array(z.object({ ...track, name: z.string().nullable() })),
  models: z.array(z.string()), features: z.object({ placeOnPath: z.boolean(), fitOnLine: z.boolean(),
    nestedSmartProp: z.boolean(), usesTrace: z.boolean() }),
});

export const extractSmartPropInput = z.strictObject({ projectId: z.string().min(1), asset: smartPropPath });
export async function extractSmartProp(config: Config, { projectId, asset }: z.infer<typeof extractSmartPropInput>) {
  const bytes = await probeAssetBytes(config, projectId, asset, 'smartprop');
  const observed = await probeResource('smartprop', bytes, probeOutput);
  const sha256 = createHash('sha256').update(bytes).digest('hex').toUpperCase();
  const profile = registeredSmartProp(asset);
  const controls = Object.fromEntries(observed.handles.flatMap(handle => handle.axes.filter(axis => axis.outputVariable).map(axis => {
    const name = Object.entries(profile?.controls ?? {}).find(([, control]) =>
      control.locator === handle.locator && control.field === axis.field && control.component === axis.component &&
      control.elementPath.join(',') === handle.elementPath.join(','))?.[0];
    return [name ?? `${handle.elementPath.join('/')}:${handle.locator}:${axis.field}:${axis.component}`, {
      elementPath: handle.elementPath, locator: handle.locator, field: axis.field, component: axis.component,
      default: typeof axis.default === 'number' ? Math.abs(axis.default) : null, min: null, max: null,
    }];
  })));
  const parameters = Object.fromEntries(observed.parameters.flatMap(({ name, ...param }) => name ? [[name, param]] : []));
  return { asset, sha256, level: null, fits: null, frame: null, classNames: observed.classNames,
    controls, parameters, variants: null, pathReference: observed.pathReference, usesTrace: observed.features.usesTrace,
    legacyLinear: null, allowAdditionalConfigurations: null, evidence: {
      ...observed, profileHashMatches: profile ? sha256 === profile.sha256 : null,
      needsReview: ['level', 'fits', 'frame', 'controls.min', 'controls.max', 'variants', 'allowAdditionalConfigurations'],
    } };
}
