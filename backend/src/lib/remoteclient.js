// Remote render CLIENT: runs inside the normal "render" run (executors/render.js) when "Remote Rendering" is on.
// The run is the SAME run a local render makes (same kind, scope, draft, meta fields, output file in this project's outputs/, node previews,
// `file` events and the same final result object), so everything that follows a finished render (Finish node ports → Outgoing Webhooks,
// $$placeholders$$, downloads, history) behaves exactly as after a local render. Only the pixels are made elsewhere.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { projectDir } from './storage.js';
import { config } from '../config.js';
import { inDir, ensureDir, readJson } from './fsx.js';
import { writeZip, extractZip, safeEntry } from './zipio.js';
import { getRenderPrefs } from './renderprefs.js';
import { getRemoteConfig, normalizeServerUrl, REMOTE_MAX_BYTES } from './remoteconfig.js';

const SKIP_TOP = new Set(['node_modules', '.runs', 'outputs', 'public', 'out']);
const SKIP_FILE = /(\.part|\.tmp|\.tmp\.mp4|\.before-attachment-nodes|\.DS_Store)$/i;

// Everything the render needs: project.json, media, transcripts, assets, examples, cache, generated scenes (+ the Global files they use).
export function projectEntries(projectId) {
  const root = projectDir(projectId); const out = []; const seen = new Set();
  const add = (name, file) => { if (!seen.has(name)) { seen.add(name); out.push({ name, file, size: fs.statSync(file).size }); } };
  const walk = (rel) => {
    for (const d of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name; const abs = path.join(root, r);
      if (!rel && (SKIP_TOP.has(d.name) || d.name.startsWith('.'))) continue;
      if (d.name.startsWith('.') && !d.isDirectory() && SKIP_FILE.test(d.name)) continue;
      if (SKIP_FILE.test(d.name)) continue;
      let isDir = d.isDirectory(); let isFile = d.isFile();
      if (d.isSymbolicLink()) { try { const st = fs.statSync(abs); isFile = st.isFile(); isDir = false; } catch { continue; } } // a linked file is sent, a linked folder is not followed
      if (isDir) { if (r === 'src' || r.startsWith('src/')) { if (r === 'src' || r === 'src/scenes' || r.startsWith('src/scenes/')) walk(r); continue; } walk(r); } else if (isFile && !(rel === '' && ['package.json', 'tsconfig.json', 'remotion.config.ts'].includes(d.name))) { if (r.startsWith('src/') && !r.startsWith('src/scenes/')) continue; add(r, abs); }
    }
  };
  walk('');
  // Global files (Settings / Files → Global) that the project points at: "global/..." in project.json or in a generated scene
  const text = [fs.readFileSync(path.join(root, 'project.json'), 'utf8')];
  for (const e of out) if ((e.name.startsWith('src/scenes/') && /\.(tsx?|jsx?)$/.test(e.name)) || /^hyperframes\/[^/]+\.html$/.test(e.name)) text.push(fs.readFileSync(e.file, 'utf8')); // Hyperframe compositions reach Global files as assets/global/…
  for (const m of new Set(text.join('\n').match(/global\/[^"'`\s)\]}>,;\\]+/g) || [])) {
    const rel = m.slice(7).replace(/[.:]+$/, ''); let f; try { f = inDir(config.globalDir, decodeURIComponent(rel)); } catch { continue; }
    try { if (fs.statSync(f).isFile()) add(`global/${decodeURIComponent(rel)}`, f); } catch { /* not a file here */ }
  }
  return out;
}

// ---- HTTP -------------------------------------------------------------------------------------------------------------------
// timeoutMs: how long the connection may stay silent before the call fails (0 = never: the upload, whose answer comes after the server unpacks)
function call(base, route, { method = 'GET', token, file, onProgress, signal, stream = false, query, timeoutMs = 60000 } = {}) {
  return new Promise((resolve0, reject0) => {
    let onAbort = null; const off = () => { if (onAbort) signal?.removeEventListener('abort', onAbort); onAbort = null; }; // one listener per call, removed when it ends
    const resolve = (v) => { if (!stream) off(); resolve0(v); }; const reject = (e) => { off(); reject0(e); };
    const u = new URL(route + (query ? `?${new URLSearchParams(query)}` : ''), base); const lib = u.protocol === 'https:' ? https : http;
    const headers = { Authorization: `Bearer ${token}` }; let size = 0;
    if (file) { size = fs.statSync(file).size; headers['Content-Type'] = 'application/zip'; headers['Content-Length'] = size; }
    const r = lib.request(u, { method, headers }, (res) => {
      if (stream) { res.on('close', off); return resolve(res); } // a cancel must still stop the download that follows
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8'); let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { /* not json */ }
        if (res.statusCode >= 400) return reject(new Error(body?.error || `the server answered ${res.statusCode}${raw ? `: ${raw.slice(0, 120)}` : ''}`));
        resolve(body);
      });
    });
    r.on('error', (e) => reject(new Error(e.code === 'ECONNREFUSED' ? `nothing is listening at ${base} (is "Accept remote rendering" on there?)` : e.code === 'ENOTFOUND' ? `cannot find ${u.hostname}` : e.code === 'ETIMEDOUT' ? `${u.hostname} did not answer` : e.message)));
    r.setTimeout(timeoutMs, () => r.destroy(new Error(`${u.hostname} stopped answering (nothing for ${Math.round(timeoutMs / 1000)}s)`)));
    if (signal) { if (signal.aborted) { r.destroy(new Error('cancelled')); } else { onAbort = () => r.destroy(new Error('cancelled')); signal.addEventListener('abort', onAbort, { once: true }); } }
    if (file) { let sent = 0; const s = fs.createReadStream(file); s.on('data', (c) => { sent += c.length; onProgress?.(sent, size); }); s.on('error', reject); s.pipe(r); } else r.end();
  });
}
const sleep = (ms, signal) => new Promise((res) => { const stop = () => { clearTimeout(t); res(); }; const t = setTimeout(() => { signal?.removeEventListener('abort', stop); res(); }, ms); signal?.addEventListener('abort', stop, { once: true }); });

export async function testServer(rawUrl, token) {
  const base = normalizeServerUrl(rawUrl); const j = await call(base, '/api/remote/ping', { token });
  return { url: base, host: j.host, platform: j.platform, busy: j.jobs };
}

// ---- the render --------------------------------------------------------------------------------------------------------------
// ctx: { projectId, meta, params, emit, signal }, plus what render() already worked out. Returns the same object a local render returns.
export async function remoteRender({ projectId, meta, params, emit, signal }) {
  const cfg = getRemoteConfig().client; const base = normalizeServerUrl(cfg.url); const token = cfg.token; const host = new URL(base).host;
  const cwd = projectDir(projectId); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sceneclaw-remote-')); const zip = path.join(tmp, 'project.zip');
  meta.remote = host; let jobId = null;
  const cancelRemote = async () => { if (jobId) { try { await call(base, `/api/remote/jobs/${jobId}/cancel`, { method: 'POST', token }); await call(base, `/api/remote/jobs/${jobId}`, { method: 'DELETE', token }); } catch { /* best effort */ } } };
  try {
    emit({ type: 'log', text: `Remote render: ${host}` });
    emit({ type: 'phase', phase: 'packing' });
    const entries = projectEntries(projectId); const raw = entries.reduce((a, e) => a + e.size, 0);
    if (raw > REMOTE_MAX_BYTES * 1.5) throw new Error(`The project's files add up to ${(raw / 2 ** 30).toFixed(1)} GB: more than the ${REMOTE_MAX_BYTES / 2 ** 30} GB a remote render accepts.`); const proj = JSON.parse(fs.readFileSync(path.join(cwd, 'project.json'), 'utf8'));
    const projectFps = readJson(path.join(projectDir(projectId), 'project.json'), {})?.settings?.render?.fps; // this project's own frame rate wins over the app-wide one
    const rsFile = path.join(tmp, 'render_settings.json');
    fs.writeFileSync(rsFile, JSON.stringify({ version: 1, source: os.hostname(), createdAt: new Date().toISOString(), draft: !!params.draft, export: params.export || null, render: { ...(getRenderPrefs().render || {}), ...(Number.isFinite(+projectFps) && projectFps !== null && projectFps !== '' ? { fps: +projectFps || null } : {}) } }, null, 2));
    entries.push({ name: 'render_settings.json', file: rsFile, size: fs.statSync(rsFile).size });
    const z = await writeZip(zip, entries, { signal, onProgress: () => {} });
    if (z.bytes > REMOTE_MAX_BYTES) throw new Error(`The packed project is ${(z.bytes / 2 ** 30).toFixed(1)} GB: more than the ${REMOTE_MAX_BYTES / 2 ** 30} GB a remote render accepts.`);
    emit({ type: 'log', text: `Packed ${z.files} files, ${(z.bytes / 1048576).toFixed(1)} MB (project, media, assets, render_settings.json)` });

    emit({ type: 'phase', phase: 'uploading' }); let last = 0;
    const job = await call(base, '/api/remote/jobs', { method: 'POST', token, file: zip, signal, timeoutMs: 0, query: { name: proj.name || projectId },
      onProgress: (s, t) => { const now = Date.now(); if (now - last > 400 || s === t) { last = now; emit({ type: 'progress', value: 0.1 * s / t, label: `Uploading ${(s / 1048576).toFixed(0)}/${(t / 1048576).toFixed(0)} MB` }); } } });
    jobId = job.id; fs.rmSync(zip, { force: true });
    emit({ type: 'log', text: `Uploaded. The server unpacked it and queued job ${jobId}.` });

    // follow the remote run: its logs / phases / progress become this run's
    let after = -1; let status = 'queued'; let error; let queuedShown = false; let misses = 0;
    emit({ type: 'phase', phase: 'rendering' });
    while (!['done', 'failed', 'cancelled'].includes(status)) {
      if (signal.aborted) throw new Error('cancelled');
      // a poll that gets no answer within 20 s counts as a miss; three in a row (about a minute) means the server is gone
      let r; try { r = await call(base, `/api/remote/jobs/${jobId}/events`, { token, query: { after }, signal, timeoutMs: 20000 }); misses = 0; } catch (e) { if (signal.aborted) throw new Error('cancelled'); if (/unknown job|wrong access token/.test(e.message) || ++misses >= 3) throw new Error(`lost contact with ${host}: ${e.message}`); await sleep(2000, signal); continue; }
      if (r.queued && !queuedShown) { queuedShown = true; emit({ type: 'log', text: 'Waiting: the server is rendering another job first.' }); }
      for (const e of r.events) {
        after = Math.max(after, e.seq);
        if (e.type === 'log') emit({ type: 'log', text: e.text });
        else if (e.type === 'progress') emit({ type: 'progress', value: 0.1 + 0.8 * e.value, label: e.label });
        else if (e.type === 'phase' && e.phase !== 'preparing') emit({ type: 'phase', phase: e.phase });
      }
      status = r.status; error = r.error;
      if (!['done', 'failed', 'cancelled'].includes(status)) await sleep(1000, signal);
    }
    if (status === 'cancelled') throw new Error('cancelled');
    if (status === 'failed') throw new Error(`The render failed on ${host}: ${error || 'unknown error'}`);

    emit({ type: 'phase', phase: 'downloading' });
    const res = await call(base, `/api/remote/jobs/${jobId}/result`, { token, stream: true, signal, timeoutMs: 120000 });
    if (res.statusCode !== 200) throw new Error(`could not download the result (${res.statusCode})`);
    const total = Number(res.headers['content-length'] || 0); let got = 0; const rzip = path.join(tmp, 'result.zip'); const w = fs.createWriteStream(rzip);
    res.on('data', (c) => { got += c.length; if (total) emit({ type: 'progress', value: 0.9 + 0.1 * got / total, label: `Downloading ${(got / 1048576).toFixed(0)}/${(total / 1048576).toFixed(0)} MB` }); });
    await new Promise((ok, bad) => { res.pipe(w); w.on('finish', ok); w.on('error', bad); res.on('error', bad); res.on('aborted', () => bad(new Error('the download was interrupted'))); });
    const dir = path.join(tmp, 'result'); await extractZip(rzip, dir, { signal });
    const info = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'));

    // Bring the files home under the names a local render uses: outputs/render-<this run>.<ext>, outputs/previews/<node>.mp4
    ensureDir(path.join(cwd, 'outputs/previews'));
    // the names come from the server: only files it put in the result zip under outputs/ are taken (never a path elsewhere on this machine)
    const bring = (from, to) => { const rel = safeEntry(String(from || '')); if (!rel || !rel.startsWith('outputs/')) throw new Error(`the server named an unexpected result file (${String(from).slice(0, 80)})`); const f = inDir(dir, rel); if (!fs.lstatSync(f).isFile()) throw new Error(`the result file ${rel} is missing`); fs.copyFileSync(f, path.join(cwd, to)); };
    const ext = path.extname(info.output || '.mp4') || '.mp4'; const output = `outputs/render-${meta.id}${ext}`; bring(info.output, output);
    emit({ type: 'file', path: output, action: 'Render' });
    const out = { output, previews: [], bytes: fs.statSync(path.join(cwd, output)).size };
    for (const n of info.previews || []) { const rel = `outputs/previews/${path.basename(n)}.mp4`; if (fs.existsSync(path.join(dir, rel))) { bring(rel, rel); out.previews.push(n); } }
    emit({ type: 'log', text: `Sliced ${out.previews.length} node previews` });
    if (info.masterBytes) out.masterBytes = info.masterBytes;
    if (info.master) { const m = `outputs/render-${meta.id}.master${path.extname(info.master) || '.mp4'}`; bring(info.master, m); emit({ type: 'file', path: m, action: 'Master' }); out.master = m; }
    emit({ type: 'log', text: `Final file: ${(out.bytes / 1048576).toFixed(1)} MB, rendered on ${host}` });
    await cancelRemote(); jobId = null; // done: the server may delete the job's files
    return out;
  } catch (e) { if (signal.aborted || e.message === 'cancelled') { await cancelRemote(); throw new Error('cancelled'); } throw e; }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); if (jobId) await call(base, `/api/remote/jobs/${jobId}`, { method: 'DELETE', token }).catch(() => {}); }
}
