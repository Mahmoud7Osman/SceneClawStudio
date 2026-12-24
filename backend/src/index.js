import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { bootstrap } from './lib/storage.js';
import { logEvent, installProcessLogging } from './lib/log.js';
import { applyRemoteConfig } from './lib/remoteserver.js';

installProcessLogging();
bootstrap(); // creates ~/sceneclaw-studio (+ global/, agents/) if missing

const app = express();
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
// Reject cross-site requests (CSRF) and DNS-rebinding: only local pages may drive this server.
// SCENECLAW_ALLOW_ALL_ORIGINS=1 (./start.sh --allow-all-origins) turns every check below off: any host name, origin and client may use the editor's API.
// The API has NO login: whoever can reach it can read projects and run shell / agent nodes on this computer. Use it only on a network you trust.
const ALL = /^(1|true|yes|on)$/i.test(String(process.env.SCENECLAW_ALLOW_ALL_ORIGINS || ''));
// In a container, Docker's port publishing makes a browser on the host arrive from the bridge GATEWAY address (e.g. 172.17.0.1), not from
// 127.0.0.1, so that address counts as "this computer" too. Outside a container nothing changes. LAN clients keep their own address on Linux.
const gatewayIp = () => {
  try {
    if (!fs.existsSync('/.dockerenv') && !fs.existsSync('/run/.containerenv')) return '';
    // --network host: the container sees the HOST's interfaces and routes, so the "gateway" is the LAN router, not Docker. A browser on this
    // computer then arrives from 127.0.0.1 anyway, so trust no gateway. (A bridge-networked container never sees the host's bridge interfaces.)
    if (fs.readdirSync('/sys/class/net').some((i) => /^(docker\d|br-|virbr|podman|cni-podman|cni\d|lxcbr|lxdbr)/.test(i))) return '';
    for (const l of fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1)) {
      const c = l.trim().split(/\s+/);
      if (c[1] === '00000000' && c[2] && c[2] !== '00000000') return c[2].match(/../g).reverse().map((h) => parseInt(h, 16)).join('.'); // little-endian hex
    }
  } catch { /* no route table: only loopback counts */ }
  return '';
};
const GATEWAY = gatewayIp();
const isLocalClient = (a) => /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/.test(a) || (!!GATEWAY && (a === GATEWAY || a === `::ffff:${GATEWAY}`));
const refusal = (q) => { // why this request is not let in, or null
  if (ALL) return null;
  const origin = q.headers.origin;
  if (!LOCAL.test(q.headers.host || '') || (origin && !LOCAL.test(origin.replace(/^https?:\/\//, '')))) return 'forbidden origin';
  // Requests relayed by the frontend's proxy carry the real client in X-Forwarded-For: only a client on this machine may pass
  // (in Docker this keeps the bridge network / LAN out even when port 9898 is published on 0.0.0.0).
  const fwd = String(q.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  return fwd.some((a) => !isLocalClient(a)) ? 'forbidden client' : null;
};
app.use((q, res, next) => { const no = refusal(q); return no ? res.status(403).json({ error: no }) : next(); });
app.use(cors({ origin: ALL ? true : [/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/] }));
if (GATEWAY && !ALL) console.log(`Container: clients from the Docker gateway ${GATEWAY} count as this computer.`);
if (ALL) console.log('WARNING: SCENECLAW_ALLOW_ALL_ORIGINS is on: the editor API accepts any origin and any client, with no login.');

// Route plugins: every file in routes/ exports `mount` (path) and a default router factory; one that answers WebSockets under its path also
// exports `upgrade(req, socket, head)`. A new feature = a new file there; nothing else changes.
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'routes');
const upgrades = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  const mod = await import(`./routes/${f}`);
  app.use(mod.mount || '/', mod.default());
  if (mod.upgrade) upgrades.push([mod.mount, mod.upgrade]);
  console.log(`route plugin: ${f} -> ${mod.mount}`);
}

app.use((err, q, res, _n) => { logEvent('error', 'server', `${q.method} ${q.originalUrl}: ${err.stack || err.message}`); res.status(err.status || 500).json({ error: err.message }); });
const server = app.listen(config.port, config.host, () => console.log(`SceneClaw backend http://${config.host}:${config.port}  home=${config.home}`));
server.on('upgrade', (req, socket, head) => { // Express middleware does not see these: the same guard is applied here
  socket.on('error', () => {});
  const handler = upgrades.find(([mount]) => String(req.url || '').startsWith(`${mount}/`))?.[1];
  if (!handler || refusal(req)) return void socket.end(`HTTP/1.1 ${handler ? '403 Forbidden' : '404 Not Found'}\r\nConnection: close\r\n\r\n`);
  try { handler(req, socket, head); } catch (e) { logEvent('error', 'server', `upgrade ${req.url}: ${e.stack || e.message}`); socket.destroy(); }
});
applyRemoteConfig(); // "Accept remote rendering" (Settings): listens on 9988 when it is on
