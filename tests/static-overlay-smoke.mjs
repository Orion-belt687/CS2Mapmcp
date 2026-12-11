import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Use a copy of an existing editable VMAP. The output directory can be passed to compile-valve-staged.
const [source, vpk] = process.argv.slice(2);
assert.ok(source && vpk, 'node tests/static-overlay-smoke.mjs <source.vmap> <pak01_dir.vpk>');
const root = await mkdtemp(path.join(tmpdir(), 'cs2-overlay-smoke-'));
const staged = path.join(root, 'input/maps/overlay_smoke.vmap');
await mkdir(path.dirname(staged), { recursive: true });
await copyFile(source, path.join(root, 'base.vmap'), constants.COPYFILE_EXCL);
const config = path.join(root, 'projects.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{
  projectId: 'smoke', rootPath: root, assetSources: [{ kind: 'vpk', directory: path.resolve(vpk) }],
  maps: [{ mapId: 'base', path: 'base.vmap' }, { mapId: 'result', path: 'input/maps/overlay_smoke.vmap' }],
}] }));
const client = new Client({ name: 'overlay-smoke', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath,
  args: [path.resolve('.local/dist/src/mcp-server/server.js')], env: { ...process.env, CS2_MCP_CONFIG: config } }));
async function call(name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, JSON.stringify(result.content));
  return result.structuredContent;
}
try {
  const base = { projectId: 'smoke', mapId: 'base' };
  const { variants } = await call('map_edit_catalog', { operationType: 'place_static_overlay' });
  assert.ok(variants.some(v => v.at === 'operation.steps[].operation'));
  const { snapshotId } = await call('map_summary', base);
  const plaster = 'materials/de_dust/hr_dust/hr_dust_plaster_01.vmat';
  const graffiti = 'materials/de_train/hr_train_s2/decals/train_graffiti_dogs_02a.vmat';
  const wall = { type: 'create_world_box', coordinateSpace: 'local', origin: [1100, 0, 72],
    size: [192, 16, 144], material: plaster };
  // The south face of this wall is at y=-8; its outward normal is local +Z after rotation.
  const sign = { type: 'place_static_overlay', coordinateSpace: 'local', origin: [1100, -8, 72],
    angles: [0, 0, 90], width: 96, height: 64, projectionFar: 8, material: graffiti };
  const plan = await call('map_plan_edit', { ...base, snapshotId, selectedMaterials: [plaster],
    operation: { type: 'compose', steps: [{ alias: 'wall', operation: wall }, { alias: 'sign', operation: sign }] } });
  const candidate = await call('map_apply_edit', { ...base, planId: plan.planId });
  await copyFile(candidate.candidatePath, staged, constants.COPYFILE_EXCL);
  const result = { projectId: 'smoke', mapId: 'result' };
  const { objects } = await call('map_geometry_catalog', { ...result, spatial: { kind: 'overlay',
    near: { center: sign.origin, radius: sign.projectionFar } } });
  const found = objects.find(o => o.objectId === plan.aliases.sign);
  assert.ok(found);
  assert.equal(found.asset, graffiti);
  assert.deepEqual(found.bounds.min, [1052, -12, 40]);
  assert.deepEqual(found.bounds.max, [1148, -12, 104]);
  const mesh = await call('map_inspect_mesh', { ...result, snapshotId: candidate.candidateSnapshotId,
    meshId: plan.aliases.wall });
  assert.ok(mesh.faces.every(f => f.material === plaster));
  assert.equal((await call('map_summary', base)).snapshotId, snapshotId);
  console.log(JSON.stringify({ staged, snapshotId: candidate.candidateSnapshotId, overlay: found.objectId, graffiti }));
} finally {
  await client.close();
}
