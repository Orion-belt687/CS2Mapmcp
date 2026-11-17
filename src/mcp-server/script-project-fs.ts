import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createScanner, SyntaxKind } from 'typescript/unstable/ast';
import type { FileSystem } from 'typescript/unstable/fs';
import type { ScriptProjectConfig } from './script-project-schemas.js';
import { AppError } from './schemas.js';

export const slash = (p: string) => path.resolve(p).replaceAll('\\', '/');
export const key = (p: string) => process.platform === 'win32' ? slash(p).toLowerCase() : slash(p);
export const within = (root: string, file: string) => key(file) === key(root) || key(file).startsWith(key(root) + '/');
export const digest = (text: string | Buffer) => createHash('sha256').update(text).digest('hex').toUpperCase();
export type Issue = { code: string; file: string; detail: string };

// Tokenize with the installed TS scanner: no regex comment stripping or code evaluation.
export function parseJsonc(text: string, file: string): Record<string, any> {
  try {
    const scanner = createScanner(true, undefined, text);
    const tokens: { kind: SyntaxKind; text: string }[] = [];
    for (let kind = scanner.scan(); kind !== SyntaxKind.EndOfFile; kind = scanner.scan()) {
      if (scanner.isUnterminated()) throw new Error('未结束的 token');
      tokens.push({ kind, text: scanner.getTokenText() });
    }
    const clean = tokens.filter((t, i) => !(t.kind === SyntaxKind.CommaToken &&
      [SyntaxKind.CloseBraceToken, SyntaxKind.CloseBracketToken].includes(tokens[i + 1]?.kind))).map(t => t.text).join(' ');
    const value = JSON.parse(clean);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('需要对象');
    return value;
  } catch { throw new AppError('SCRIPT_CONFIG_INVALID', `JSONC 配置无效：${file}`); }
}

