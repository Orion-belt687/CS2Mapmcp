import { AppError } from './schemas.js';
import { classify, decodeLog, isChat, redactLog } from './log-analysis.js';

const phases = ['unscoped', 'startup', 'map_loading', 'gameplay', 'exit'] as const;
type Phase = typeof phases[number];
type Diagnostic = NonNullable<ReturnType<typeof classify>>;
type Group = Diagnostic & { phase: Phase; diagnosticId: string; count: number; firstLine: number; lastLine: number; message: string };
const rank = { error: 0, warning: 1, info: 2 };
const keyDiagnostics = new Set(['convar_flag_rejected', 'entity_output_missing', 'render_enum_invalid']);

function runtimeMarker(line: string) {
  if (/\[CommandLine\] command line arguments:\s*$/i.test(line)) return { phase: 'startup', kind: 'command_line_observed' } as const;
  const request = line.match(/\[HostStateManager\] HostStateRequest::Start\(HSR_GAME\):.*?addons\(([^)]*)\) desc\(Loading \(([^)]+)\)\)/i);
  if (request) return { phase: 'map_loading', kind: 'map_load_requested', addon: request[1], map: request[2] } as const;
  const active = line.match(/\[HostStateManager\] Host activate: Loading \(([^)]+)\)\s*$/i);
  if (active) return { phase: 'gameplay', kind: 'map_activated', map: active[1] } as const;
  if (/\[HostStateManager\] HostStateRequest::Start\(HSR_QUIT\)/i.test(line)) return { phase: 'exit', kind: 'quit_observed' } as const;
}

export function briefLog(bytes: Buffer, sourceKind: string) {
  const { lines, encoding, decoding } = decodeLog(bytes);
  const evidence: { phase: Phase; kind: string; line: number; text: string }[] = [];
  const groups = new Map<string, Group>();
  const severityCounts = { error: 0, warning: 0, info: 0 };
  let phase: Phase = 'unscoped', evidenceCount = 0;
  let observedMap: { map: string; activationLine: number; requestedAddon: string | null; requestLine: number | null } | null = null;
  let pending: { map: string; addon: string; line: number } | null = null;
  for (const [index, line] of lines.entries()) {
    if (isChat(line)) continue;
    const number = index + 1;
    const marker = sourceKind === 'runtime' ? runtimeMarker(line) : undefined;
    if (marker) {
      phase = marker.phase;
      if (marker.kind === 'map_load_requested') pending = { map: marker.map, addon: marker.addon, line: number };
      if (marker.kind === 'map_activated') {
        const request = pending?.map === marker.map ? pending : null;
        observedMap = { map: redactLog(marker.map).slice(0, 128), activationLine: number,
          requestedAddon: request ? redactLog(request.addon).slice(0, 128) : null, requestLine: request?.line ?? null };
        pending = null;
      } else if (marker.kind === 'command_line_observed') {
        pending = null;
        observedMap = null;
      } else if (marker.kind === 'quit_observed') pending = null;
    }
    let evidenceKind: string | undefined = marker?.kind;
    if (!evidenceKind && phase === 'gameplay') {
      if (/\[cs_script\] (?:\[[^\]]+\] )?Successfully selected: /i.test(line)) evidenceKind = 'selection_reported';
      else if (/\bfunc_button '[^']*start[^']*' is pushed\s*$/i.test(line)) evidenceKind = 'start_button_pressed';
    }
    if (evidenceKind) {
      evidenceCount++;
      if (evidence.length === 12) evidence.shift();
      evidence.push({ phase, kind: evidenceKind, line: number, text: redactLog(line).slice(0, 200) });
    }
    const diagnostic = classify(line, sourceKind, lines[index + 1]);
    if (!diagnostic) continue;
    severityCounts[diagnostic.severity]++;
    const key = phase + ':' + diagnostic.category + ':' + diagnostic.severity;
    const group = groups.get(key);
    if (group) {
      group.count++;
      group.lastLine = number;
    } else groups.set(key, { ...diagnostic, phase, diagnosticId: 'L' + number, count: 1,
      firstLine: number, lastLine: number, message: redactLog(line).slice(0, 240) });
  }
  const selected = [...groups.values()].sort((a, b) => rank[a.severity] - rank[b.severity]
    || Number(keyDiagnostics.has(b.category)) - Number(keyDiagnostics.has(a.category))
    || Number(a.category === 'addon_mount_mismatch') - Number(b.category === 'addon_mount_mismatch')
    || a.firstLine - b.firstLine).slice(0, 16);
  return { status: groups.size ? 'diagnostics_found' : 'no_recognized_diagnostics', encoding, decoding, totalLines: lines.length,
    severityCounts, totalOccurrences: Object.values(severityCounts).reduce((a, b) => a + b, 0),
    totalEvents: groups.size, returnedEvents: selected.length, truncated: groups.size > selected.length || evidenceCount > evidence.length,
    events: selected.sort((a, b) => phases.indexOf(a.phase) - phases.indexOf(b.phase) || rank[a.severity] - rank[b.severity]
      || a.firstLine - b.firstLine), timeline: evidence, timelineCount: evidenceCount,
    runtimeIdentity: observedMap ? { status: 'map_activation_observed' as const, ...observedMap } : { status: 'not_observed' as const },
    redaction: { enabled: true, guaranteesZeroLeakage: false },
    limitations: ['阶段和警告来自已识别的归档行。未观察到的事件仍未知，警告次数也不能判定根因或试玩结果。'],
    ruleVersion: 'p4a-brief-1' };
}

export function searchArchivedText(bytes: Buffer, input: { query?: string; diagnosticId?: string; afterLine: number; limit: number; context: number }) {
  const { lines, decoding } = decodeLog(bytes);
  const omitted = new Set(decoding.omittedLineNumbers);
  const requested = input.diagnosticId ? Number(input.diagnosticId.slice(1)) : null;
  if (requested !== null && (requested > lines.length || omitted.has(requested) || isChat(lines[requested - 1])))
    throw new AppError('LOG_LINE_UNAVAILABLE', '该归档行不可查看。');
  // Escape the entire user string. Only the case-insensitive literal has search semantics.
  const literal = input.query && new RegExp(input.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
  const matches: number[] = [];
  if (requested !== null) matches.push(requested);
  else if (literal) {
    for (const [index, value] of lines.entries()) {
      if (!omitted.has(index + 1) && !isChat(value) && literal.test(redactLog(value))) matches.push(index + 1);
    }
  }
  const remaining = matches.filter(line => line > input.afterLine);
  const page = remaining.slice(0, input.limit);
  const makeContext = () => {
    const indices = new Set<number>();
    for (const line of page) for (let row = Math.max(1, line - input.context); row <= Math.min(lines.length, line + input.context); row++) indices.add(row);
    const hits = new Set(page);
    return [...indices].sort((a, b) => a - b).map(line => {
      const value = redactLog(lines[line - 1]), match = hits.has(line);
      const start = match && literal ? Math.max(0, value.search(literal) - 80) : 0;
      const end = start + 380;
      return { line, match, text: value.slice(start, end), truncated: start > 0 || value.length > end };
    });
  };
  let context = makeContext();
  while (page.length > 1 && Buffer.byteLength(JSON.stringify(context)) > 12 * 1024) {
    page.pop();
    context = makeContext();
  }
  return { decoding, totalMatches: matches.length, matches: page, lines: context,
    nextAfterLine: remaining.length > page.length ? page.at(-1) : null };
}
