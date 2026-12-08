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
app.use((q, res, next) => {
  if (ALL) return next();
  const origin = q.headers.origin;
  if (!LOCAL.test(q.headers.host || '') || (origin && !LOCAL.test(origin.replace(/^https?:\/\//, '')))) return res.status(403).json({ error: 'forbidden origin' });
  // Requests relayed by the frontend's proxy carry the real client in X-Forwarded-For: only a client on this machine may pass
  // (in Docker this keeps the bridge network / LAN out even when port 9898 is published on 0.0.0.0).
  const fwd = String(q.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (fwd.some((a) => !/^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/.test(a))) return res.status(403).json({ error: 'forbidden client' });
  next();
});
app.use(cors({ origin: ALL ? true : [/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/] }));
if (ALL) console.log('WARNING: SCENECLAW_ALLOW_ALL_ORIGINS is on: the editor API accepts any origin and any client, with no login.');

// Route plugins: every file in routes/ exports `mount` (path) and a default router factory.
// A new feature = a new file there; nothing else changes.
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'routes');
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  const mod = await import(`./routes/${f}`);
  app.use(mod.mount || '/', mod.default());
  console.log(`route plugin: ${f} -> ${mod.mount}`);
}

app.use((err, q, res, _n) => { logEvent('error', 'server', `${q.method} ${q.originalUrl}: ${err.stack || err.message}`); res.status(err.status || 500).json({ error: err.message }); });
app.listen(config.port, config.host, () => console.log(`SceneClaw backend http://${config.host}:${config.port}  home=${config.home}`));
applyRemoteConfig(); // "Accept remote rendering" (Settings): listens on 9988 when it is on
