// The Web Interface's live preview: the editor's own Remotion Player, served by the webhook listener (nothing is rendered, not even a draft).
//   GET /webapp/<project>/<node>/player/            the page (token in ?reverse_proxy=)
//   GET /webapp/<project>/<node>/player/player.js   its script, built from ./player/player.jsx with the esbuild that ships with Remotion (no build step)
//   GET /webapp/<project>/<node>/api/bundle         the project's composition (the editor's preview-bundle: scenes + manifest)
//   GET /webapp/<project>/<node>/media/<path>       the project's media for the scenes: the same files and the same type allow-list as the editor's /media
// The player talks to its own server only (plus Google Fonts, which scenes load); the page may evaluate scene code (script-src 'unsafe-eval'), which is why it has its own, separate policy.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { getEsbuild } from './compose.js';
import { previewBundle } from '../routes/preview.js';
import media from '../routes/static.js';
import { providerRoot } from './sfx.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(here, 'player', 'player.jsx');
const front = createRequire(path.resolve(here, '../../../frontend/package.json'));
const core = (p) => path.join(config.coreDir, 'node_modules', p);
const esm = (pkg, file = 'index.mjs') => core(`${pkg}/dist/esm/${file}`);

// one React for the player, Remotion and the scenes: Remotion (in core/) is pointed at the frontend's copy
const resolver = { name: 'sceneclaw-player', setup(b) {
  b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (a) => ({ path: front.resolve(a.path) }));
  const map = [[/^remotion$/, esm('remotion')], [/^remotion\/no-react$/, esm('remotion', 'no-react.mjs')], [/^@remotion\/player$/, esm('@remotion/player')], [/^@remotion\/transitions$/, esm('@remotion/transitions')]];
  for (const [re, to] of map) b.onResolve({ filter: re }, () => ({ path: to }));
  b.onResolve({ filter: /^@remotion\/transitions\/(fade|slide|wipe|flip|clock-wipe)$/ }, (a) => ({ path: core(`@remotion/transitions/dist/esm/${a.path.split('/').pop()}.mjs`) }));
} };

let built = null; // { at, code }
async function playerScript() {
  const esbuild = getEsbuild(); if (!esbuild) throw new Error('esbuild not found in core/node_modules');
  const at = fs.statSync(ENTRY).mtimeMs; if (built && built.at === at) return built.code;
  const r = await esbuild.build({ entryPoints: [ENTRY], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2020', jsx: 'automatic', minify: true, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' }, plugins: [resolver], loader: { '.mjs': 'js' } });
  built = { at, code: r.outputFiles[0].text }; return built.code;
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Preview</title>
<style>html,body,#root{margin:0;height:100%;background:#000;color:#e8e8ee;font:14px system-ui,sans-serif;overflow:hidden}.msg{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;text-align:center}.msg div{opacity:.8;max-width:640px;white-space:pre-wrap}.note{position:fixed;left:8px;bottom:8px;background:#400;padding:6px 10px;border-radius:8px;font-size:12px}</style></head>
<body><div id="root"><div class="msg">Loading the preview…</div></div><script src="player.js"></script></body></html>`;
export const PLAYER_CSP = "default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self' data: blob: https://fonts.gstatic.com; connect-src 'self' https://fonts.gstatic.com https://fonts.googleapis.com; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

export function mountPlayer(app, base, { auth, gate, wrap }) {
  const mediaRouter = media();
  app.get(`${base}/player`, (q, res, next) => (q.path.endsWith('/') ? next() : res.redirect(301, q.originalUrl.replace(/\/player(?=\?|$)/, '/player/'))));
  app.get(`${base}/player/`, auth, gate, (q, res) => { res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': PLAYER_CSP, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }); res.send(PAGE); });
  // application code only (no project data), so no token: the <script> tag cannot carry one
  app.get(`${base}/player/player.js`, wrap(async (q, res) => { res.set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.send(await playerScript()); }));
  const recent = new Map(); // project -> { at, p }: the chapters of the Live Nodes tab ask for the same bundle together, so it is built once per few seconds
  const bundleOf = (pid) => { const r = recent.get(pid); if (r && Date.now() - r.at < 4000) return r.p; const p = previewBundle(pid); recent.set(pid, { at: Date.now(), p }); p.catch(() => recent.delete(pid)); return p; };
  app.get(`${base}/api/bundle`, auth, gate, async (q, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await bundleOf(q.params.project)); } catch (e) { res.status(e.status || 500).json({ ok: false, error: e.message }); }
  });
  app.get(`${base}/media/*rest`, auth, gate, (q, res, next) => {
    let rest; try { rest = decodeURIComponent(String(q.params.rest instanceof Array ? q.params.rest.join('/') : q.params.rest)); } catch { return res.sendStatus(400); }
    if (rest.split('/').includes('..')) return res.sendStatus(400);
    const sfx = /^sfx\/([a-z0-9-]+)\/((?:[a-z0-9-]+\/)?[a-z0-9-]+\.(?:mp3|ogg))$/.exec(rest);
    if (sfx) { const root = providerRoot(sfx[1]); return root ? res.sendFile(path.join(root, sfx[2]), { dotfiles: 'deny' }, (e) => { if (e && !res.headersSent) res.sendStatus(404); }) : res.sendStatus(404); }
    q.url = rest.startsWith('global/') ? `/${rest}` : `/${q.params.project}/${rest}`; // only this project's files (and the shared global folder), like the editor's /media
    mediaRouter(q, res, () => res.sendStatus(404));
  });
}
