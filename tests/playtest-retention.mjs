import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';

const [dist, source, firstPackage, secondPackage] = process.argv.slice(2);
const moduleAt = name => import(pathToFileURL(path.resolve(dist, 'src/mcp-server', name)).href);
const { workspace, loadConfig } = await moduleAt('config.js');
const { buildDir } = await moduleAt('build-storage.js');
const { startBuild, statusBuild } = await moduleAt('build-tools.js');
const { previewDeploy, changeDeploy } = await moduleAt('deployment.js');
const root = await fs.mkdtemp(path.join(workspace, '.local/playtest-retention-'));
const projectId = path.basename(root).toLowerCase(), mapId = 'mcp_sunny_depot';
const mapSource = 'maps/mcp_sunny_depot.vmap', mapArtifact = 'maps/mcp_sunny_depot.vpk';
const game = path.join(root, 'game'), target = path.join(game, mapArtifact);
await fs.mkdir(path.join(root, 'maps'), { recursive: true });
await fs.mkdir(path.dirname(target), { recursive: true });
await fs.copyFile(source, path.join(root, mapSource));
await fs.writeFile(path.join(root, 'fixture-compiler.mjs'), `
  import fs from 'node:fs';
  import path from 'node:path';
  const input = fs.readFileSync('input.bin');
  if (!fs.statSync(${JSON.stringify(mapSource)}).size) process.exit(1);
  fs.mkdirSync(path.dirname(process.argv[2]), { recursive: true });
  fs.writeFileSync(process.argv[2], input);
  if (!input.length) process.exit(1);
`);
process.env.CS2_MCP_CONFIG = path.join(root, 'config.json');
await fs.writeFile(process.env.CS2_MCP_CONFIG, JSON.stringify({ configVersion: 1, projects: [{
  projectId, rootPath: root, maps: [{ mapId, path: mapSource }],
  deploymentTargets: [{ mapId, gameAddonRoot: game, mapTaskId: 'map' }],
  buildTasks: [{ taskId: 'map', kind: 'valve_map', mapId, executable: 'node', enabled: true,
    inputs: ['fixture-compiler.mjs', mapSource, 'input.bin'], artifacts: [mapArtifact],
    outputDirectory: 'out', args: ['fixture-compiler.mjs', '{output}/' + mapArtifact] }],
}] }));
const config = await loadConfig();

async function build(input, expected = 'succeeded') {
  const bytes = input ? await fs.readFile(input) : Buffer.alloc(0);
  await fs.writeFile(path.join(root, 'input.bin'), bytes);
  const { buildId } = await startBuild(config, { projectId, taskId: 'map' });
  for (let attempt = 0; attempt < 150; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    if (await fs.stat(path.join(buildDir(buildId), 'worker.lock')).catch(() => null)) continue;
    const result = await statusBuild(config, { projectId, buildId });
    if (['queued', 'running'].includes(result.state)) continue;
    assert.equal(result.state, expected, JSON.stringify(result));
    return buildId;
  }
  throw new Error('构建超时');
}

const preview = mapBuildId => previewDeploy(config, { projectId, mapId, mapBuildId });
const change = (mode, deploymentId) => changeDeploy(config, mode, { deploymentId });
const staged = buildId => path.join(buildDir(buildId), 'work/out', mapArtifact);
const backup = deploymentId => path.join(workspace, '.local/p8/deployments', deploymentId, 'before-0.bin');
const absent = file => assert.rejects(fs.stat(file), { code: 'ENOENT' });

