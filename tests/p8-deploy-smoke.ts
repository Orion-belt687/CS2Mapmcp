import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mock } from 'node:test';
import childProcess, { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { loadConfig, workspace } from '../src/mcp-server/config.js';
import { startBuild, statusBuild } from '../src/mcp-server/build-tools.js';
import { previewDeploy, changeDeploy } from '../src/mcp-server/deployment.js';

const root = await fs.mkdtemp(path.join(workspace, '.local/p8-deploy-test-'));
const content = path.join(root, 'content'), game = path.join(root, 'game');
const projectId = path.basename(root), mapId = 'hall';
const map = 'maps/hall.vpk', script = 'maps/scripts/hall.vjs_c';
await fs.mkdir(path.join(content, 'maps/scripts'), {recursive: true});
await fs.mkdir(path.join(game, 'maps/scripts'), {recursive: true});
await fs.writeFile(path.join(content, 'copy.mjs'), `import fs from 'node:fs';
import path from 'node:path';
const [source, output] = process.argv.slice(2);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.copyFileSync(source, output);`);
function task(taskId: string, kind: string, source: string, artifact: string) {
  return { taskId, kind, mapId, executable: 'node', enabled: true, inputs: ['copy.mjs',source],
    artifacts: [artifact], outputDirectory: taskId, args: ['copy.mjs',source,'{output}/' + artifact] };
}
await fs.writeFile(path.join(content, 'maps/hall.vmap'), 'new map');
await fs.writeFile(path.join(content, 'maps/scripts/hall.js'), 'new script');
// Exercise registration casing that realpath normalizes on Windows.
const registeredGame = process.platform === 'win32' ? path.join(root, 'GAME') : game;
const target = {mapId, gameAddonRoot: registeredGame, mapTaskId:'map', scriptTaskId:'script', scriptArtifact:script};
process.env.CS2_MCP_CONFIG = path.join(root, 'config.json');
await fs.writeFile(process.env.CS2_MCP_CONFIG, JSON.stringify({configVersion:1, projects:[{projectId, rootPath:content,
  maps:[{mapId,path:'maps/hall.vmap'}], deploymentTargets:[target], buildTasks:[
    task('map','valve_map','maps/hall.vmap',map), task('script','valve_resource','maps/scripts/hall.js',script)]}]}));
const config = await loadConfig();
async function build(taskId: string) {
  const {buildId} = await startBuild(config, {projectId,taskId});
  for (let n = 0; n < 200; n++) {
    const r = await statusBuild(config,{projectId,buildId});
    if (r.state === 'succeeded') return buildId;
    assert.ok(['queued','running'].includes(r.state), JSON.stringify(r));
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error('构建超时');
}
const input = { projectId,mapId,mapBuildId:await build('map'),scriptBuildId:await build('script') };
const vpk = path.join(game,map), js = path.join(game,script);
await fs.writeFile(vpk,'old map');
await assert.rejects(previewDeploy(config,{...input,scriptBuildId:input.mapBuildId}), /不符/);
const preview = await previewDeploy(config,input);
assert.deepEqual(preview.items.map(i=>i.action), ['replace','create']);
assert.deepEqual(preview.runtime.soundEventBanks,[]);assert.deepEqual(preview.runtime.manualSteps,[]);
assert.equal(preview.runtime.status,'not_verified');
const change = (mode:'apply'|'restore',deploymentId = preview.deploymentId) => changeDeploy(config,mode,{deploymentId});
const originalLink = fs.link;
const crashPreview = await previewDeploy(config, input);
// The script does not exist yet; canonicalize its existing parent root.
const crashTarget = path.join(await fs.realpath(game), script);
const interrupted = spawnSync(process.execPath, ['--input-type=module', '-e', `
  import fs from 'node:fs/promises';
  import { loadConfig } from ${JSON.stringify(new URL('../src/mcp-server/config.js', import.meta.url).href)};
  import { changeDeploy } from ${JSON.stringify(new URL('../src/mcp-server/deployment.js', import.meta.url).href)};
  const link = fs.link;
  fs.link = async (from, to) => {
    if (to === process.argv[2]) process.exit(73);
    return link(from, to);
  };
  await changeDeploy(await loadConfig(), 'apply', { deploymentId: process.argv[1] });
`, crashPreview.deploymentId, crashTarget], { windowsHide: true, timeout: 15000, encoding: 'utf8' });
assert.equal(interrupted.status, 73, interrupted.stderr);
assert.equal(await fs.readFile(vpk, 'utf8'), 'new map');
assert.equal((await change('restore', crashPreview.deploymentId)).state, 'restored');
assert.equal(await fs.readFile(vpk, 'utf8'), 'old map');
const inject = mock.method(fs,'link', async (from:string,to:string) => {
  if (to.endsWith(path.normalize(script))) {
    await assert.rejects(change('restore'), { code: 'DEPLOY_BUSY' });
    throw new Error('simulated second-item failure');
  }
  return originalLink(from,to);
});
try {
  const partial = await change('apply');
  assert.equal(partial.readyToLoad,false);
  assert.equal(partial.items[0].phase,'installed');
  assert.match(partial.errors.join(' '), /second-item/);
  assert.equal(partial.recovery?.arguments.deploymentId,preview.deploymentId);
  assert.equal(await fs.readFile(vpk,'utf8'),'new map');
  assert.equal((await change('restore')).state,'restored');
  assert.equal(await fs.readFile(vpk,'utf8'),'old map');
  await assert.rejects(fs.stat(js),{code:'ENOENT'});
} finally { inject.mock.restore(); }
const next = await previewDeploy(config,input);
const retry = mock.method(fs,'link', async (from:string,to:string) => {
  if (to.endsWith(path.normalize(script))) throw new Error('retry fixture');
  return originalLink(from,to);
});
try { assert.equal((await change('apply',next.deploymentId)).readyToLoad,false); }
finally { retry.mock.restore(); }
assert.equal((await change('apply',next.deploymentId)).readyToLoad,true);
assert.equal((await change('apply',next.deploymentId)).readyToLoad,true);
await fs.writeFile(js,'user edit');
const conflict = await change('restore',next.deploymentId);
assert.equal(conflict.state,'restoring');
assert.match(conflict.errors.join(' '),/保留后续修改/);
assert.equal(await fs.readFile(vpk,'utf8'),'old map');
assert.equal(await fs.readFile(js,'utf8'),'user edit');
await fs.writeFile(js,'new script');
assert.equal((await change('restore',next.deploymentId)).state,'restored');
assert.equal((await change('restore',next.deploymentId)).state,'restored');
await assert.rejects(fs.stat(js),{code:'ENOENT'});

await assert.rejects(previewDeploy(config,input), { code: 'PLAYTEST_BUILD_RETIRED' });
input.mapBuildId = await build('map');
const stale = await previewDeploy(config,input);
await fs.writeFile(js,'new script');
assert.equal((await change('apply',stale.deploymentId)).readyToLoad,false);
assert.equal(await fs.readFile(vpk,'utf8'),'old map');
assert.equal((await change('restore',stale.deploymentId)).state,'restored');
assert.equal(await fs.readFile(js,'utf8'),'new script');
const reuse = await previewDeploy(config,input);
assert.equal(reuse.items[1].action,'reuse');
if (process.platform === 'win32') {
  const guard = mock.method(childProcess, 'spawn', (_command: string, args: string[]) => {
    assert.equal(args.at(-1), 'check-editor-closed');
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true,
    });
    queueMicrotask(() => {
      child.stdout.end(JSON.stringify({ status: 'error', code: 'EDITOR_RUNNING', message: 'editor fixture' }));
      child.stderr.end();
      child.emit('close', 1);
    });
    return child;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(change('apply', reuse.deploymentId), { code: 'EDITOR_RUNNING' });
    await assert.rejects(change('restore', reuse.deploymentId), { code: 'EDITOR_RUNNING' });
    assert.equal(await fs.readFile(vpk, 'utf8'), 'old map');
    assert.equal(await fs.readFile(js, 'utf8'), 'new script');
    const manifest = JSON.parse(await fs.readFile(path.join(workspace, '.local/p8/deployments', reuse.deploymentId, 'record.json'), 'utf8'));
    assert.equal(manifest.state, 'preview');
    assert.ok(manifest.items.every((item: { phase: string }) => item.phase === 'pending'));
  } finally {
    guard.mock.restore();
    syncBuiltinESMExports();
  }
}
assert.equal((await change('apply',reuse.deploymentId)).readyToLoad,true);
assert.equal((await change('restore',reuse.deploymentId)).state,'restored');
assert.equal(await fs.readFile(js,'utf8'),'new script');
console.log(JSON.stringify({status:'passed', root, deploymentId:preview.deploymentId}));
