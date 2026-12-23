import { z } from 'zod';
import type { Config } from './config.js';
import type { MapPreset } from './map-preset-schemas.js';
import { batchOperation } from './batch-edits.js';
import { discoveredHash, environmentResourceHash } from './model-assets.js';
import { runProcess } from './adapter.js';
import { guid, snapshot } from './schemas.js';
import { presetScriptPaths } from './map-presets.js';

export const starterResult = z.object({ candidateSnapshotId: snapshot, removedTemplateChildren: z.int().nonnegative(),
  aliases: z.record(z.string(), guid), entities: z.int().nonnegative(), scope: z.literal('new_map_root_export'), sourceUnchanged: z.literal(true) });
export async function createStarter(config: Config, projectId: string, preset: Pick<MapPreset, 'starter'>, mapId: string,
  planId: string, source: string, directory: string, snapshotId: string, script: boolean, fog?: 'off' | 'light') {
  const starter = preset.starter!;
  const [width, depth, height] = starter.size, thickness = 32;
  const steps: object[] = [];
  const box = (alias: string, origin: number[], size: number[], material: string) => steps.push({ alias,
    operation: { type: 'create_world_box', coordinateSpace: 'local', origin, size, material } });
  box('floor', [0, 0, -16], [width, depth, thickness], starter.groundMaterial);
  for (const [alias, origin, size] of [
    ['east', [(width + thickness) / 2, 0, height / 2], [thickness, depth + 2 * thickness, height]],
    ['west', [-(width + thickness) / 2, 0, height / 2], [thickness, depth + 2 * thickness, height]],
    ['north', [0, (depth + thickness) / 2, height / 2], [width, thickness, height]],
    ['south', [0, -(depth + thickness) / 2, height / 2], [width, thickness, height]],
    ['roof', [0, 0, height + thickness / 2], [width + 2 * thickness, depth + 2 * thickness, thickness]],
  ] as [string, number[], number[]][]) box(alias, origin, size, starter.boundaryMaterial);
  box('reference_64', [-128, 128, 32], [64, 64, 64], starter.groundMaterial);
  box('reference_128', [128, 128, 64], [64, 64, 128], starter.groundMaterial);
  const entity = (alias: string, className: string, settings: object, extra = {}) => steps.push({ alias,
    operation: { type: 'create_entity', className, coordinateSpace: 'local', origin: [0, 0, 64], settings, ...extra } });
  entity('sky', 'env_sky', { skyname: starter.skyMaterial, brightnessscale: 1 }, { targetName: 'preset_sky' });
  entity('sun', 'light_environment', { skytexture: 'preset_sky', color: [248, 249, 232], brightness: 2.25,
    directlight: 1, skycolor: [138, 200, 255], skyintensity: .875 }, { angles: [60, 135, 0] });
  entity('fog', 'env_gradient_fog', { fogstart: 600, fogend: 4000, fogmaxopacity: .12, fogstrength: 1,
    fogcolor: [180, 200, 220], heightfog: false, farz: -1, StartDisabled: (fog ?? starter.fog) === 'off' }, { targetName: 'preset_fog' });
  entity('exposure', 'post_processing_volume', { master: true, enableexposure: true, minexposure: 1, maxexposure: 1 },
    { origin: [0, 0, height / 2], size: [width, depth, height] });
  entity('probe', 'env_combined_light_probe_volume', { box_mins: [-width / 2, -depth / 2, -height / 2 + 16],
    box_maxs: [width / 2, depth / 2, height / 2 - 16], voxel_size: 108, indoor_outdoor_level: 1 }, { origin: [0, 0, height / 2] });
  for (const [alias, className, x, yaw] of [['ct', 'info_player_counterterrorist', -128, 90], ['t', 'info_player_terrorist', 128, 90]] as const)
    steps.push({ alias, operation: { type: 'create_entity', className, coordinateSpace: 'local', origin: [x, -depth / 4, 8], angles: [0, yaw, 0] } });
  steps.push({ alias: 'player_start', operation: { type: 'create_entity', className: 'info_player_start',
    coordinateSpace: 'local', origin: [0, -depth / 4, 8], angles: [0, 90, 0] } });
  if (script) steps.push({ alias: 'script', operation: { type: 'create_point_entity', className: 'point_script',
    coordinateSpace: 'local', origin: [0, 0, 96], targetName: 'preset_script' } });
  const operation = batchOperation.parse({ type: 'compose', steps });
  const materials = [...new Set([starter.groundMaterial, starter.boundaryMaterial])];
  const resources = Object.fromEntries(await Promise.all(materials.map(async name => [name, await discoveredHash(config, projectId, name)])));
  resources[starter.skyMaterial] = await environmentResourceHash(config, projectId, starter.skyMaterial);
  const created = starterResult.parse(await runProcess(['starter-create', '--map', source, '--directory', directory, '--query', '-'],
    120000, undefined, JSON.stringify({ planId, snapshotId, operation, materialHashes: resources,
      ...(script ? { scriptAsset: presetScriptPaths(mapId).asset } : {}) })));
  return { ...created, resources, parameters: { kind: starter.kind, size: starter.size, fog: fog ?? starter.fog,
    skyMaterial: starter.skyMaterial, boundaryMaterial: starter.boundaryMaterial, groundMaterial: starter.groundMaterial, script } };
}
