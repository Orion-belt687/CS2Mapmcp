import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { adapterPath } from '../.local/dist/src/mcp-server/adapter.js';
import { workspace } from '../.local/dist/src/mcp-server/config.js';

const cases = [
  { args: ['summary', '--map', 'relative.vmap', '--query', '{}'], code: 'INVALID_ARGUMENT' },
  { args: ['not-a-command'], code: 'INVALID_ARGUMENT' },
  { args: ['summary', '--map', path.join(workspace, 'tests/fixtures/editable.vmap'), '--query', '{'], code: 'INVALID_ARGUMENT' },
  { args: ['inspect', '--config', path.join(workspace, '.local', `absent-${randomUUID()}.json`)], code: 'INTERNAL_ERROR' },
];
for (const { args, code } of cases) {
  const result = spawnSync('dotnet', [adapterPath, ...args], {
    cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 15000,
    env: { ...process.env, DOTNET_CLI_HOME: path.join(workspace, '.local/dotnet-home') },
  });
  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  const response = JSON.parse(result.stdout);
  assert.equal(response.status, 'error');
  assert.equal(response.code, code);
  assert.ok(response.message);
  if (code === 'INTERNAL_ERROR') {
    assert.match(result.stderr, /FileNotFoundException/);
    assert.match(result.stderr, /^\s+at /m);
  } else {
    assert.ok(result.stderr.startsWith(`[validation] ${code}:`), result.stderr);
    assert.doesNotMatch(result.stderr, /^\s+at /m);
  }
}
console.log('Adapter validation errors omit stacks; unexpected failures retain diagnostics (4 cases).');
