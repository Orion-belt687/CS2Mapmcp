import { z } from 'zod';
import { decodeLog } from './log-analysis.js';

export const playtestInput = z.strictObject({
  boundary: z.string().regex(/^P8B_RUN_[A-Z0-9_]{1,48}$/),
  scriptVersion: z.string().regex(/^[A-Za-z0-9_-]{1,48}$/)
});

// The marker is echoed after loading the map and before the single button press.
export function analyzePlaytest(bytes: Buffer, expected: z.infer<typeof playtestInput>) {
  const { lines, decoding } = decodeLog(bytes);
  const markers: { line: number; token: string }[] = [];
  const callbacks: { line: number; version: string; returned: number }[] = [];
  let total = 0, reloaded = false, active = false, endLine = lines.length;
  for (const [index, line] of lines.entries()) {
    const message = line.replace(/^(?:\d{1,2}\/\d{1,2}\s+)?\d{1,2}:\d{2}:\d{2}\s+/, '').trim();
    const marker = /^(?:\[Console\]\s*)?(P8B_RUN_[A-Z0-9_]{1,48})$/.exec(message);
    if (marker) {
      if (active) endLine = index;
      active = marker[1] === expected.boundary;
      if (active) markers.push({ line: index + 1, token: marker[1] });
      continue;
    }
    if (!active) continue;
    const payload = message.replace(/^\[(?:cs_script|VScript|Scripting|Script|Developer|Console)\]\s*/, '');
    if (/^\[p8b:[A-Za-z0-9_-]+\] activated$/.test(payload)) reloaded = true;
    const event = /^\[(?:p8b:([A-Za-z0-9_-]{1,48})|(p7c))\] SpawnChicken returned (\d{1,9})$/.exec(payload);
    if (event) {
      total++;
      if (callbacks.length < 16) callbacks.push({ line: index + 1, version: event[1] ?? '[p7c]', returned: Number(event[3]) });
    }
  }
  const boundaryLine = markers[0]?.line ?? null;
  const undecodable = boundaryLine !== null && decoding.omittedLineNumbers.some(n => n >= boundaryLine && n <= endLine);
  const status = !boundaryLine ? 'boundary_missing' : markers.length > 1 ? 'boundary_repeated'
    : reloaded ? 'reload_after_boundary' : undecodable ? 'incomplete_log' : !total ? 'no_callback'
    : total > 1 ? 'multiple_callbacks' : callbacks[0].version !== expected.scriptVersion ? 'script_mismatch'
    : callbacks[0].returned === 0 ? 'returned_zero' : 'returned_positive';
  return { expected, status, boundaryLine, boundaryMatches: markers.length, endLine, callbacks, callbackCount: total };
}
