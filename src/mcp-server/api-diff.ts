import { z } from 'zod';
import * as ast from 'typescript/unstable/ast';
import { type Config, project } from './config.js';
import { loadApiSnapshot } from './api-snapshots.js';
import { id, snapshot, AppError } from './schemas.js';
import { compilerWorker } from './script-projects.js';

export const diffInput = z.object({ projectId: id, beforeBaselineId: snapshot, afterBaselineId: snapshot,
  scriptProjectId: id.optional() }).strict();

export async function diffApi(config: Config, input: z.infer<typeof diffInput>) {
  const p = project(config, input.projectId);
  if (input.scriptProjectId && !p.scripts?.projects.some(s => s.scriptProjectId === input.scriptProjectId))
    throw new AppError('SCRIPT_PROJECT_NOT_FOUND', '脚本工程未配置。');
  const before = await loadApiSnapshot(config, input.projectId, input.beforeBaselineId);
  const after = await loadApiSnapshot(config, input.projectId, input.afterBaselineId);
  const request = {
    config: { configVersion: 1, projects: [p] }, diffMode: true, input,
    baselines: [before, after].map(s => ({ metadata: s.record.baseline, text: s.declaration.toString('utf8'), tsconfig: s.tsconfig.toString('utf8') }))
  };
  if (Buffer.byteLength(JSON.stringify(request)) > 1024 * 1024)
    throw new AppError('API_DIFF_LIMIT', '两份基线与请求元数据合计超过 1 MiB。');
  return await compilerWorker(request, 60000, 1024 * 1024) as object;
}

