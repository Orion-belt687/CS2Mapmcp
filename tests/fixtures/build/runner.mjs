// Self-authored build fixture. Never references a real CS2 installation or addon.
import { readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { spawn } from 'node:child_process';
const [mode, output] = process.argv.slice(2);
if (mode === 'fail') { console.error('Error: synthetic build failure token=TEST_BUILD_SECRET'); process.exit(7); }
if (mode === 'flood') { process.stdout.write('x'.repeat(9 * 1024 * 1024)); setInterval(() => {}, 1000); }
else if (mode === 'tree') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', windowsHide: true });
  await writeFile('descendant.pid', String(child.pid)); setInterval(() => {}, 1000);
} else {
  if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, 1200));
  const source = await readFile('src/main.ts', 'utf8');
  if (mode === 'mutate') await writeFile('src/main.ts', source + '// changed');
  if (mode !== 'missing') await writeFile(`${output}/main.js`, stripTypeScriptTypes(source));
  console.log('OK: 1 compiled, 0 failed');
}