const initial = await fs.readFile(secondPackage);
await fs.writeFile(target, initial);
const a = await build(firstPackage);
const old = await preview(a);
const failed = await build(null, 'failed');
await absent(staged(failed));
assert.deepEqual(await fs.readFile(staged(a)), await fs.readFile(firstPackage));
assert.deepEqual(await fs.readFile(target), initial);
const b = await build(firstPackage);
await absent(staged(a));
assert.equal((await statusBuild(config, { projectId, buildId: a })).playtestPackage, 'retired');
await assert.rejects(change('apply', old.deploymentId), { code: 'PLAYTEST_BUILD_RETIRED' });
const before = await preview(b);
assert.equal((await change('apply', before.deploymentId)).readyToLoad, true);
await absent(staged(b));
assert.deepEqual(await fs.readFile(backup(before.deploymentId)), initial);

const c = await build(secondPackage);
const current = await preview(c);
assert.equal((await change('apply', current.deploymentId)).readyToLoad, true);
await absent(backup(before.deploymentId));
assert.deepEqual(await fs.readFile(target), initial);
assert.equal((await change('restore', current.deploymentId)).state, 'restored');
assert.deepEqual(await fs.readFile(target), await fs.readFile(firstPackage));
await absent(backup(current.deploymentId));
await assert.rejects(change('restore', before.deploymentId), { code: 'PLAYTEST_ROLLBACK_EXPIRED' });

const interruptedBuild = await build(secondPackage);
const interrupted = await preview(interruptedBuild);
const rename = fs.rename;
async function withTargetError(code, work, onAttempt = () => {}) {
  const hook = mock.method(fs, 'rename', async (from, to) => {
    if (path.normalize(to) === path.normalize(target)) {
      onAttempt();
      throw Object.assign(new Error('simulated target write error'), { code });
    }
    return rename(from, to);
  });
  try { await work(); }
  finally { hook.mock.restore(); }
}

await withTargetError('EPERM', async () => {
  const incomplete = await change('apply', interrupted.deploymentId);
  assert.equal(incomplete.state, 'applying');
  assert.match(incomplete.errors.join(' '), /EPERM.*检查目录写入权限/);
  assert.deepEqual(await fs.readFile(target), await fs.readFile(firstPackage));
});
const newer = await build(firstPackage);
assert.equal((await fs.stat(staged(interruptedBuild))).isFile(), true);
assert.equal((await change('apply', interrupted.deploymentId)).readyToLoad, true);
await absent(staged(interruptedBuild));
assert.equal((await fs.stat(staged(newer))).isFile(), true);
assert.deepEqual(await fs.readFile(target), initial);

await withTargetError('EBUSY', async () => {
  const incomplete = await change('restore', interrupted.deploymentId);
  assert.equal(incomplete.state, 'restoring');
  assert.match(incomplete.errors.join(' '), /EBUSY.*目标文件正被占用/);
  assert.deepEqual(await fs.readFile(target), initial);
});
if (process.platform === 'win32') {
  let editorStarted = false;
  const spawn = mock.method(childProcess, 'spawn', (_command, args) => {
    assert.equal(args.at(-1), 'check-editor-closed');
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true,
    });
    queueMicrotask(() => {
      child.stdout.end(JSON.stringify(editorStarted
        ? { status: 'error', code: 'EDITOR_RUNNING', message: '模拟检查后启动 Hammer' }
        : { editorClosed: true }));
      child.stderr.end();
      child.emit('close', editorStarted ? 1 : 0);
    });
    return child;
  });
  syncBuiltinESMExports();
  try {
    await withTargetError('EPERM', async () => {
      const incomplete = await change('restore', interrupted.deploymentId);
      assert.match(incomplete.errors.join(' '), /EPERM.*检测到 CS2\/Hammer 正在运行/);
      assert.deepEqual(await fs.readFile(target), initial);
    }, () => { editorStarted = true; });
  } finally {
    spawn.mock.restore();
    syncBuiltinESMExports();
  }
}
assert.equal((await change('restore', interrupted.deploymentId)).state, 'restored');
assert.deepEqual(await fs.readFile(target), await fs.readFile(firstPackage));
console.log('通过：旧预览过期、待安装包保留、一次回退、占用与权限提示、安装和回退失败后可按原 ID 重试。');
