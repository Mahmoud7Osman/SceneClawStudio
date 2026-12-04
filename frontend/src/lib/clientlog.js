// Sends the browser's errors and warnings to the backend log (~/sceneclaw-studio/logs/sceneclaw.jsonl), so a
// crashing scene / failed preview / broken request can be diagnosed from the log instead of a pasted console.
// Captures: console.error / console.warn, uncaught errors, unhandled promise rejections, failed media loads.
let project = null; let queue = []; let timer = null;
export const setLogProject = (id) => { project = id; };

function flush() {
  timer = null; if (!queue.length) return;
  const batch = queue.splice(0, 50);
  try { fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batch), keepalive: true }).catch(() => {}); } catch { /* ignore */ }
  if (queue.length && !timer) timer = setTimeout(flush, 500); // more than one batch waiting: send the rest too
}
export function clientLog(level, message, data) {
  queue.push({ level, message: String(message).slice(0, 3000), project, url: location.pathname, data });
  if (queue.length > 200) queue.splice(0, queue.length - 200);
  if (!timer) timer = setTimeout(flush, 500);
}

const text = (args) => args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack || ''}` : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ');

export function installClientLogging() {
  if (window.__sfLogInstalled) return; window.__sfLogInstalled = true;
  for (const level of ['error', 'warn']) {
    const orig = console[level].bind(console);
    console[level] = (...args) => { orig(...args); const t = text(args); if (!t.includes('/api/log')) clientLog(level, t); };
  }
  window.addEventListener('error', (e) => {
    if (e.target && e.target !== window && (e.target.src || e.target.href)) clientLog('error', `failed to load ${e.target.tagName.toLowerCase()}: ${e.target.src || e.target.href}`); // media 404s etc. (capture phase below)
    else clientLog('error', `${e.message} at ${e.filename}:${e.lineno}`, { stack: e.error?.stack });
  }, true);
  window.addEventListener('unhandledrejection', (e) => clientLog('error', `unhandled rejection: ${e.reason?.stack || e.reason}`));
}
