// The virtual desktop in the browser, on the editor's own port: /vnc/?project=<id> starts or finds the screen (lib/vdesktop/viewer.js) and hands
// over to noVNC (static files of the machine, under /vnc/app/), whose WebSocket /vnc/ws/<token> is passed on to that screen's VNC server.
// The same local-only guard as the API applies (index.js), to the upgrade too; the token and the VNC password are made per desktop.
import net from 'node:net';
import express from 'express';
import { getProject } from '../lib/storage.js';
import { openView, connectView, novncDir } from '../lib/vdesktop/viewer.js';

const PAGE = `<!doctype html><meta charset="utf-8"><title>Virtual desktop</title><meta name="viewport" content="width=device-width, initial-scale=1">
<body style="font:15px system-ui,sans-serif;background:#14161d;color:#e6e8ef;display:grid;place-items:center;height:100vh;margin:0">
<p id="m">Opening the desktop…</p>
<script type="module">
const say = (t) => { document.getElementById('m').textContent = t; };
const query = new URLSearchParams(location.search); const project = query.get('project'); const node = query.get('node');
try {
  if (!project) throw new Error('No project given: press “Open Desktop” on a Virtual Desktop Agent.');
  const r = await fetch('/vnc/api/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, node }) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error || r.statusText);
  // after the #: it stays in the browser. A screen that is recording opens "view only" (noVNC's settings switch it).
  location.replace('/vnc/app/vnc.html#' + new URLSearchParams({ autoconnect: 'true', resize: 'scale', show_dot: 'true', view_only: String(d.live), path: 'vnc/ws/' + d.token, password: d.password }).toString().replaceAll('%2F', '/'));
} catch (e) { say(e.message); }
</script>`;

export const mount = '/vnc';
export default function vnc() {
  const r = express.Router(); const files = {};
  r.get('/', (q, res) => (q.originalUrl.split('?')[0].endsWith('/') ? res.type('html').set('Cache-Control', 'no-store').send(PAGE) : res.redirect(308, `/vnc/${q.originalUrl.slice(q.baseUrl.length).replace(/^\//, '')}`)));
  r.post('/api/open', express.json(), async (q, res) => {
    try { const id = String(q.body?.project || ''); getProject(id); res.json(await openView(id, { nodeId: q.body?.node ? String(q.body.node) : undefined })); }
    catch (e) { res.status(e.status || 400).json({ error: e.message }); }
  });
  r.use('/app', (q, res, next) => {
    const dir = novncDir(); if (!dir) return res.status(404).type('text').send('noVNC is not installed on the machine running the backend.');
    return (files[dir] ||= express.static(dir, { dotfiles: 'deny' }))(q, res, next);
  });
  return r;
}

// WebSocket: the VNC server speaks it itself, so the handshake is passed on (only the headers it needs) and the two sockets are joined.
// noVNC up to 1.5 takes the page's `path` from the root, 1.6 from the folder of vnc.html: both addresses are answered.
export function upgrade(req, socket, head) {
  const token = /^\/vnc\/(?:app\/vnc\/)?ws\/([0-9a-f]{48})$/.exec(req.url || '')?.[1];
  const view = token && connectView(token);
  if (!view) return void socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
  const vncSide = net.connect(view.port, '127.0.0.1', () => {
    const pass = ['host', 'origin', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol'].filter((h) => req.headers[h] && !/[\r\n]/.test(req.headers[h]));
    vncSide.write(`GET /websockify HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${pass.map((h) => `${h}: ${req.headers[h]}\r\n`).join('')}\r\n`);
    if (head?.length) vncSide.write(head);
    socket.pipe(vncSide); vncSide.pipe(socket);
  });
  let over = false; const end = () => { if (over) return; over = true; socket.destroy(); vncSide.destroy(); view.done(); };
  for (const s of [socket, vncSide]) { s.on('error', end); s.on('close', end); }
}
