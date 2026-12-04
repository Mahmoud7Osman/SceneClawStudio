// Remote render SERVER: lets other SceneClaw instances offload a render to this one.
// It listens on its own port (9988, Settings → Remote rendering) and only with the access token. A client uploads a ZIP of its project
// (+ render_settings.json); the project is unpacked into a hidden job project and rendered by the SAME render executor a local render uses;
// the client follows the events, then downloads a ZIP with the final file (and the node previews). Nothing here fires the project's
// webhooks / triggers: the CLIENT does that when the result is back, exactly like after a local render.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { config } from '../config.js';
import { projectDir, ASSET_KINDS } from './storage.js';
import { scaffoldRemotion } from './remotion-scaffold.js';
import { ensureDir, readJson, writeJson } from './fsx.js';
import { startRunFull, getRun, cancelRun } from './runs.js';
import { executors } from './executors/index.js';
import { extractZip, writeZip } from './zipio.js';
import { getRemoteConfig, REMOTE_PORT, REMOTE_MAX_BYTES } from './remoteconfig.js';
import { logEvent } from './log.js';

const MAX_UPLOAD = REMOTE_MAX_BYTES;
const KEEP_DONE_MS = 3600 * 1000; // a finished job's files wait this long for the client to download them
const KEEP_IDLE_MS = 15 * 60 * 1000; // a queued / running job whose client stopped asking (it polls every second) is dropped
const jobs = new Map(); // id -> { id, projectId, status: queued|running|done|failed|cancelled, runId?, error?, createdAt, ac }
let server = null; let lastError = ''; let tail = Promise.resolve(); let sweepTimer = null;

const tokenOk = (given) => { const t = getRemoteConfig().accept.token; if (!t || !given) return false; const a = crypto.createHash('sha256').update(String(given)).digest(); const b = crypto.createHash('sha256').update(t).digest(); return crypto.timingSafeEqual(a, b); };
const jobOf = (q, res) => { const j = jobs.get(q.params.id); if (!j) { res.status(404).json({ error: 'unknown job' }); return null; } j.seen = Date.now(); return j; };

async function runJob(job) {
  if (job.status === 'cancelled') return;
  const rs = readJson(path.join(projectDir(job.projectId), 'render_settings.json'), {}) || {};
  job.status = 'running';
  const { meta, done } = startRunFull(job.projectId, { kind: 'render', label: 'render', params: { export: rs.export, draft: !!rs.draft, remote: false } }, executors.render);
  job.runId = meta.id; job.ac.signal.addEventListener('abort', () => cancelRun(meta.id));
  const end = await done;
  job.status = end.status === 'done' ? 'done' : end.status === 'cancelled' ? 'cancelled' : 'failed'; job.error = end.error; job.result = end;
}

function cleanup(id) { const j = jobs.get(id); if (j) { j.ac.abort(); jobs.delete(id); } try { fs.rmSync(projectDir(id), { recursive: true, force: true }); } catch { /* already gone */ } }
export function sweepRemoteJobs({ all = false } = {}) { // leftovers of an earlier run of the server (jobs live in memory) and old finished jobs
  try {
    for (const d of fs.readdirSync(config.home, { withFileTypes: true })) {
      if (!d.isDirectory() || !d.name.startsWith('zz-remote-')) continue;
      const p = path.join(config.home, d.name); const j = jobs.get(d.name);
      if (j && !all && Date.now() - (j.seen || j.createdAt) < (['queued', 'running'].includes(j.status) ? KEEP_IDLE_MS : KEEP_DONE_MS)) continue;
      if (j) { j.ac.abort(); jobs.delete(d.name); }
      fs.rmSync(p, { recursive: true, force: true });
    }
  } catch { /* home missing */ }
}

