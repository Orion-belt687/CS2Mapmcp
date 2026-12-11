import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { query } from '../../../.local/dist/src/mcp-server/adapter.js';

const a1ReportPath = process.argv[2];
assert.ok(a1ReportPath, '请传入 A1 生成目录中的 report.json');
const a1 = JSON.parse(await readFile(a1ReportPath, 'utf8'));
const a0 = JSON.parse(await readFile(path.resolve(path.dirname(a1.source), '../../..', 'manifest.json'), 'utf8'));
const directory = await mkdtemp(path.resolve('.local/p9/garage-a2-'));
const source = path.join(directory, 'baseline.vmap');
const config = path.join(directory, 'projects.json');
await copyFile(a1.map, source, constants.COPYFILE_EXCL);
const snapshotOf = async file => (await query('summary', file, {}, z.any())).snapshotId;
assert.equal(await snapshotOf(source), a1.snapshotId);
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [{ projectId: 'p9_a2', rootPath: directory,
  maps: [{ mapId: 'garage', path: 'baseline.vmap' }] }] }), { flag: 'wx' });

const client = new Client({ name: 'p9-a2-garage', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('.local/dist/src/mcp-server/server.js')],
  env: { ...process.env, CS2_MCP_CONFIG: config }, stderr: 'pipe' }));
async function call(name, args, expectedError) {
  const result = await client.callTool({ name, arguments: { projectId: 'p9_a2', mapId: 'garage', ...args } });
  if (expectedError) {
    assert.equal(result.isError, true, JSON.stringify(result));
    if (result.structuredContent) assert.equal(result.structuredContent.code, expectedError);
    else assert.equal(expectedError, 'INVALID_ARGUMENT'); // The SDK can reject input before the handler.
  } else assert.ok(!result.isError, JSON.stringify(result.structuredContent ?? result.content));
  return result.structuredContent;
}

const stairs = { type: 'create_stairs', coordinateSpace: 'local', origin: [128, 208, 128], yaw: 0,
  stepCount: 8, treadDepth: 24, width: 96, joinSteps: false, material: 'materials/dev/dev_measuregeneric01.vmat' };
const directPlan = operation => call('map_plan_edit', { snapshotId: a1.snapshotId, operation });
const apply = planId => call('map_apply_edit', { planId });

try {
  for (const [operation, code] of [
    [{ ...stairs, riserHeight: 8, totalRise: 64 }, 'INVALID_ARGUMENT'],
    [stairs, 'INVALID_ARGUMENT'],
    [{ ...stairs, stepCount: 17, riserHeight: 8 }, 'INVALID_ARGUMENT'],
    [{ ...stairs, treadDepth: 0, riserHeight: 8 }, 'INVALID_ARGUMENT'],
    [{ ...stairs, totalRise: 0.125 }, 'INVALID_SIZE'],
    [{ ...stairs, riserHeight: 5000 }, 'INVALID_SIZE'],
    [{ ...stairs, origin: [32768, 0, 0], riserHeight: 8 }, 'INVALID_SIZE'],
    [{ ...stairs, material: 'materials/dev/missing.vmat', riserHeight: 8 }, 'MATERIAL_NOT_FOUND'],
  ]) await call('map_plan_edit', { snapshotId: a1.snapshotId, operation }, code);
  await call('map_plan_edit', { snapshotId: '0'.repeat(64), operation: { ...stairs, riserHeight: 8 } }, 'MAP_CHANGED');

  const rotated = await directPlan({ ...stairs, origin: [1024, 512, 32], yaw: 90, totalRise: 64 });
  const rotatedResult = await apply(rotated.planId);
  assert.deepEqual(rotatedResult.stairs, rotated.stairs);
  assert.deepEqual(rotated.stairs.worldBounds, { min: [976, 512, 32], max: [1072, 704, 96] });
  assert.deepEqual(rotated.stairs.landing, [1024, 704, 96]);

  const plan = await directPlan({ type: 'compose', steps: [
    { operation: { type: 'delete_objects', objectIds: [a0.stairsGroup] } },
    { alias: 'garage_stairs', operation: { ...stairs, riserHeight: 8 } },
  ] });
  const result = await apply(plan.planId);
  assert.equal((await apply(plan.planId)).candidateSnapshotId, result.candidateSnapshotId);
  const groupId = result.aliases.garage_stairs;
  const preview = result.steps[1].detail.stairs;
  const page = await query('geometry', result.candidatePath, { spatial: {}, limit: 50 }, z.any());
  assert.equal(page.snapshotId, result.candidateSnapshotId);
  assert.equal(page.nextCursor, null);
  assert.equal(page.objects.find(object => object.objectId === groupId)?.kind, 'group');
  assert.ok(page.objects.every(object => object.objectId !== a0.stairsGroup && object.parentId !== a0.stairsGroup));
  const children = page.objects.filter(object => object.parentId === groupId);
  assert.equal(children.length, stairs.stepCount);
  assert.deepEqual(children.map(object => object.objectId).sort(), preview.steps.map(step => step.meshId).sort());
  assert.deepEqual(preview.landingEdge, [[320, 160, 192], [320, 256, 192]]);
  for (const step of preview.steps) {
    const child = children.find(object => object.objectId === step.meshId);
    assert.equal(child.kind, 'mesh');
    assert.deepEqual(step.worldBounds, { min: child.bounds.min, max: child.bounds.max });
  }
  assert.equal(await snapshotOf(source), a1.snapshotId);
  const map = path.join(directory, 'mcp_garage_a2.vmap');
  await copyFile(result.candidatePath, map, constants.COPYFILE_EXCL);
  assert.equal(await snapshotOf(map), result.candidateSnapshotId);
  const report = { map, source: a1.map, sourceSnapshotId: a1.snapshotId, snapshotId: result.candidateSnapshotId,
    planId: plan.planId, candidatePath: result.candidatePath, groupId, preview, rotatedPlanId: rotated.planId,
    verification: { mcp: 'passed', hammer: 'not_run', compile: 'not_run', gameplay: 'not_run' } };
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ map, planId: plan.planId, snapshotId: report.snapshotId, groupId,
    firstTreadZ: preview.firstTreadZ, landing: preview.landing, bounds: preview.worldBounds, rotatedPlanId: rotated.planId }));
} finally {
  await client.close();
}
