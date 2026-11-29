// Opt-in fixed-task adapter: compile a uniquely named SDK content copy, never an existing addon.
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { lstat, realpath, mkdir, readdir, readFile, writeFile, rm, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
if (process.argv.includes('--version')) { console.log('cs2-mcp-valve-staging/1'); process.exit(0); }
const args = process.argv.slice(2), value = name => args[args.indexOf(name) + 1];
for (const flag of ['--game-root', '--source', '--entry', '--output']) if (args.indexOf(flag) < 0) throw new Error(`Missing ${flag}`);
if (!args.includes('--allow-sdk-stage')) throw new Error('SDK staging must be explicitly enabled in a reviewed fixed task.');
const game = path.resolve(value('--game-root')), source = path.resolve(value('--source')), output = path.resolve(value('--output'));
const entryArg = value('--entry');
const entry = (path.isAbsolute(entryArg) ? path.relative(source, entryArg) : entryArg).replaceAll('\\', '/');
if (path.isAbsolute(entry) || entry.split('/').includes('..') || !/\.(js|vjs|vpulse|vmat|vmap|vsndevts|wav)$/i.test(entry)) throw new Error('Invalid fixed entry');
const under = (root, file) => { const r = path.relative(root, file); return r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r); };
const scriptSource = args.includes('--script-source') ? path.resolve(source, value('--script-source')) : null;
const scriptEntry = args.includes('--script-entry') ? value('--script-entry') : null;
if (Boolean(scriptSource) !== Boolean(scriptEntry) || scriptSource && (!under(source, scriptSource) || !/^maps\/scripts\/[a-z0-9_]+\.js$/.test(scriptEntry)))
  throw new Error('Invalid preset script mapping');
async function noLinks(file) {
  for (let current = path.resolve(file);;) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('SDK staging rejects links'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const parent = path.dirname(current); if (current === parent) break; current = parent;
  }
}
const addonRoot = path.resolve(game, '../content/csgo_addons'); await noLinks(addonRoot); await noLinks(source); await noLinks(output);
const canonical = await realpath(addonRoot), token = randomUUID(), stage = path.join(canonical, `mcp_build_${token.replaceAll('-', '')}`);
if (!under(canonical, stage)) throw new Error('SDK stage escaped addon root');
await mkdir(stage); const owner = '.mcp-stage-owner.json'; await writeFile(path.join(stage, owner), JSON.stringify({ token }));
const hash = b => createHash('sha256').update(b).digest('hex');
const files = new Map([[owner, hash(await readFile(path.join(stage, owner)))]]); let bytes = 0, count = 0;
async function copy(from, relative = '') {
  await noLinks(from);
  const stat = await lstat(from);
  if (stat.isDirectory()) {
    if (relative) await mkdir(path.join(stage, relative));
    for (const name of await readdir(from)) await copy(path.join(from, name), path.join(relative, name));
  } else {
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024 || ++count > 10000) throw new Error('Staging input limit');
    const b = await readFile(from); bytes += b.length; if (bytes > 256 * 1024 * 1024) throw new Error('Staging input total limit');
    await writeFile(path.join(stage, relative), b, { flag: 'wx' }); files.set(relative, hash(b));
  }
}
let exit = 1;
try {
  await copy(source);
  if (scriptSource) {
    await noLinks(scriptSource);
    const content = await readFile(scriptSource);
    if (content.length > 256 * 1024) throw new Error('Preset script input limit');
    const destination = path.join(stage, scriptEntry);
    await noLinks(destination);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, content, { flag: 'wx' });
    files.set(path.normalize(scriptEntry), hash(content));
  }
  if (args.includes('--expected-assettypes-sha')) {
    const expected = value('--expected-assettypes-sha');
    if (!/^[a-f0-9]{64}$/i.test(expected) || hash(await readFile(path.join(game, 'bin/assettypes_common.txt'))) !== expected.toLowerCase())
      throw new Error('Reviewed SDK asset type registration changed');
    console.log(`SDK asset types SHA256 ${expected}`);
  }
  console.log(`SDK stage ${path.basename(stage)}; output remains in registered build work.`);
  const compiler = path.join(game, 'bin/win64/resourcecompiler.exe'); await noLinks(compiler);
  console.log(`ResourceCompiler SHA256 ${hash(await readFile(compiler))}`);
  console.log("SDK entry", entry, "SHA256", hash(await readFile(path.join(stage, entry))));
  exit = await new Promise((resolve, reject) => {
    const child = spawn(compiler, ['-nop4', '-f', ...(entry.endsWith('.vmap') ? ['-vpk'] : []), '-i', path.join(stage, entry), '-game', path.join(game, 'csgo'), '-outroot', output],
      { shell: false, windowsHide: true, stdio: 'inherit' });
    child.once('error', reject); child.once('close', code => resolve(code ?? 1));
  });
  if (exit === 0) {
    const generated = path.join(output, 'csgo_addons', path.basename(stage));
    await noLinks(generated);
    try {
      for (const name of await readdir(generated)) {
        const from = path.join(generated, name), to = path.join(output, name); await noLinks(from); await noLinks(to);
        try { await lstat(to); throw new Error('Normalized output already exists'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        await rename(from, to);
      }
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
} finally {
  // The only recursive removal target is this newly created, owner-checked, canonical SDK stage.
  await noLinks(stage);
  if (!under(canonical, await realpath(stage)) || JSON.parse(await readFile(path.join(stage, owner), 'utf8')).token !== token)
    throw new Error('SDK stage identity changed; retained for manual review.');
  const verified = new Set();
  async function verify(directory, relative = '') {
    for (const name of await readdir(directory)) {
      const file = path.join(directory, name), key = path.join(relative, name); await noLinks(file);
      if ((await lstat(file)).isDirectory()) await verify(file, key);
      else {
        if (!files.has(key) || hash(await readFile(file)) !== files.get(key)) throw new Error(`SDK stage changed; retained: ${stage}`);
        verified.add(key);
      }
    }
  }
  await verify(stage);
  if (verified.size !== files.size) throw new Error(`SDK stage files missing; retained: ${stage}`);
  await rm(stage, { recursive: true });
}
process.exitCode = exit;
