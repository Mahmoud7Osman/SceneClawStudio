import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { bootstrap } from './lib/storage.js';
import { logEvent, installProcessLogging } from './lib/log.js';

installProcessLogging();
bootstrap(); // creates ~/sceneflow-studio (+ global/, agents/) if missing

const app = express();
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
// Reject cross-site requests (CSRF) and DNS-rebinding: only local pages may drive this server.
app.use((q, res, next) => {
  const origin = q.headers.origin;
  if (!LOCAL.test(q.headers.host || '') || (origin && !LOCAL.test(origin.replace(/^https?:\/\//, '')))) return res.status(403).json({ error: 'forbidden origin' });
  next();
});
app.use(cors({ origin: [/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/] }));

// Route plugins: every file in routes/ exports `mount` (path) and a default router factory.
// A new feature = a new file there; nothing else changes.
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'routes');
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  const mod = await import(`./routes/${f}`);
  app.use(mod.mount || '/', mod.default());
  console.log(`route plugin: ${f} -> ${mod.mount}`);
}

app.use((err, q, res, _n) => { logEvent('error', 'server', `${q.method} ${q.originalUrl}: ${err.stack || err.message}`); res.status(err.status || 500).json({ error: err.message }); });
app.listen(config.port, config.host, () => console.log(`SceneFlow backend http://${config.host}:${config.port}  home=${config.home}`));
