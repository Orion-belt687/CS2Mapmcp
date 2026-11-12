import { createHash } from 'node:crypto';
import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { API, DiagnosticCategory, type Diagnostic, type Project } from 'typescript/unstable/async';
import { createVirtualFileSystem } from 'typescript/unstable/fs';
import * as ast from 'typescript/unstable/ast';
import { project, workspace, type Config } from './config.js';
import { AppError, id, snapshot } from './schemas.js';

export const apiLookupInput = z.object({ projectId: id, query: z.string().trim().min(1).max(256),
  limit: z.number().int().min(1).max(50).default(20) }).strict();
export const scriptCheckInput = z.object({ projectId: id, scriptId: id,
  expectedBaselineId: snapshot.optional() }).strict();
const companionConfig = z.object({ compilerOptions: z.object({ strict: z.literal(true),
  target: z.literal('es2022'), checkJs: z.literal(true), noEmit: z.literal(true) }).strict() }).strict();
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const slash = (file: string) => file.replaceAll('\\', '/');
const maxFileBytes = 1024 * 1024;
const virtualRoot = slash(path.join(workspace, '.local/p3/virtual'));
const configFile = `${virtualRoot}/tsconfig.json`;
const declarationFile = `${virtualRoot}/point_script.d.ts`;
const scriptFile = `${virtualRoot}/input.js`;
const compilerPackage = fileURLToPath(import.meta.resolve('typescript/package.json'));
const nativePackage = fileURLToPath(import.meta.resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`));
const libraryRoot = slash(path.join(path.dirname(nativePackage), 'lib'));
const limitations = ['只检查单个 .js 文件及本机声明；不加载项目其他文件，不自动引入 Node.js 或 DOM 类型。',
  '静态检查不执行脚本，不验证实体挂载、资源编译、游戏加载或运行行为；any 和 TypeScript 抑制指令仍可能绕过类型检查。'];

async function readBounded(file: string) {
  const handle = await open(file, 'r');
  try {
    if (!(await handle.stat()).isFile()) throw new AppError('PATH_NOT_ALLOWED', '必须为普通文件。');
    const bytes = Buffer.alloc(maxFileBytes + 1);
    let length = 0;
    while (length < bytes.length) {
      const result = await handle.read(bytes, length, bytes.length - length, null);
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    if (length > maxFileBytes) throw new AppError('SCRIPT_SIZE_LIMIT', '单文件超过 1 MiB 限制。');
    return bytes.subarray(0, length);
  } finally { await handle.close(); }
}

async function confinedFile(rootPath: string, relativePath: string, extension: string) {
  if (path.isAbsolute(relativePath) || relativePath.includes(':'))
    throw new AppError('PATH_NOT_ALLOWED', '配置中的脚本文件必须使用项目内相对路径。');
  const root = await realpath(rootPath);
  const file = await realpath(path.resolve(root, relativePath));
  const relative = path.relative(root, file);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !file.toLowerCase().endsWith(extension))
    throw new AppError('PATH_NOT_ALLOWED', '文件越过配置根目录或扩展名不受支持。');
  return file;
}

export async function baseline(config: Config, projectId: string) {
  const p = project(config, projectId);
  if (!p.scripts) throw new AppError('SCRIPTS_NOT_CONFIGURED', '项目未配置 scripts。');
  try {
    const declarationPath = await confinedFile(p.scripts.apiDirectory, 'point_script.d.ts', '.d.ts');
    const tsconfigPath = await confinedFile(p.scripts.apiDirectory, 'tsconfig.json', '.json');
    const [declarationBytes, tsconfigBytes, compilerBytes] = await Promise.all([
      readBounded(declarationPath), readBounded(tsconfigPath), readBounded(compilerPackage)]);
    const parsed = companionConfig.safeParse(JSON.parse(tsconfigBytes.toString('utf8').replace(/^\uFEFF/, '')));
    if (!parsed.success) throw new AppError('API_CONFIG_UNSUPPORTED', '本机 tsconfig 与已验证配置不同；需核对后扩展支持。');
    const declarationSha256 = hash(declarationBytes), tsconfigSha256 = hash(tsconfigBytes);
    return { p, declarationBytes, tsconfigBytes, text: declarationBytes.toString('utf8'), options: parsed.data.compilerOptions,
      metadata: { baselineId: hash(`${declarationSha256}:${tsconfigSha256}`), capturedAt: new Date().toISOString(),
        declarationPath, declarationSha256, tsconfigPath, tsconfigSha256,
        compilerVersion: (JSON.parse(compilerBytes.toString('utf8')) as { version: string }).version } };
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('API_BASELINE_READ_FAILED', '无法读取本机声明或配套 JSON 配置。');
  }
}
type Baseline = Awaited<ReturnType<typeof baseline>>;

// Unknown imports and references must never fall back to the physical filesystem.
async function withCompiler<T>(base: Baseline, script: string | undefined, action: (p: Project) => Promise<T>): Promise<T> {
  const files: Record<string, string> = {
    [declarationFile]: base.text,
    [configFile]: JSON.stringify({ compilerOptions: { ...base.options, allowJs: true,
      types: [], lib: ['es2022'], module: 'es2022', moduleResolution: 'bundler', noResolve: true,
      skipLibCheck: false }, files: script === undefined ? ['point_script.d.ts'] : ['point_script.d.ts', 'input.js'] })
  };
  if (script !== undefined) files[scriptFile] = script;
  const vfs = createVirtualFileSystem(files);
  const isLibrary = (file: string) => slash(path.dirname(file)).toLowerCase() === libraryRoot.toLowerCase()
    && /^lib\.[a-z0-9.]+\.d\.ts$/i.test(path.basename(file));
  const api = new API({ cwd: virtualRoot, fs: {
    readFile: file => isLibrary(file) ? undefined : files[slash(file)] ?? null,
    fileExists: file => isLibrary(file) ? undefined : Object.hasOwn(files, slash(file)),
    directoryExists: dir => slash(dir).toLowerCase() === libraryRoot.toLowerCase() ? true : vfs.directoryExists!(slash(dir)) ?? false,
    getAccessibleEntries: dir => vfs.getAccessibleEntries!(slash(dir)) ?? { files: [], directories: [] },
    realpath: file => file
  } });
  let timer: NodeJS.Timeout | undefined;
  try {
    const work = async () => {
      const current = await api.updateSnapshot({ openProjects: [configFile] });
      const p = current.getProject(configFile);
      if (!p) throw new AppError('SCRIPT_COMPILER_FAILED', '编译器未建立检查项目。');
      return action(p);
    };
    return await Promise.race([work(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AppError('SCRIPT_CHECK_TIMEOUT', '脚本检查超过 15 秒。')), 15000);
    })]);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('SCRIPT_COMPILER_FAILED', `TypeScript 检查失败：${e instanceof Error ? e.message : String(e)}`);
  } finally { clearTimeout(timer); await api.close(); }
}

async function diagnostics(p: Project) {
  return [...await p.program.getConfigFileParsingDiagnostics(), ...await p.program.getProgramDiagnostics(),
    ...await p.program.getGlobalDiagnostics(), ...await p.program.getSyntacticDiagnostics(),
    ...await p.program.getSemanticDiagnostics()];
}

export async function lookupApi(config: Config, input: z.infer<typeof apiLookupInput>) {
  const base = await baseline(config, input.projectId);
  return withCompiler(base, undefined, async p => {
    const errors = await diagnostics(p);
    if (errors.some(d => d.category === DiagnosticCategory.Error))
      throw new AppError('API_BASELINE_INVALID', `本机声明检查失败：${errors[0]?.text}`);
    const source = await p.program.getSourceFile(declarationFile);
    if (!source) throw new AppError('API_BASELINE_INVALID', '编译器未读取声明。');
    const entries: { symbol: string; aliases: string[]; signature: string; signatureTruncated: boolean;
      documentation: string; line: number; column: number; sourcePath: string }[] = [];
    const aliases = new Map<string, string[]>();
    function add(node: ast.Node, symbol: string, signature = node.getText(source)) {
      const position = source!.getLineAndCharacterOfPosition(node.getStart(source));
      entries.push({ symbol, aliases: [], signature: signature.slice(0, 4096), signatureTruncated: signature.length > 4096,
        documentation: (node.jsDoc?.map(d => d.getText(source)).join('\n') ?? '').slice(0, 4096),
        line: position.line + 1, column: position.character + 1, sourcePath: base.metadata.declarationPath });
    }
    function visit(node: ast.Node): void {
      if (ast.isInterfaceDeclaration(node) || ast.isClassDeclaration(node) || ast.isEnumDeclaration(node)) {
        const name = node.name?.getText(source);
        if (!name) return;
        add(node, name, node.getText(source).split('{')[0]!.trim());
        for (const member of node.members) {
          const memberName = (member as ast.Node & { name?: ast.Node }).name;
          if (memberName) add(member, `${name}.${memberName.getText(source)}`);
        }
        return;
      }
      if (ast.isVariableDeclaration(node)) {
        const name = node.name.getText(source);
        add(node, name);
        if (node.type && ast.isTypeReferenceNode(node.type)) {
          const type = node.type.typeName.getText(source);
          aliases.set(type, [...aliases.get(type) ?? [], name]);
        }
        return;
      }
      if (ast.isTypeAliasDeclaration(node) || ast.isFunctionDeclaration(node)) {
        if (node.name) add(node, node.name.getText(source));
        return;
      }
      node.forEachChild(visit);
    }
    visit(source);
    for (const entry of entries) {
      const dot = entry.symbol.indexOf('.');
      if (dot > 0) entry.aliases = (aliases.get(entry.symbol.slice(0, dot)) ?? []).map(a => a + entry.symbol.slice(dot));
    }
    const query = input.query.toLowerCase();
    const exact = entries.filter(e => [e.symbol, ...e.aliases].some(s => s.toLowerCase() === query));
    const matches = exact.length ? exact : entries.filter(e => [e.symbol, ...e.aliases].some(s => s.toLowerCase().includes(query)));
    return { status: 'ok', projectId: input.projectId, baseline: base.metadata, query: input.query,
      total: matches.length, truncated: matches.length > input.limit, entries: matches.slice(0, input.limit),
      limitations: ['查询声明中直接定义的成员；不展开继承成员。', ...limitations] };
  });
}

export async function checkScript(config: Config, input: z.infer<typeof scriptCheckInput>) {
  const base = await baseline(config, input.projectId);
  if (input.expectedBaselineId && input.expectedBaselineId !== base.metadata.baselineId)
    throw new AppError('API_BASELINE_CHANGED', '本机 API 基线已变化，请重新查询。');
  const configured = base.p.scripts!.files.find(s => s.scriptId === input.scriptId);
  if (!configured) throw new AppError('SCRIPT_NOT_FOUND', '脚本 ID 未配置。');
  let sourcePath: string, bytes: Buffer;
  try {
    sourcePath = await confinedFile(base.p.rootPath, configured.path, '.js');
    bytes = await readBounded(sourcePath);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('SCRIPT_READ_FAILED', '配置的脚本无法读取。');
  }
  const text = bytes.toString('utf8');
  return withCompiler(base, text, async p => {
    const all = await diagnostics(p);
    const mapped = all.slice(0, 100).map(d => {
      const file = d.fileName && slash(d.fileName);
      const content = file === scriptFile ? text : file === declarationFile ? base.text : undefined;
      const before = content?.slice(0, Math.max(0, d.pos));
      const message = (d: Diagnostic): string => [d.text, ...d.messageChain?.map(message) ?? []].join('\n');
      return { code: `TS${d.code}`, category: DiagnosticCategory[d.category].toLowerCase(),
        message: message(d).slice(0, 4096),
        file: file === scriptFile ? sourcePath : file === declarationFile ? base.metadata.declarationPath : file ?? null,
        line: before === undefined ? null : before.split('\n').length,
        column: before === undefined ? null : before.length - before.lastIndexOf('\n') };
    });
    return { status: all.some(d => d.category === DiagnosticCategory.Error) ? 'failed' : 'passed',
      projectId: input.projectId, scriptId: input.scriptId, sourcePath, scriptSnapshotId: hash(bytes),
      baseline: base.metadata, diagnostics: mapped, totalDiagnostics: all.length, truncated: all.length > mapped.length,
      effectiveOptions: { ...base.options, types: [], lib: ['es2022'], noResolve: true }, limitations };
  });
}
