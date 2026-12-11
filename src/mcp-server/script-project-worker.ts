import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, DiagnosticCategory, type Diagnostic, type Project } from 'typescript/unstable/async';
import * as ast from 'typescript/unstable/ast';
import { project, type Config } from './config.js';
import { readFileSync } from 'node:fs';
import { compareStructures, diffInput } from './api-diff.js';
import { baseline } from './scripts.js';
import { AppError } from './schemas.js';
import { ProjectFS, digest, key, parseJsonc, slash, within } from './script-project-fs.js';
import { scriptProjectInput, scriptProjectOutput, type ScriptProjectOutput } from './script-project-schemas.js';
import { installCompilerProcessGuard } from './script-compiler.js';

const processGuard = installCompilerProcessGuard();

const nativePackage = fileURLToPath(import.meta.resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`));
const libRoot = path.join(path.dirname(nativePackage), 'lib');
const boolOptions = new Set(('strict noImplicitAny strictNullChecks strictFunctionTypes strictBindCallApply strictPropertyInitialization strictBuiltinIteratorReturn alwaysStrict useUnknownInCatchVariables noImplicitThis noUnusedLocals noUnusedParameters noImplicitReturns noFallthroughCasesInSwitch noUncheckedIndexedAccess noPropertyAccessFromIndexSignature exactOptionalPropertyTypes allowUnreachableCode allowUnusedLabels allowJs checkJs noResolve skipLibCheck isolatedModules noUncheckedSideEffectImports allowImportingTsExtensions verbatimModuleSyntax esModuleInterop allowSyntheticDefaultImports forceConsistentCasingInFileNames noEmit declaration declarationMap emitDeclarationOnly sourceMap inlineSourceMap inlineSources removeComments incremental composite resolveJsonModule').split(' '));
const strings = new Set('module target moduleResolution rootDir outDir outFile declarationDir sourceRoot mapRoot tsBuildInfoFile jsx moduleDetection'.split(' '));
const ignored = new Set('outDir outFile declarationDir sourceRoot mapRoot tsBuildInfoFile declaration declarationMap emitDeclarationOnly sourceMap inlineSourceMap inlineSources removeComments incremental composite jsx rootDir'.split(' '));
const strictFlags = 'strict noImplicitAny strictNullChecks strictFunctionTypes strictBindCallApply strictPropertyInitialization strictBuiltinIteratorReturn alwaysStrict useUnknownInCatchVariables noImplicitThis'.split(' ');

function rawOptions(host: ProjectFS, file: string, stack: string[] = []): Record<string, any> {
  if (stack.includes(key(file))) throw new AppError('SCRIPT_CONFIG_INVALID', `配置继承循环：${file}`);
  if (stack.length >= 8) throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', '配置继承超过 8 层。');
  const configText = host.capture(file);
  const raw = parseJsonc(configText, file);
  // parseConfigFile also needs these explicitly captured configs when they live inside sourceRoot.
  host.virtual.set(key(file), configText);
  for (const field of Object.keys(raw)) if (!['compilerOptions', 'extends', 'files', 'include', 'exclude', '$schema', 'compileOnSave'].includes(field))
    throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', `不支持的配置字段 ${field}：${file}`);
  for (const field of ['files', 'include', 'exclude']) if (raw[field] !== undefined && (!Array.isArray(raw[field]) || raw[field].some((s: unknown) => typeof s !== 'string')))
    throw new AppError('SCRIPT_CONFIG_INVALID', `${field} 必须为字符串数组：${file}`);
  let parent: Record<string, any> = {};
  for (const field of ['files', 'include', 'exclude']) for (const pattern of raw[field] ?? []) {
    if (!within(host.root, path.resolve(path.dirname(file), pattern.replaceAll('*', '_').replaceAll('?', '_'))))
      throw new AppError('PATH_NOT_ALLOWED', `${field} 模式越过项目根目录：${pattern}`);
  }
  if (raw.extends !== undefined) {
    if (typeof raw.extends !== 'string' || !raw.extends.startsWith('.') || path.isAbsolute(raw.extends))
      throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', '只支持项目内的相对配置继承。');
    let target = slash(path.resolve(path.dirname(file), raw.extends));
    if (!/\.jsonc?$/.test(target)) target += '.json';
    if (!within(host.root, target)) throw new AppError('PATH_NOT_ALLOWED', '继承配置越过项目根目录。');
    parent = rawOptions(host, target, [...stack, key(file)]);
  }
  const opts = raw.compilerOptions ?? {};
  if (!opts || Array.isArray(opts) || typeof opts !== 'object') throw new AppError('SCRIPT_CONFIG_INVALID', 'compilerOptions 必须为对象。');
  for (const [name, value] of Object.entries(opts)) {
    if (boolOptions.has(name)) { if (typeof value !== 'boolean') throw new AppError('SCRIPT_CONFIG_INVALID', `${name} 必须为布尔值。`); }
    else if (strings.has(name)) { if (typeof value !== 'string') throw new AppError('SCRIPT_CONFIG_INVALID', `${name} 必须为字符串。`); }
    else if (['types', 'typeRoots', 'lib'].includes(name)) {
      if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) throw new AppError('SCRIPT_CONFIG_INVALID', `${name} 必须为字符串数组。`);
      if (name !== 'lib' && value.length) throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', '环境类型请通过 ambientDeclarations 明确登记。');
    } else if (name === 'paths') {
      if (!value || Array.isArray(value) || typeof value !== 'object') throw new AppError('SCRIPT_CONFIG_INVALID', 'paths 必须为对象。');
      for (const [alias, targets] of Object.entries(value)) {
        if ((alias.match(/\*/g) ?? []).length > 1 || !Array.isArray(targets) || !targets.length || targets.some(t => typeof t !== 'string' || (t.match(/\*/g) ?? []).length > 1))
          throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', 'paths 仅支持直接映射或单通配符。');
        for (const target of targets) if (!within(host.source, path.resolve(path.dirname(file), target.replace('*', '_'))))
          throw new AppError('PATH_NOT_ALLOWED', 'paths 映射必须在源码范围内。');
      }
    } else throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', `不支持的编译选项：${name}`);
  }
  return { ...parent, ...opts };
}

async function allDiagnostics(p: Project) {
  const out = [...await p.program.getConfigFileParsingDiagnostics(), ...await p.program.getProgramDiagnostics(),
    ...await p.program.getGlobalDiagnostics(), ...await p.program.getSyntacticDiagnostics(), ...await p.program.getSemanticDiagnostics()];
  return [...new Map(out.map(d => [`${d.fileName}:${d.pos}:${d.code}:${d.text}`, d])).values()];
}

type CapturedBaseline = { metadata: Awaited<ReturnType<typeof baseline>>['metadata']; text: string };
async function run(config: Config, input: ReturnType<typeof scriptProjectInput.parse>, bindingMode = false,
  saved?: CapturedBaseline, shared?: { host?: ProjectFS }, overlays: { file: string; text: string; sha256: string; bytes: number; baseline: string }[] = []): Promise<any> {
  const base = saved ? { ...saved, p: project(config, input.projectId) } : await baseline(config, input.projectId);
  if (input.expectedBaselineId && input.expectedBaselineId !== base.metadata.baselineId) throw new AppError('API_BASELINE_CHANGED', 'API 基线已变化。');
  const settings = base.p.scripts!.projects.find(s => s.scriptProjectId === input.scriptProjectId)!;
  if (!settings) throw new AppError('SCRIPT_PROJECT_NOT_FOUND', '脚本工程未配置。');
  const host = shared?.host ?? new ProjectFS(base.p.rootPath, settings, libRoot);
  for (const overlay of overlays) {
    const file = slash(overlay.file);
    if (!within(host.source, file) || !/\.(ts|js)$/i.test(file) || host.replaced.some(v => key(v) === key(file)))
      throw new AppError('CANDIDATE_CHECK_UNSUPPORTED', '候选只能覆盖登记 TS/JS 源码。');
    if (overlay.baseline === 'absent' && host.optional(file) === undefined) {
      host.overlay(file, overlay.text, overlay.sha256, overlay.bytes);
      continue;
    }
    host.capture(file, host.source);
    const captured = host.captured.get(key(file))!;
    if (captured.sha256 !== overlay.baseline) throw new AppError('INPUT_CHANGED', '候选基准与实际检查源文件不符。');
    host.overlay(file, overlay.text, overlay.sha256, overlay.bytes);
  }
  if (shared) shared.host = host;
  const configFile = host.configured(settings.tsconfigPath);
  const original = rawOptions(host, configFile);
  if (original.target && !/^(es3|es5|es6|es20(?:1[5-9]|2[0-5])|esnext)$/i.test(original.target)) throw new AppError('SCRIPT_CONFIG_INVALID', '未知 target。');
  if (original.module && !['es6', 'es2015', 'es2020', 'es2022', 'esnext', 'preserve'].includes(original.module.toLowerCase()))
    throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', '工程检查只支持 ESM module。');
  if (original.moduleResolution && original.moduleResolution.toLowerCase() !== 'bundler') throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', '只支持 bundler 模块解析。');
  if (original.resolveJsonModule) throw new AppError('SCRIPT_CONFIG_UNSUPPORTED', '暂不支持 JSON 模块。');
  // Capture entry/ambient explicitly to turn missing inputs into a stable tool error.
  host.capture(host.entry, host.source);
  for (const f of host.ambient) host.capture(f, host.source);
  const projectPackage = host.optional(path.join(host.root, 'package.json'));
  const pkg = projectPackage ? JSON.parse(projectPackage) : {};
  const installedTs = host.optional(path.join(host.root, 'node_modules/typescript/package.json'));
  const dependencies = host.mounts.map(m => {
    const bytes = host.optional(path.join(m.physical, 'package.json'));
    const data = bytes ? JSON.parse(bytes) : undefined;
    return { name: m.name, root: m.physical, version: typeof data?.version === 'string' ? data.version : null, available: !!bytes };
  });
  const locks: { file: string; sha256: string; parsed: boolean; versions?: Record<string, unknown> }[] = [];
  for (const name of ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock']) {
    const f = path.join(host.root, name), text = host.optional(f);
    if (text === undefined) continue;
    const npm = name.endsWith('.json');
    const data = npm ? JSON.parse(text) : undefined;
    const versions = data?.packages || data?.dependencies ? Object.fromEntries(host.mounts.map(m => [m.name,
      data.packages?.[`node_modules/${m.name}`]?.version ?? data.dependencies?.[m.name]?.version ?? null])) : undefined;
    locks.push({ file: slash(f), sha256: digest(text), parsed: !!versions, ...(versions ? { versions } : {}) });
  }
  const apiFile = slash(path.join(host.root, '.mcp-check-view/point_script.d.ts'));
  const generatedConfig = slash(path.join(host.root, '.mcp-check-view/tsconfig.json'));
  host.virtual.set(key(apiFile), base.text);
  const api = new API({ cwd: host.root, fs: host.callbacks() });
  try {
    const parsed = await api.parseConfigFile(configFile);
    host.checkFailure();
    const effective: Record<string, any> = Object.fromEntries(Object.entries(original).filter(([name]) => !ignored.has(name)));
    Object.assign(effective, Object.fromEntries(strictFlags.map(f => [f, true])), {
      target: 'es2022', lib: ['es2022'], module: original.module ?? 'esnext', moduleResolution: 'bundler',
      noEmit: true, allowJs: true, checkJs: true, types: [], typeRoots: [], noResolve: false, skipLibCheck: false,
      incremental: false, composite: false
    });
    if (original.paths) {
      const owner = String(parsed.options.pathsBasePath ?? path.dirname(configFile));
      effective.paths = Object.fromEntries(Object.entries(original.paths).map(([name, values]) => [name, (values as string[]).map(v => slash(path.resolve(owner, v)))]));
    }
    const adjustments = [...new Set([...Object.keys(original), ...Object.keys(effective)])].filter(name => JSON.stringify(original[name]) !== JSON.stringify(effective[name]))
      .map(option => ({ option, before: original[option] ?? null, after: effective[option] ?? null }));
    host.virtual.set(key(generatedConfig), JSON.stringify({ compilerOptions: effective, files: [apiFile, host.entry, ...host.ambient] }));
    const snap = await api.updateSnapshot({ openProjects: [generatedConfig] });
    const p = snap.getProject(generatedConfig);
    if (!p) throw new AppError('SCRIPT_COMPILER_FAILED', '编译器没有返回工程。');
    const all = await allDiagnostics(p);
    host.checkFailure();
    const names = await p.program.getSourceFileNames();
    const actual = new Set(names.map(key));
    for (const f of parsed.fileNames) if (f.endsWith('.d.ts') && within(host.source, f) && !host.replaced.some(r => key(r) === key(f)) && !actual.has(key(f)))
      host.issue('AMBIENT_NOT_REGISTERED', f, '配置中存在未读入的声明，请登记 ambientDeclarations。');
    const suppressed: string[] = [];
    const bindingCalls: any[] = [];
    const apiReferences: any[] = [];
    const sources = new Map<string, ast.SourceFile>();
    const evidenceFor = new Map<string, { file: string; line: number; symbol: string }[]>();
    for (const file of names) {
      if (host.isLibrary(file)) continue;
      const sf = await p.program.getSourceFile(file);
      if (!sf) continue;
      sources.set(key(file), sf);
      if (key(file) === key(apiFile)) continue;
      const originalPath = host.physical(file);
      for (const ref of sf.referencedFiles) {
        const refRoot = host.mounts.find(m => within(m.virtual, file))?.virtual ?? host.source;
        if (!within(refRoot, path.resolve(path.dirname(file), ref.fileName))) throw new AppError('PATH_NOT_ALLOWED', `三斜线引用越界：${originalPath}`);
      }
      if (/\.(tsx|jsx|mts|cts)$/.test(file) && !/\.d\.(mts|cts)$/.test(file)) host.issue('UNSUPPORTED_SOURCE', originalPath, '暂不支持该源码扩展名。');
      if (sf.libReferenceDirectives.length || sf.typeReferenceDirectives.length) host.issue('EXPLICIT_ENVIRONMENT_REFERENCE', originalPath, '环境类型引用需明确核对，未视为完整游戏环境检查。');
      const scan = ast.createScanner(true, undefined, sf.text);
      for (let t = scan.scan(); t !== ast.SyntaxKind.EndOfFile; t = scan.scan()) { /* scanner records compiler suppression comments */ }
      if (scan.getCommentDirectives()?.length || /@ts-nocheck/.test(sf.text)) suppressed.push(originalPath);
      const imports: string[] = [];
      const propertyNodes: ast.PropertyAccessExpression[] = [];
      const bindingNodes: ast.CallExpression[] = [];
      const referenceNodes: ast.Identifier[] = [];
      function visit(n: ast.Node): void {
        if (ast.isModuleDeclaration(n) && ast.isStringLiteral(n.name) && n.name.text === 'cs_script/point_script')
          throw new AppError('API_DECLARATION_CONFLICT', `本机基线之外存在 cs_script 声明：${originalPath}:${sf!.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`);
        if (ast.isImportDeclaration(n) || ast.isExportDeclaration(n)) {
          if (n.moduleSpecifier && ast.isStringLiteral(n.moduleSpecifier)) imports.push(n.moduleSpecifier.text);
        }
        if (ast.isCallExpression(n)) {
          if (bindingMode && ast.isPropertyAccessExpression(n.expression) && ['OnScriptInput', 'EntFireAtName', 'EntFireAtTarget', 'SetMaterialGroup', 'SetAnimGraphParam'].includes(n.expression.name.text)) bindingNodes.push(n);
          if (n.expression.kind === ast.SyntaxKind.ImportKeyword) {
            if (n.arguments.length && ast.isStringLiteral(n.arguments[0])) imports.push(n.arguments[0].text);
            else host.issue('DYNAMIC_IMPORT_UNRESOLVED', originalPath, '非字面量动态 import 未覆盖。');
          } else if (ast.isIdentifier(n.expression) && n.expression.text === 'require') host.issue('UNSUPPORTED_REQUIRE', originalPath, 'CommonJS require 未覆盖。');
        }
        if (ast.isPropertyAccessExpression(n) && all.some(d => d.fileName && key(d.fileName) === key(file) && d.pos >= n.pos && d.pos < n.end)) propertyNodes.push(n);
        if (saved && ast.isIdentifier(n)) referenceNodes.push(n);
        n.forEachChild(visit);
      }
      visit(sf);
      for (const n of referenceNodes) {
        let symbol = await p.checker.getSymbolAtLocation(n);
        if (!symbol) continue;
        if (ast.isImportSpecifier(n.parent) || ast.isImportClause(n.parent) || ast.isNamespaceImport(n.parent)) {
          try { symbol = await p.checker.getAliasedSymbol(symbol); } catch { continue; }
        }
        const declarations = await Promise.all(symbol.declarations.map(d => d.resolve()));
        for (const d of declarations) {
          if (!d || key(d.getSourceFile().fileName) !== key(apiFile)) continue;
          const parts: string[] = [];
          let node: ast.Node | undefined = d;
          while (node && !ast.isSourceFile(node)) {
            const named = node as any;
            if (ast.isModuleDeclaration(node)) parts.unshift(node.name.getText(node.getSourceFile()) + '::');
            else if (named.name && (ast.isInterfaceDeclaration(node) || ast.isClassDeclaration(node) || ast.isFunctionDeclaration(node) || ast.isTypeAliasDeclaration(node) ||
              ast.isEnumDeclaration(node) || ast.isEnumMember(node) || ast.isVariableDeclaration(node) || node.kind === ast.SyntaxKind.MethodSignature || node.kind === ast.SyntaxKind.PropertySignature))
              parts.unshift(named.name.text ?? named.name.getText(node.getSourceFile()));
            node = node.parent;
          }
          const qualified = parts.join('.').replaceAll('::.', '::');
          const loc = sf.getLineAndCharacterOfPosition(n.getStart(sf));
          apiReferences.push({ symbol: qualified, file: originalPath, line: loc.line + 1, column: loc.character + 1,
            declarationLine: d.getSourceFile().getLineAndCharacterOfPosition(d.getStart()).line + 1 });
          if (apiReferences.length > 2000) throw new AppError('API_DIFF_LIMIT', 'API 引用位置超过 2000 项。');
        }
      }
      for (const call of bindingNodes) {
        if (bindingCalls.length >= 1000) throw new AppError('BINDING_INPUT_LIMIT', '关联调用数超过 1000。');
        const prop = call.expression as ast.PropertyAccessExpression;
        const type = await p.checker.getTypeAtLocation(prop.expression);
        const sym = type && await type.getSymbol();
        const decls = sym ? (await Promise.all(sym.declarations.map(d => d.resolve()))).filter((d): d is ast.Node => !!d) : [];
        const confirmed = decls.some(d => key(d.getSourceFile().fileName) === key(apiFile));
        const literal = (n: ast.Node | undefined) => n && (ast.isStringLiteral(n) || ast.isNoSubstitutionTemplateLiteral(n)) ? n.text : null;
        const constant = async (n: ast.Node | undefined, depth = 0): Promise<string | null> => {
          if (!n || depth > 4) return null;
          if (literal(n) !== null) return literal(n);
          if (!ast.isIdentifier(n)) return null;
          const symbol = await p.checker.getSymbolAtLocation(n);
          const declarations = symbol ? await Promise.all(symbol.declarations.map(d => d.resolve())) : [];
          if (declarations.length !== 1) return null;
          const d = declarations[0];
          return d && ast.isVariableDeclaration(d) && ast.isVariableDeclarationList(d.parent) && (d.parent.flags & ast.NodeFlags.Const)
            ? constant(d.initializer, depth + 1) : null;
        };
        const handleTarget = async (n: ast.Node | undefined, depth = 0): Promise<string | null> => {
          if (!n || depth > 4) return null;
          if (ast.isNonNullExpression(n) || ast.isParenthesizedExpression(n)) return handleTarget(n.expression, depth + 1);
          if (ast.isIdentifier(n)) {
            const symbol = await p.checker.getSymbolAtLocation(n);
            const declarations = symbol ? await Promise.all(symbol.declarations.map(d => d.resolve())) : [];
            const d = declarations.length === 1 ? declarations[0] : null;
            return d && ast.isVariableDeclaration(d) && ast.isVariableDeclarationList(d.parent) && (d.parent.flags & ast.NodeFlags.Const)
              ? handleTarget(d.initializer, depth + 1) : null;
          }
          if (!ast.isCallExpression(n) || !ast.isPropertyAccessExpression(n.expression) || n.expression.name.text !== 'FindEntityByName') return null;
          const t = await p.checker.getTypeAtLocation(n.expression.expression), s = t && await t.getSymbol();
          const ds = s ? await Promise.all(s.declarations.map(d => d.resolve())) : [];
          if (!ds.some(d => d && key(d.getSourceFile().fileName) === key(apiFile))) return null;
          return constant(n.arguments[0]);
        };
        const args = call.arguments;
        const obj = args[0] && ast.isObjectLiteralExpression(args[0]) ? args[0] : undefined;
        const fieldNode = (name: string): ast.Node | undefined => {
          if (!obj || obj.properties.some(x => ast.isSpreadAssignment(x))) return undefined;
          const found = obj.properties.filter(x => ast.isPropertyAssignment(x) && x.name.getText(sf).replace(/^['"]|['"]$/g, '') === name);
          return found.length === 1 && ast.isPropertyAssignment(found[0]) ? found[0].initializer : undefined;
        };
        const target = prop.name.text === 'EntFireAtTarget' ? await handleTarget(obj ? fieldNode('target') : args[0]) : await constant(obj ? fieldNode('name') : args[0]);
        const loc = sf.getLineAndCharacterOfPosition(call.getStart(sf));
        bindingCalls.push({ method: prop.name.text, confirmedApi: confirmed, name: literal(args[0]),
          target, targetRule: prop.name.text === 'EntFireAtTarget' ? 'const_handle_find_by_name' : 'literal_or_const_name',
          input: await constant(obj ? fieldNode('input') : args[1]), value: await constant(obj ? fieldNode('value') : args[2]),
          evidence: { kind: 'source_static', file: originalPath, line: loc.line + 1, column: loc.character + 1 },
          callback: prop.name.text === 'OnScriptInput' && args[1] ? { file: originalPath, line: sf.getLineAndCharacterOfPosition(args[1].getStart(sf)).line + 1 } : null });
      }
      for (const specifier of imports) {
        if (specifier.startsWith('.')) {
          const target = slash(path.resolve(path.dirname(file), specifier));
          const root = host.mounts.find(m => within(m.virtual, file))?.virtual ?? host.source;
          if (!within(root, target)) throw new AppError('PATH_NOT_ALLOWED', `导入越过允许根：${originalPath} → ${specifier}`);
        } else if (specifier !== 'cs_script/point_script' && !Object.keys(effective.paths ?? {}).some(alias => {
          const parts = alias.split('*'); return parts.length === 1 ? specifier === alias : specifier.startsWith(parts[0]) && specifier.endsWith(parts[1]);
        }) && !host.mounts.some(m => specifier === m.name || specifier.startsWith(m.name + '/'))) {
          host.issue('PACKAGE_NOT_ALLOWED', originalPath, `未允许的包/模块：${specifier}`);
        }
      }
      // Only label API candidates when the receiver type actually originates in the baseline.
      for (const node of propertyNodes.slice(0, 100)) {
        const type = await p.checker.getTypeAtLocation(node.expression);
        const symbol = type && await type.getSymbol();
        const declarations = symbol ? (await Promise.all(symbol.declarations.map(d => d.resolve()))).filter((d): d is ast.Node => !!d) : [];
        const evidence = declarations.filter(d => key(d.getSourceFile().fileName) === key(apiFile)).map(d => ({
          file: base.metadata.declarationPath, line: d.getSourceFile().getLineAndCharacterOfPosition(d.getStart()).line + 1,
          symbol: node.expression.getText(sf)
        }));
        if (evidence.length) for (const diag of all) if (diag.fileName && key(diag.fileName) === key(file) && diag.pos >= node.pos && diag.pos < node.end)
          evidenceFor.set(`${key(file)}:${diag.pos}:${diag.code}`, evidence);
      }
    }
    const missingCodes = new Set([2307, 2688, 7016, 6053, 2792]);
    for (const d of all) if (missingCodes.has(d.code)) host.issue('DEPENDENCY_UNRESOLVED', d.fileName ? host.physical(d.fileName) : configFile, d.text);
    const flatten = (d: Diagnostic): string => [d.text, ...d.messageChain?.map(flatten) ?? []].join('\n');
    const diagnostics = all.slice(0, 100).map(d => {
      const sf = d.fileName && sources.get(key(d.fileName));
      const loc = sf ? sf.getLineAndCharacterOfPosition(Math.max(0, d.pos)) : undefined;
      const evidence = d.fileName ? evidenceFor.get(`${key(d.fileName)}:${d.pos}:${d.code}`) ?? [] : [];
      return { code: `TS${d.code}`, category: DiagnosticCategory[d.category].toLowerCase(), message: flatten(d).slice(0, 4096),
        file: d.fileName ? key(d.fileName) === key(apiFile) ? base.metadata.declarationPath : host.physical(d.fileName) : null,
        line: loc ? loc.line + 1 : null, column: loc ? loc.character + 1 : null,
        classification: missingCodes.has(d.code) ? 'dependency' : evidence.length ? 'api_mismatch_candidate' : !d.fileName || key(d.fileName) === key(generatedConfig) ? 'configuration' : d.code >= 1000 && d.code < 2000 ? 'syntax' : 'type', evidence };
    });
    const errors = all.filter(d => d.category === DiagnosticCategory.Error).length;
    const inputs = [...host.captured.values()].map(({ file, sha256, bytes }) => ({ file, sha256, bytes })).sort((a, b) => a.file.localeCompare(b.file));
    const files = names.filter(f => !host.isLibrary(f) && key(f) !== key(apiFile) && !host.replaced.some(r => key(r) === key(f))).map(f => host.physical(f));
    const report = scriptProjectOutput.parse({ schemaVersion: 1, executionStatus: 'completed',
      verdict: host.issues.length ? 'incomplete' : errors ? 'errors_found' : 'passed', projectId: input.projectId, scriptProjectId: input.scriptProjectId,
      scope: 'entry_dependency_closure', entry: host.entry,
      inputSnapshotId: digest(JSON.stringify({ inputs, effective, settings, baseline: base.metadata.baselineId, checker: base.metadata.compilerVersion })),
      baseline: base.metadata, checkerVersion: base.metadata.compilerVersion, effectiveOptions: effective, configAdjustments: adjustments,
      coverage: { status: host.issues.length ? 'partial' : 'complete', fileCount: files.length, files, reasons: host.issues,
        activeApiDeclaration: base.metadata.declarationPath, replacedApiDeclarations: host.replaced, suppressedFiles: suppressed, inputSemantics: 'captured_inputs' },
      inputs, dependencies, projectVersions: { declaredTypeScript: pkg.devDependencies?.typescript ?? pkg.dependencies?.typescript ?? null,
        installedTypeScript: installedTs ? JSON.parse(installedTs).version ?? null : null,
        declaredDependencies: pkg.dependencies ?? {}, lockfiles: locks }, diagnostics,
      summary: { errorCount: errors, totalDiagnostics: all.length, diagnosticsTruncated: all.length > diagnostics.length },
      limitations: ['仅覆盖登记入口和实际解析的依赖；不执行脚本或验证游戏行为。', '类型抑制与 any 遵循 TypeScript 语义。', '检查器版本和 ES2022 检查设置不代表原工程构建环境；API 候选不是更新根因结论。'] });
    return bindingMode ? { report, calls: bindingCalls } : saved ? { report, references: apiReferences } : report;
  } finally { await api.close(); }
}

async function runDiff(request: any) {
  const input = diffInput.parse(request.input), config = request.config as Config;
  const baselines = request.baselines as CapturedBaseline[];
  const checkerVersion = JSON.parse(readFileSync(fileURLToPath(import.meta.resolve('typescript/package.json')), 'utf8')).version;
  // Both checks use this installed checker, regardless of the versions used to capture history.
  const [before, after] = baselines.map(b => ({ ...b, metadata: { ...b.metadata, compilerVersion: checkerVersion } }));
  const host = new Map<string, string>();
  const root = path.dirname(nativePackage).replaceAll('\\', '/');
  const cfg = `${root}/.mcp-api-diff/tsconfig.json`;
  const files = [`${root}/.mcp-api-diff/before.d.ts`, `${root}/.mcp-api-diff/after.d.ts`];
  host.set(key(cfg), JSON.stringify({ compilerOptions: { noEmit: true, strict: true, target: 'es2022', lib: ['es2022'], types: [], noResolve: true }, files }));
  host.set(key(files[0]), before.text); host.set(key(files[1]), after.text);
  const api = new API({ cwd: root, fs: {
    readFile: f => key(path.dirname(f)) === key(libRoot) ? undefined : host.get(key(f)) ?? null,
    fileExists: f => key(path.dirname(f)) === key(libRoot) ? undefined : host.has(key(f)),
    directoryExists: d => key(d) === key(libRoot) || [...host.keys()].some(f => within(d, f)),
    getAccessibleEntries: () => ({ files: [], directories: [] }), realpath: f => f
  } });
  let structure;
  try {
    const s = await api.updateSnapshot({ openProjects: [cfg] }), p = s.getProject(cfg)!;
    const syntax = await p.program.getSyntacticDiagnostics();
    if (syntax.length) throw new AppError('API_SNAPSHOT_UNSUPPORTED', '基线声明存在语法错误，不能给出结构差异。');
    const a = await p.program.getSourceFile(files[0]), b = await p.program.getSourceFile(files[1]);
    if (!a || !b) throw new AppError('API_SNAPSHOT_INVALID', '无法解析基线。');
    structure = compareStructures(a, b);
  } finally { await api.close(); }
  let impact: any = null;
  if (input.scriptProjectId) {
    const shared: { host?: ProjectFS } = {};
    const args = { projectId: input.projectId, scriptProjectId: input.scriptProjectId };
    const oldCheck = await run(config, args, false, before, shared), a = oldCheck.report;
    shared.host!.freeze();
    const newCheck = await run(config, args, false, after, shared), b = newCheck.report;
    if (a.summary.diagnosticsTruncated || b.summary.diagnosticsTruncated)
      throw new AppError('API_DIFF_LIMIT', '工程诊断已截断，不能给出完整的新增/消失诊断比较。');
    const diagnosticKey = (d: any) => JSON.stringify([d.file, d.line, d.column, d.code, d.message]);
    const old = new Set(a.diagnostics.map(diagnosticKey)), next = new Set(b.diagnostics.map(diagnosticKey));
    impact = { status: a.verdict === 'incomplete' || b.verdict === 'incomplete' ? 'partial' : 'complete',
      inputSemantics: 'same_captured_project_inputs', projectInputs: b.inputs,
      affectedReferences: { before: oldCheck.references.filter((r: any) => structure.changes.some((c: any) => c.symbol === r.symbol)),
        after: newCheck.references.filter((r: any) => structure.changes.some((c: any) => c.symbol === r.symbol)) },
      before: a, after: b, introduced: b.diagnostics.filter((d: any) => !old.has(diagnosticKey(d))),
      resolved: a.diagnostics.filter((d: any) => !next.has(diagnosticKey(d))),
      unchanged: b.diagnostics.filter((d: any) => old.has(diagnosticKey(d))) };
  }
  return { schemaVersion: 1, projectId: input.projectId, beforeBaseline: baselines[0].metadata, afterBaseline: baselines[1].metadata,
    companionConfig: { changed: request.baselines[0].tsconfig !== request.baselines[1].tsconfig,
      before: parseJsonc(request.baselines[0].tsconfig, 'before tsconfig'), after: parseJsonc(request.baselines[1].tsconfig, 'after tsconfig'),
      appliedToImpact: false },
    checkerVersion, ...structure, impact,
    limitations: ['结构按声明及 token 规范化比较；不证明类型等价，不展开跨模块重导出，无法结构化的节点单列。',
      '新增诊断定位原工程位置及 API 证据；不代表全部变化均由游戏更新造成。', '基线没有游戏构建身份时不推断 CS2 版本；不执行工程或验证游戏行为。'] };
}

let payload = '';
for await (const chunk of process.stdin) { payload += chunk.toString(); if (Buffer.byteLength(payload) > 8 * 1024 * 1024) throw new Error('检查请求过大'); }
try {
  const request = JSON.parse(payload);
  const result = request.diffMode ? await runDiff(request) : await run(request.config as Config, scriptProjectInput.parse(request.input), request.bindingMode === true, undefined, undefined, request.overlays ?? []);
  if (!processGuard.isCancelling()) process.stdout.write(JSON.stringify(result));
} catch (e) {
  if (!processGuard.isCancelling()) process.stdout.write(JSON.stringify({ error: { code: e instanceof AppError ? e.code : 'SCRIPT_COMPILER_FAILED', message: e instanceof Error ? e.message : String(e) } }));
  process.exitCode = 1;
} finally { if (!processGuard.isCancelling() && process.connected) process.disconnect(); }
