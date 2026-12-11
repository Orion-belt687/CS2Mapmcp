import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createBox } from '../src/mcp-server/extended-points.js';
import { loadConfig, workspace } from '../src/mcp-server/config.js';
import { planEdit, applyEdit } from '../src/mcp-server/connection-edits.js';
import { hashFile } from '../src/mcp-server/patches.js';

const config = await loadConfig();
const ids = { projectId: 'mcp_lab', mapId: 'p7b_light_hall' };
const source = path.join(config.projects.find(p => p.projectId === ids.projectId)!.rootPath,
  'maps/mcp_created/p7b_light_hall/p7b_light_hall.vmap');
const snapshotId = await hashFile(source);
const operation = { type: 'create_entity', className: 'func_button', coordinateSpace: 'local',
  origin: [0, 0, 256], size: [32, 16, 32], material: 'materials/tools/toolsinvisible.vmat' };
assert.equal(createBox.safeParse(operation).success, true);
assert.equal(createBox.safeParse({ ...operation, material: 'materials/arbitrary.vmat' }).success, false);
const plan = await planEdit(config, { ...ids, snapshotId, operation: createBox.parse(operation) });
const result = await applyEdit(config, { ...ids, planId: plan.planId });
const diff = await readFile(path.join(workspace, '.local/p2/edits', plan.planId, 'semantic-diff.json'), 'utf8');
assert.match(diff, /materials\/tools\/toolsinvisible\.vmat/);
assert.equal(await hashFile(source), snapshotId);
console.log('button material candidate passed');
