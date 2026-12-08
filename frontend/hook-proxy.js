// Public HTTP paths served through the FRONTEND port (9898): Incoming Webhook and MCP Server nodes, and every future node that answers HTTP requests.
// They are forwarded to the token-protected listener in the backend process. The listener's host/port can be changed in the editor, so the target is read
// from the backend on each (cached) request instead of being fixed at start-up.
//
// A new HTTP-serving node: mount its routes on the listener under a prefix from this list (add one here if it needs a new one), and build the URLs it
// shows with baseUrl() in backend/src/lib/hookcfg.js. Nothing else is needed: the proxy, the docs and the Docker setup follow.
import http from 'node:http';

export const HTTP_PREFIXES = ['/hooks', '/mcp', '/webapp']; // '/mcp' also covers /mcp-files and /mcp-upload; '/webapp' is the Web Application node's page and API
const matches = (url) => HTTP_PREFIXES.some((p) => url.startsWith(p) && /^[/?-]|^$/.test(url.slice(p.length)));
const WILDCARD = new Set(['0.0.0.0', '::', '']);
// Vite's own Host check (localhost, *.localhost, IP addresses, plus ALLOWED_HOSTS) is switched off in vite.config.js and done HERE for everything except the
// HTTP_PREFIXES: a webhook / MCP call may arrive under any name (an ngrok or Cloudflare domain, your own domain) and is protected by its node token, while
// the editor page keeps the DNS-rebinding protection.
const LOCAL_HOST = /^(localhost|[^:/]+\.localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i;
const hostOk = (hostHeader, extra) => { const h = String(hostHeader || '').replace(/:\d+$/, '').toLowerCase(); return LOCAL_HOST.test(h) || extra.some((x) => x === h || (x.startsWith('.') && (h === x.slice(1) || h.endsWith(x)))); };

export function hookProxy({ backendPort, fallbackPort, allowedHosts = [] }) {
  const extra = allowedHosts.map((x) => x.toLowerCase());
  let cache = { at: 0, host: '127.0.0.1', port: fallbackPort };
  const target = async () => {
    if (Date.now() - cache.at < 3000) return cache;
    try {
      const c = await (await fetch(`http://127.0.0.1:${backendPort}/api/webhook-in/config`, { signal: AbortSignal.timeout(1500) })).json();
      const host = WILDCARD.has(String(c.host || '')) ? '127.0.0.1' : String(c.host).replace(/^\[|\]$/g, '');
      cache = { at: Date.now(), host, port: Number(c.port) || fallbackPort };
    } catch { cache = { ...cache, at: Date.now() - 2000 }; } // backend not answering: keep the last target, ask again in a second
    return cache;
  };
  const middleware = async (req, res, next) => {
    if (!matches(req.url || '')) return hostOk(req.headers.host, extra) ? next() : (res.writeHead(403, { 'Content-Type': 'text/plain' }), res.end('Blocked request: this host name is not allowed. Add it to ALLOWED_HOSTS.'));
    const t = await target();
    // forwarded: the listener treats such a request as remote (no local file paths for MCP clients) even though it arrives from this machine
    const fwd = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ');
    const up = http.request({ host: t.host, port: t.port, method: req.method, path: req.url, headers: { ...req.headers, 'x-forwarded-for': fwd, 'x-forwarded-host': req.headers.host || '' } }, (r) => { res.writeHead(r.statusCode || 502, r.headers); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'The webhook / MCP listener is not reachable (is a webhook or MCP Server node set up, and is the listener running?).' })); });
    res.on('close', () => up.destroy());
    req.pipe(up);
  };
  return { name: 'sceneclaw-hook-proxy', configureServer(s) { s.middlewares.use(middleware); }, configurePreviewServer(s) { s.middlewares.use(middleware); } };
}