export class ProjectFS {
  readonly root: string;
  readonly source: string;
  readonly entry: string;
  readonly replaced: string[];
  readonly ambient: string[];
  readonly mounts: { name: string; virtual: string; physical: string }[];
  readonly captured = new Map<string, { file: string; text: string; sha256: string; bytes: number }>();
  readonly virtual = new Map<string, string>();
  readonly issues: Issue[] = [];
  failure: AppError | undefined;
  private total = 0;
  private entries = 0;
  private frozen = false;
  private absent = new Set<string>();
  private observations = new Map<string, any>();
  freeze() { this.frozen = true; this.issues.length = 0; }
  constructor(root: string, readonly config: ScriptProjectConfig, readonly libraryRoot: string) {
    this.root = slash(fs.realpathSync(root));
    this.source = this.configured(config.sourceRoot);
    this.source = slash(fs.realpathSync(this.source));
    if (!within(this.root, this.source)) throw new AppError('PATH_NOT_ALLOWED', '源码根目录越界。');
    this.entry = this.configured(config.entry);
    this.replaced = config.replacedApiDeclarations.map(f => this.configured(f));
    this.ambient = config.ambientDeclarations.map(f => this.configured(f));
    if (![this.entry, ...this.replaced, ...this.ambient].every(f => within(this.source, f)))
      throw new AppError('PATH_NOT_ALLOWED', '入口及声明必须位于源码根目录。');
    if (!/\.(ts|js)$/.test(this.entry) || this.entry.endsWith('.d.ts')) throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', '入口必须为 TS 或 JS 源码。');
    this.mounts = config.allowedPackages.map(p => ({ name: p.name, virtual: slash(path.join(this.root, 'node_modules', p.name)), physical: this.configured(p.root) }));
    for (const f of this.replaced) this.virtual.set(key(f), 'export {};\n');
  }
  configured(relative: string) {
    const file = slash(path.resolve(this.root, relative));
    if (!within(this.root, file)) throw new AppError('PATH_NOT_ALLOWED', `配置路径越界：${relative}`);
    return file;
  }
  overlay(file: string, text: string, sha256: string, bytes: number) {
    const captured = this.captured.get(key(file));
    if (!captured && !this.absent.has(key(file))) throw new AppError('INPUT_CHANGED', '候选基准尚未捕获。');
    const nextTotal = this.total - (captured?.bytes ?? 0) + bytes;
    if (bytes > 1024 * 1024 || nextTotal > 16 * 1024 * 1024) throw new AppError('SCRIPT_INPUT_LIMIT', '候选覆盖后工程输入超限。');
    this.total = nextTotal;
    this.virtual.set(key(file), text); this.captured.set(key(file), { file, text, sha256, bytes });
  }
  issue(code: string, file: string, detail: string) {
    if (!this.issues.some(i => i.code === code && i.file === file && i.detail === detail)) this.issues.push({ code, file, detail });
  }
  isLibrary(file: string) {
    return key(path.dirname(file)) === key(this.libraryRoot) && /^lib\.(?:es[0-9]+(?:\.[a-z0-9]+)*|decorators(?:\.legacy)?)\.d\.ts$/i.test(path.basename(file));
  }
  physical(file: string) {
    const mount = this.mounts.find(m => within(m.virtual, file));
    return mount ? slash(path.resolve(mount.physical, path.relative(mount.virtual, file))) : slash(file);
  }
  private allowed(file: string): boolean {
    if (this.virtual.has(key(file))) return true;
    if (this.isLibrary(file)) return true;
    if (within(this.source, file) && !path.relative(this.source, file).split(path.sep).includes('node_modules'))
      return /\.(ts|js)$/.test(file) || path.basename(file) === 'package.json';
    const mount = this.mounts.find(m => within(m.virtual, file));
    if (mount && !path.relative(mount.virtual, file).split(path.sep).includes('node_modules'))
      return /\.d\.(ts|mts|cts)$/.test(file) || path.basename(file) === 'package.json';
    return this.captured.has(key(file));
  }
  private allowedDirectory(dir: string) {
    return [...this.virtual.keys()].some(f => within(dir, f)) || within(this.source, dir) || within(dir, this.source) || this.mounts.some(m => within(m.virtual, dir) || within(dir, m.virtual)) || key(dir) === key(this.libraryRoot);
  }
  capture(file: string, root = this.root) {
    const physical = slash(file);
    const existing = this.captured.get(key(physical));
    if (existing) return existing.text;
    if (this.absent.has(key(physical))) throw Object.assign(new Error('captured absent input'), { code: 'ENOENT' });
    if (this.frozen) throw new AppError('INPUT_CHANGED', `第二份基线要求未捕获的输入，无法进行同输入比较：${physical}`);
    const real = slash(fs.realpathSync(physical));
    if (!within(root, real)) throw new AppError('PATH_NOT_ALLOWED', `真实文件路径越界：${physical}`);
    const handle = fs.openSync(real, 'r');
    try {
      const before = fs.fstatSync(handle, { bigint: true });
      if (!before.isFile()) throw new AppError('PATH_NOT_ALLOWED', '输入必须为普通文件。');
      if (before.size > 1024n * 1024n || this.total + Number(before.size) > 16 * 1024 * 1024 || this.captured.size >= 512)
        throw new AppError('SCRIPT_INPUT_LIMIT', '工程输入达到文件大小、总大小或文件数限制。');
      const bytes = Buffer.alloc(Number(before.size) + 1);
      let length = 0;
      while (length < bytes.length) { const n = fs.readSync(handle, bytes, length, bytes.length - length, null); if (!n) break; length += n; }
      const after = fs.fstatSync(handle, { bigint: true });
      if (before.size !== BigInt(length) || before.mtimeNs !== after.mtimeNs || before.size !== after.size)
        throw new AppError('INPUT_CHANGED', `读取期间文件变化：${physical}`);
      const content = bytes.subarray(0, length);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(content);
      this.total += length;
      this.captured.set(key(physical), { file: real, text, sha256: digest(content), bytes: length });
      return text;
    } finally { fs.closeSync(handle); }
  }
  optional(file: string) {
    try { return this.capture(file); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') { this.absent.add(key(file)); return undefined; } throw e; }
  }
  read(file: string): string | null | undefined {
    file = slash(file);
    if (this.virtual.has(key(file))) return this.virtual.get(key(file))!;
    if (this.isLibrary(file)) return undefined;
    if (!this.allowed(file)) return null;
    try {
      const physical = this.physical(file);
      const root = this.mounts.find(m => within(m.virtual, file))?.physical ?? (within(this.source, file) ? this.source : this.root);
      return this.capture(physical, root);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR') { this.absent.add(key(this.physical(file))); return null; }
      this.failure ??= e instanceof AppError ? e : new AppError('SCRIPT_READ_FAILED', `无法读取 ${file}`);
      return null;
    }
  }
  callbacks(): FileSystem {
    const callbacks: FileSystem = {
      readFile: f => this.read(f),
      fileExists: f => this.isLibrary(f) ? undefined : this.virtual.has(key(f)) || (this.allowed(slash(f)) && fs.existsSync(this.physical(f))),
      directoryExists: d => this.allowedDirectory(slash(d)) && (fs.existsSync(this.physical(d)) || [...this.virtual.keys()].some(f => within(d, f)) || this.mounts.some(m => within(d, m.virtual) && fs.existsSync(m.physical))),
      realpath: f => slash(f),
      getAccessibleEntries: d => {
        const empty = { files: [] as string[], directories: [] as string[] };
        if (!this.allowedDirectory(slash(d)) || key(d).includes('/node_modules')) return empty;
        try {
          const real = slash(fs.realpathSync(d));
          if (within(this.source, d) && !within(this.source, real)) throw new AppError('PATH_NOT_ALLOWED', `目录重定向越界：${d}`);
          for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
            if (++this.entries > 4096) throw new AppError('SCRIPT_INPUT_LIMIT', '配置目录枚举达到上限。');
            const file = slash(path.join(d, entry.name));
            if (entry.name === 'node_modules') continue;
            if ((entry.isDirectory() || entry.isSymbolicLink()) && this.allowedDirectory(file)) empty.directories.push(entry.name);
            else if (entry.isFile() && within(this.source, file) && /\.(ts|js)$/.test(file)) empty.files.push(entry.name);
          }
        } catch (e) { if (e instanceof AppError) this.failure ??= e; }
        return empty;
      }
    };
    // Reuse existence/enumeration observations across the two baseline checks.
    for (const name of ['fileExists', 'directoryExists', 'getAccessibleEntries'] as const) {
      const original = callbacks[name]!;
      (callbacks as any)[name] = (file: string) => {
        const cacheKey = `${name}:${key(file)}`;
        if (!this.observations.has(cacheKey)) {
          if (this.frozen) throw new AppError('INPUT_CHANGED', `第二次检查需要新的文件系统观察：${file}`);
          this.observations.set(cacheKey, original(file));
        }
        return this.observations.get(cacheKey);
      };
    }
    return callbacks;
  }
  checkFailure() { if (this.failure) throw this.failure; }
}
