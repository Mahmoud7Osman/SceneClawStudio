// One structured log for everything that goes wrong (or is worth knowing): ~/sceneclaw-studio/logs/sceneclaw.jsonl
// One JSON object per line: { ts, level: error|warn|info, source: server|client|run|preview|…, message, project?, data? }.
// Read it with:  tail -n 50 ~/sceneclaw-studio/logs/sceneclaw.jsonl      or      GET /api/log?limit=50&level=error
// Never throws: logging must not break the thing it is observing. Rotates to .1 at 5 MB.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const dir = path.join(config.home, 'logs');
export const logFile = path.join(dir, 'sceneclaw.jsonl');
const MAX_BYTES = 5 * 1024 * 1024;
const recent = new Map(); // dedupe identical messages within 5 s (a crashing scene re-renders every frame)

export function logEvent(level, source, message, extra = {}) {
  try {
    const msg = String(message ?? '').slice(0, 4000);
    const key = `${level}|${source}|${extra.project || ''}|${msg}`; const now = Date.now();
    const seen = recent.get(key); if (seen && now - seen.t < 5000) { seen.n++; return; }
    if (seen?.n) writeLine({ level, source, message: `${msg}  (repeated ${seen.n}× in the last 5s)`, ...extra });
    recent.set(key, { t: now, n: 0 }); if (recent.size > 500) recent.clear();
    writeLine({ level, source, message: msg, ...extra });
  } catch { /* ignore */ }
}
function writeLine(rec) {
  fs.mkdirSync(dir, { recursive: true });
  try { if (fs.statSync(logFile).size > MAX_BYTES) fs.renameSync(logFile, `${logFile}.1`); } catch { /* no file yet */ }
  fs.appendFileSync(logFile, JSON.stringify({ ts: new Date().toISOString(), ...rec }) + '\n');
}

export function readLog({ limit = 100, level, project } = {}) {
  try {
    const lines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    return lines.filter((e) => (!level || e.level === level) && (!project || e.project === project)).slice(-Math.max(1, Math.min(1000, limit)));
  } catch { return []; }
}

// Crashes of the server itself.
export function installProcessLogging() {
  process.on('uncaughtException', (e) => { logEvent('error', 'server', `uncaughtException: ${e?.stack || e}`); console.error(e); });
  process.on('unhandledRejection', (e) => { logEvent('error', 'server', `unhandledRejection: ${e?.stack || e}`); console.error(e); });
}