function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api/remote', (q, res, next) => { const h = String(q.headers.authorization || ''); if (tokenOk(h.replace(/^Bearer\s+/i, ''))) return next(); logEvent('warn', 'remote', `remote render: rejected a request from ${q.socket.remoteAddress} (bad or missing token)`); res.status(401).json({ error: 'wrong access token' }); });
  app.get('/api/remote/ping', (q, res) => res.json({ ok: true, app: 'sceneclaw', host: os.hostname(), platform: process.platform, jobs: [...jobs.values()].filter((j) => ['queued', 'running'].includes(j.status)).length }));

  // Upload: the body IS the zip. Query: ?name=<client project name>
  app.post('/api/remote/jobs', (q, res) => {
    const id = `zz-remote-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`; const zip = path.join(os.tmpdir(), `${id}.zip`);
    const len = Number(q.headers['content-length'] || 0);
    if (len > MAX_UPLOAD) return res.status(413).json({ error: 'the project is over 10 GB' });
    const out = fs.createWriteStream(zip); let n = 0; let failed = false;
    const fail = (code, error) => { if (failed) return; failed = true; out.destroy(); fs.rmSync(zip, { force: true }); if (!res.headersSent) res.status(code).json({ error }); };
    q.on('data', (c) => { n += c.length; if (n > MAX_UPLOAD) { fail(413, 'the upload is over 10 GB'); q.destroy(); } });
    q.on('error', () => fail(400, 'upload interrupted')); q.on('aborted', () => fail(400, 'upload interrupted'));
    // the disk filling up (ENOSPC) or any other write error: answer, and let the rest of the upload drain so the client reads the answer
    out.on('error', (e) => { q.unpipe(out); q.resume(); logEvent('error', 'remote', `remote render upload could not be saved: ${e.message}`); fail(e.code === 'ENOSPC' ? 507 : 500, e.code === 'ENOSPC' ? 'this render server is out of disk space' : `could not save the upload: ${e.message}`); });
    q.pipe(out);
    out.on('finish', async () => {
      if (failed) return;
      const dir = projectDir(id);
      try {
        ensureDir(dir); await extractZip(zip, dir, { maxBytes: 4 * MAX_UPLOAD }); fs.rmSync(zip, { force: true });
        const pj = readJson(path.join(dir, 'project.json')); if (!pj?.nodes) throw new Error('the zip has no project.json');
        const rs = readJson(path.join(dir, 'render_settings.json'), {}) || {};
        const settings = { ...(pj.settings || {}) }; delete settings.hardware; // GPU flags describe the CLIENT's machine: this server uses its own defaults
        if (rs.render) settings.render = { ...(rs.render || {}) }; if (settings.render) delete settings.render.concurrency;
        if (settings.export) settings.export = { ...settings.export, remote: false };
        writeJson(path.join(dir, 'project.json'), { ...pj, id, name: `remote job · ${pj.name || ''}`, settings, remoteJob: true });
        ASSET_KINDS.forEach((k) => ensureDir(path.join(dir, k)));
        if (fs.existsSync(path.join(dir, 'global'))) { ensureDir(path.join(dir, 'public')); fs.renameSync(path.join(dir, 'global'), path.join(dir, 'public', 'global')); } // the client's Global files that the project uses: a real folder, not a link to THIS server's Global
        scaffoldRemotion(dir, id);
        const job = { id, projectId: id, status: 'queued', createdAt: Date.now(), seen: Date.now(), ac: new AbortController(), name: String(q.query.name || pj.name || '') };
        jobs.set(id, job);
        tail = tail.then(() => runJob(job)).catch((e) => { job.status = 'failed'; job.error = e.message; });
        logEvent('info', 'remote', `remote render: job ${id} accepted from ${q.socket.remoteAddress} (${job.name})`);
        res.json({ id });
      } catch (e) { fs.rmSync(zip, { force: true }); fs.rmSync(dir, { recursive: true, force: true }); logEvent('error', 'remote', `remote render upload failed: ${e.message}`); if (!res.headersSent) res.status(400).json({ error: `could not unpack the project: ${e.message}` }); }
    });
  });

  app.get('/api/remote/jobs/:id', (q, res) => {
    const j = jobOf(q, res); if (!j) return; const run = j.runId ? getRun(j.projectId, j.runId) : null;
    res.json({ id: j.id, status: j.status, error: j.error, progress: run?.progress, label: run?.progressLabel, queued: j.status === 'queued' ? [...jobs.values()].filter((x) => x.status === 'queued' && x.createdAt <= j.createdAt).length : 0 });
  });
  // Events of the render run (seq > after): { events, status, error }. The client replays them into its own run.
  app.get('/api/remote/jobs/:id/events', (q, res) => {
    const j = jobOf(q, res); if (!j) return; const after = Number(q.query.after ?? -1); let events = [];
    if (j.runId) { try { events = fs.readFileSync(path.join(projectDir(j.projectId), '.runs', `${j.runId}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.seq > after); } catch { /* not written yet */ } }
    res.json({ events, status: j.status, error: j.error, queued: j.status === 'queued' });
  });
  app.post('/api/remote/jobs/:id/cancel', (q, res) => { const j = jobOf(q, res); if (!j) return; if (['queued', 'running'].includes(j.status)) { j.status = j.status === 'queued' ? 'cancelled' : j.status; j.ac.abort(); } res.json({ ok: true }); });
  // Result: a zip with the output file(s) at their project-relative paths + result.json (the run's result object).
  app.get('/api/remote/jobs/:id/result', async (q, res) => {
    const j = jobOf(q, res); if (!j) return; if (j.status !== 'done') return res.status(409).json({ error: `the job is ${j.status}` });
    const dir = projectDir(j.projectId); const r = j.result || {}; const rels = [r.output, r.master, ...(r.previews || []).map((n) => `outputs/previews/${path.basename(n)}.mp4`)].filter(Boolean);
    const info = path.join(dir, '.result.json'); writeJson(info, { output: r.output, master: r.master, previews: r.previews || [], bytes: r.bytes, masterBytes: r.masterBytes, format: r.format, quality: r.quality, width: r.width, height: r.height, fps: r.fps, draft: !!r.draft });
    const zip = path.join(os.tmpdir(), `${j.id}-result.zip`);
    try {
      const entries = rels.filter((rel) => fs.existsSync(path.join(dir, rel))).map((rel) => ({ name: rel, file: path.join(dir, rel), size: fs.statSync(path.join(dir, rel)).size })); entries.push({ name: 'result.json', file: info, size: 0 });
      await writeZip(zip, entries);
      res.set({ 'Content-Type': 'application/zip', 'Content-Length': fs.statSync(zip).size });
      fs.createReadStream(zip).pipe(res).on('close', () => fs.rmSync(zip, { force: true }));
    } catch (e) { fs.rmSync(zip, { force: true }); res.status(500).json({ error: e.message }); }
  });
  app.delete('/api/remote/jobs/:id', (q, res) => { if (jobs.has(q.params.id)) cleanup(q.params.id); res.json({ ok: true }); });
  app.use((err, q, res, _n) => { logEvent('error', 'remote', `${q.method} ${q.originalUrl}: ${err.message}`); res.status(err.status || 500).json({ error: err.message }); });
  return app;
}

// Start / stop the listener to match Settings → Remote rendering. Safe to call any time.
export function remoteStatus() { return { listening: !!server?.listening, port: REMOTE_PORT, error: lastError }; }
export function applyRemoteConfig() {
  const want = getRemoteConfig().accept.enabled;
  lastError = ''; if (!want) { if (server) { const s = server; server = null; s.close(); s.closeAllConnections?.(); for (const id of [...jobs.keys()]) cleanup(id); } return remoteStatus(); }
  if (server) return remoteStatus();
  sweepRemoteJobs({ all: true });
  const s = http.createServer(buildApp()); s.requestTimeout = 0; s.headersTimeout = 60000; server = s; // uploads of a big project take a while
  s.on('error', (e) => { lastError = e.code === 'EADDRINUSE' ? `port ${REMOTE_PORT} is already in use` : e.message; if (server === s) server = null; logEvent('error', 'remote', `remote render server: ${lastError}`); });
  s.listen(REMOTE_PORT, '0.0.0.0', () => logEvent('info', 'remote', `remote render server listening on 0.0.0.0:${REMOTE_PORT}`));
  if (!sweepTimer) { sweepTimer = setInterval(() => sweepRemoteJobs(), 5 * 60 * 1000); sweepTimer.unref(); } // one timer, however often the server is switched on
  return remoteStatus();
}
