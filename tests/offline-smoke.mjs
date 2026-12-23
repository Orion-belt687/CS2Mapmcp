import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workspace = fileURLToPath(new URL('../', import.meta.url));
const local = path.join(workspace, '.local');
const compiled = '.local/dist/tests/';
for (const file of [compiled + 'mcp-smoke.js', '.local/bin/MapAdapter/Debug/net10.0/MapAdapter.dll']) {
  if (!existsSync(path.join(workspace, file))) {
    console.error(`Missing ${file}. Run npm run build before npm test.`);
    process.exit(1);
  }
}

const run = await mkdtemp(path.join(local, 'offline-smoke-'));
const config = path.join(run, 'projects.json');
await writeFile(config, JSON.stringify({ configVersion: 1, projects: [
  { projectId: 'mcp_lab', rootPath: path.join(workspace, 'tests/fixtures'),
    maps: [{ mapId: 'mcp_lab', path: 'editable.vmap' }] },
] }));
// Use an absent file so discovery reports that no debug installation is configured.
const env = { ...process.env, CS2_MCP_CONFIG: config, CS2_MCP_DEBUG_CONFIG: path.join(run, 'debug.json'),
  DOTNET_CLI_HOME: path.join(local, 'dotnet-home') };
delete env.CS2_GAME_ROOT;
delete env.MG_HACHIMI_ROOT;

const tests = [
  'tests/adapter-errors-smoke.mjs',
  'tests/tool-schema-smoke.mjs',
  compiled + 'mcp-smoke.js',
  compiled + 'basic-tools-regression.js',
  compiled + 'p2-smoke.js',
  compiled + 'p2b-smoke.js',
  compiled + 'p2-text-smoke.js',
  compiled + 'candidate-workflows-smoke.js',
  compiled + 'p3-project-smoke.js',
  compiled + 'p3-api-diff-smoke.js',
  compiled + 'debug-session-smoke.js',
  compiled + 'p4-mcp-smoke.js',
  compiled + 'p4-build-smoke.js',
  compiled + 'p8-deploy-smoke.js',
  compiled + 'deploy-extra-artifacts.js',
  compiled + 'p8-playtest-log.js',
  'tests/p7c-text.mjs',
  'tests/p9-mesh-smoke.mjs',
  'tests/p9c-gate-smoke.mjs',
  'tests/map-candidate-chain-smoke.mjs',
  'tests/candidate-promotion-smoke.mjs',
  'tests/map-presets-smoke.mjs',
  'tests/addon-creation-smoke.mjs',
  'tests/map-overview-smoke.mjs',
].map(file => ({ file, command: process.execPath, args: [file] }));
const deletionProject = 'tests/delete-objects-regression.csproj';
tests.push({ file: deletionProject, command: 'dotnet',
  args: ['run', '--project', deletionProject, '-p:RestoreLockedMode=true', '-p:NuGetAudit=false'] });

let failed = 0;
for (const { file, command, args } of tests) {
  console.log(`\n[offline] ${file}`);
  const result = spawnSync(command, args, { cwd: workspace, env, stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) {
    failed++;
    console.error(`[offline] FAIL ${file}: ${result.error?.message ?? result.signal ?? result.status}`);
  }
}
console.log(`\n[offline] ${tests.length - failed}/${tests.length} passed. Fixture config: ${config}`);
process.exitCode = failed ? 1 : 0;