// Structural comparison of declarations, not a claim about runtime compatibility.
export function declarationStructure(sf: ast.SourceFile) {
  const entries = new Map<string, { kind: string; signatures: string[]; deprecated: boolean; line: number }>();
  const unsupported: { kind: string; line: number }[] = [];
  const normalize = (text: string) => {
    const scanner = ast.createScanner(true, undefined, text), tokens: string[] = [];
    for (let k = scanner.scan(); k !== ast.SyntaxKind.EndOfFile; k = scanner.scan()) tokens.push(scanner.getTokenText());
    return tokens.join(' ');
  };
  const txt = (n: ast.Node | undefined) => n ? normalize(n.getText(sf)) : null;
  const signature = (n: any) => JSON.stringify({
    type: txt(n.type), optional: !!n.questionToken,
    modifiers: n.modifiers?.map((m: ast.Node) => txt(m)).sort(),
    variableKind: n.parent && ast.isVariableDeclarationList(n.parent) ? n.parent.flags & (ast.NodeFlags.Const | ast.NodeFlags.Let) : null,
    typeParameters: n.typeParameters?.map((t: ast.Node) => txt(t)),
    parameters: n.parameters?.map((p: any) => ({ type: txt(p.type), optional: !!p.questionToken || !!p.initializer, rest: !!p.dotDotDotToken })),
    heritage: n.heritageClauses?.map((c: ast.Node) => txt(c)), initializer: txt(n.initializer)
  });
  const line = (n: ast.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const add = (name: string, kind: string, n: ast.Node, value: string) => {
    const deprecated = /@deprecated\b/.test(sf.text.slice(n.pos, n.getStart(sf)));
    const old = entries.get(name);
    if (!old && entries.size >= 5000) throw new AppError('API_DIFF_LIMIT', 'API 结构超过 5000 项。');
    if (old) { old.signatures.push(value); old.deprecated ||= deprecated; }
    else entries.set(name, { kind, signatures: [value], deprecated, line: line(n) });
  };
  const walk = (nodes: readonly ast.Node[], prefix = '') => {
    for (const n of nodes) {
      if (entries.size > 5000) throw new AppError('API_DIFF_LIMIT', 'API 结构超过 5000 项。');
      if (ast.isModuleDeclaration(n)) {
        if (n.body && ast.isModuleBlock(n.body)) walk(n.body.statements, `${prefix}${n.name.getText(sf)}::`);
        else if (n.body) walk([n.body], `${prefix}${n.name.getText(sf)}::`);
      } else if (ast.isInterfaceDeclaration(n) || ast.isClassDeclaration(n)) {
        const name = prefix + (n.name?.text ?? '<anonymous>');
        add(name, ast.isInterfaceDeclaration(n) ? 'interface' : 'class', n, signature(n));
        for (const member of n.members) {
          const m = member as any;
          if (m.name && !ast.isIdentifier(m.name) && !ast.isStringLiteral(m.name) && !ast.isNumericLiteral(m.name)) {
            unsupported.push({ kind: 'computed_member', line: line(member) }); continue;
          }
          const memberName = m.name ? (m.name.text ?? m.name.getText(sf)) : ast.SyntaxKind[member.kind];
          if (member.kind === ast.SyntaxKind.PropertySignature || member.kind === ast.SyntaxKind.MethodSignature || ast.isMethodDeclaration(member) ||
              ast.isPropertyDeclaration(member) || ast.isCallSignatureDeclaration(member) || ast.isConstructSignatureDeclaration(member) ||
              ast.isIndexSignatureDeclaration(member) || ast.isConstructorDeclaration(member))
            add(`${name}.${memberName}`, ast.SyntaxKind[member.kind], member, signature(member));
          else unsupported.push({ kind: ast.SyntaxKind[member.kind], line: line(member) });
        }
      } else if (ast.isFunctionDeclaration(n) && n.name) add(prefix + n.name.text, 'function', n, signature(n));
      else if (ast.isTypeAliasDeclaration(n)) add(prefix + n.name.text, 'type_alias', n, signature(n));
      else if (ast.isEnumDeclaration(n)) {
        add(prefix + n.name.text, 'enum', n, normalize(n.modifiers?.map(m => m.getText(sf)).join(' ') ?? ''));
        n.members.forEach((m, index) => add(`${prefix}${n.name.text}.${m.name.getText(sf)}`, 'enum_member', m,
          JSON.stringify({ initializer: txt(m.initializer), ordinal: index })));
      } else if (ast.isVariableStatement(n)) {
        for (const d of n.declarationList.declarations) {
          if (ast.isIdentifier(d.name)) add(prefix + d.name.text, 'variable', n, signature(d));
          else unsupported.push({ kind: 'binding_pattern', line: line(d) });
        }
      } else if (!ast.isImportDeclaration(n) && n.kind !== ast.SyntaxKind.EmptyStatement && n.kind !== ast.SyntaxKind.EndOfFile)
        unsupported.push({ kind: ast.SyntaxKind[n.kind], line: line(n) });
    }
  };
  walk(sf.statements);
  for (const entry of entries.values()) entry.signatures.sort();
  return { entries, unsupported };
}

export function compareStructures(before: ast.SourceFile, after: ast.SourceFile) {
  const a = declarationStructure(before), b = declarationStructure(after);
  const changes: object[] = [];
  for (const name of [...new Set([...a.entries.keys(), ...b.entries.keys()])].sort()) {
    const old = a.entries.get(name), next = b.entries.get(name);
    const change = !old ? 'added' : !next ? 'removed' : old.kind !== next.kind || JSON.stringify(old.signatures) !== JSON.stringify(next.signatures)
      ? 'signature_changed' : old.deprecated !== next.deprecated ? 'deprecation_changed' : null;
    if (change) changes.push({ symbol: name, change, before: old ?? null, after: next ?? null,
      compatibility: change === 'removed' ? 'potentially_breaking' : change === 'added' ? 'addition' : change === 'deprecation_changed' ? 'metadata_only' : 'requires_review' });
  }
  if (changes.length > 500) throw new AppError('API_DIFF_LIMIT', '结构变化超过 500 项；请缩小基线范围或人工核对。');
  const comments = (sf: ast.SourceFile) => {
    const scanner = ast.createScanner(true, undefined, sf.text), tokens: string[] = [];
    for (let t = scanner.scan(); t !== ast.SyntaxKind.EndOfFile; t = scanner.scan()) tokens.push(scanner.getTokenText());
    return JSON.stringify(tokens);
  };
  return { changes, unsupported: { before: a.unsupported, after: b.unsupported },
    textChanged: before.text !== after.text,
    triviaOnly: before.text !== after.text && comments(before) === comments(after),
    coverage: a.unsupported.length || b.unsupported.length ? 'partial' : 'complete' };
}
