// A "run" is one unit of background work (an agent invocation, a render, a tool). Runs are independent of
// HTTP connections: they append events to <project>/.runs/<id>.jsonl, and any number of clients can follow them.
// New kinds of work = register an executor in lib/executors/. This file never changes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { projectDir } from './storage.js';
import { ensureDir, readJson, writeJson } from './fsx.js';
import { logEvent } from './log.js';

let registry = {};
const endHooks = []; export const onRunEnd = (fn) => endHooks.push(fn); // called with the final meta of every run (the flow engine listens here)
const interruptHooks = []; export const onRunInterrupted = (fn) => interruptHooks.push(fn); // called once with the meta of a run the server lost (restart mid-run)
export const registerExecutors = (m) => { registry = m; };
const live = new Map(); // runId -> { emitter, ac, seq }
const dir = (pid) => path.join(projectDir(pid), '.runs');
const metaFile = (pid, id) => path.join(dir(pid), `${path.basename(id)}.json`);
const logFile = (pid, id) => path.join(dir(pid), `${path.basename(id)}.jsonl`);

const exists = (pid) => fs.existsSync(path.join(projectDir(pid), 'project.json'));
function launch(projectId, { kind, agent, model, node, label, params, parent }, executor) {
  if (!exists(projectId)) throw Object.assign(new Error('Project not found'), { status: 404 });
  ensureDir(dir(projectId));
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const meta = { id, projectId, kind, agent, model, node, label, ...(parent ? { parent } : {}), status: 'running', startedAt: Date.now(), files: [] };
  writeJson(metaFile(projectId, id), meta);
  const ctx = { emitter: new EventEmitter(), ac: new AbortController(), seq: 0, meta };
  let resolveDone; const done = new Promise((r) => { resolveDone = r; });
  ctx.emitter.setMaxListeners(50);
  live.set(id, ctx);

  const emit = (ev) => {
    const e = { seq: ctx.seq++, ts: Date.now(), ...ev };
    const gone = !fs.existsSync(dir(projectId)); // the project was deleted under a run (e.g. a waiting Delay): never recreate its folder
    if (!gone) fs.appendFileSync(logFile(projectId, id), JSON.stringify(e) + '\n');
    ctx.emitter.emit('event', e);
    if (gone) return;
    if (ev.type === 'file' && !meta.files.includes(ev.path)) { meta.files.push(ev.path); writeJson(metaFile(projectId, id), meta); }
    if (ev.type === 'progress') { meta.progress = ev.value; if (ev.label) meta.progressLabel = ev.label; }
    if (ev.type === 'usage') { // per-run totals (a run can call claude more than once, e.g. a repair round)
      meta.costUsd = (meta.costUsd || 0) + (ev.costUsd || 0);
      if (ev.tokens) { const t = meta.tokens ||= { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }; for (const k of Object.keys(t)) t[k] += ev.tokens[k] || 0; }
      writeJson(metaFile(projectId, id), meta);
    }
  };
  let finished = false;
  const finish = (status, extra = {}) => {
    if (finished) return; finished = true;
    Object.assign(meta, { status, endedAt: Date.now() }, extra);
    if (status === 'done' && meta.progress != null) meta.progress = 1; // a finished run is complete, whatever its estimate stopped at (pipelines cap theirs at 99%)
    // Persisting can fail (e.g. disk full mid-render); the run must still leave the live set and resolve `done`,
    // or it would look "running" forever and block delete/cleanup/move until a restart.
    try {
      if (fs.existsSync(dir(projectId))) writeJson(metaFile(projectId, id), meta);
      emit({ type: 'end', status, ...extra });
      if (status === 'failed') logEvent('error', 'run', `${kind}${agent ? `/${agent}` : ''} run ${id} failed: ${extra.error || ''}`, { project: projectId, data: { run: id, node } });
    } catch (e) {
      try { logEvent('error', 'run', `run ${id}: could not record its end (${status}): ${e.message}`, { project: projectId, data: { run: id, node } }); } catch { /* nothing left to do */ }
    } finally {
      try { ctx.emitter.emit('end'); } catch { /* a follower's onClose threw: ignore */ }
      live.delete(id);
      if ((kind === 'delay' || kind === 'compare' || kind === 'arithmetic' || kind === 'randomnumber' || kind === 'setvalue' || kind === 'strtransform' || kind === 'fishhealth' || kind === 'strsplit') && status === 'done') setTimeout(() => { for (const f of [metaFile(projectId, id), logFile(projectId, id)]) fs.rmSync(f, { force: true }); }, 2000).unref(); // a loop makes one per cycle: do not keep them
      for (const h of endHooks) { try { Promise.resolve(h({ ...meta })).catch((e) => logEvent('error', 'engine', `end hook: ${e.stack || e.message}`)); } catch (e) { logEvent('error', 'engine', `end hook: ${e.message}`); } }
      resolveDone({ ...meta });
    }
  };

  emit({ type: 'phase', phase: 'preparing' });
  Promise.resolve()
    .then(() => executor({
      projectId, meta, params, emit, signal: ctx.ac.signal,
      // run a sub-run to completion (cancelled together with this run); returns its final meta
      child: async ({ onProgress, ...spec }) => { // onProgress(event): the child's progress events (value 0..1, label), for a parent that aggregates them
        if (ctx.ac.signal.aborted) throw new Error('cancelled'); // an abort listener added now would never fire: the child would run on
        const c = launch(projectId, { ...spec, parent: id, label: spec.label || spec.kind }, registry[spec.kind]);
        const stop = () => cancelRun(c.meta.id); ctx.ac.signal.addEventListener('abort', stop);
        // Mirror the child's live activity into this run, so a terminal following the parent (e.g. a pipeline started
        // by "Suggest changes") shows what the agent is doing instead of sitting silent until the child ends.
        const sub = c.meta.label && c.meta.label !== spec.kind ? c.meta.label : (spec.agent || spec.kind);
        const forward = (e) => {
          if (e.type === 'progress') onProgress?.(e);
          // nested sub-runs keep their own tag under this one's (e.g. "Whole-video change › Remotion Agent · Intro"), so parallel agents stay apart
          else if (['text', 'tool', 'tool_result', 'log'].includes(e.type) && !e.final) emit({ ...stripSeq(e), sub: e.sub ? `${sub} › ${e.sub}` : sub });
          else if (e.type === 'phase' && e.phase !== 'preparing') emit({ type: 'phase', phase: e.phase, sub: e.sub ? `${sub} › ${e.sub}` : sub });
        };
        const cctx = live.get(c.meta.id); cctx?.emitter.on('event', forward);
        try { return await c.done; } finally { cctx?.emitter.off('event', forward); ctx.ac.signal.removeEventListener('abort', stop); }
      },
    }))
    .then((result) => finish(ctx.ac.signal.aborted ? 'cancelled' : 'done', result || {})) // cancelled while its last step ran: it was not wanted any more
    .catch((e) => finish(ctx.ac.signal.aborted ? 'cancelled' : 'failed', { error: ctx.ac.signal.aborted ? undefined : e.message }))
    .catch(() => {});
  return { meta, done };
}
const stripSeq = ({ seq, ts, ...e }) => e;
export const startRun =(projectId, spec, executor) => launch(projectId, spec, executor).meta;
export const startRunFull = (projectId, spec, executor) => launch(projectId, spec, executor); // { meta, done }: done resolves with the final meta

export function listRuns(projectId, filter = {}) {
  if (!fs.existsSync(dir(projectId))) return [];
  return fs.readdirSync(dir(projectId)).filter((f) => f.endsWith('.json')).map((f) => {
    const m = readJson(path.join(dir(projectId), f));
    const l = m && live.get(m.id); if (l) return { ...l.meta }; // in-memory meta carries live progress
    return orphaned(projectId, path.join(dir(projectId), f), m);
  }).filter((m) => m && Object.entries(filter).every(([k, v]) => !v || m[k] === v)).sort((a, b) => b.startedAt - a.startedAt);
}
// A run saved as "running" with no live process: the server restarted mid-run. Marked (once) as interrupted, by both the list and getRun.
function orphaned(projectId, file, m) {
  if (m?.status === 'running' && !live.has(m.id)) {
    m.status = 'interrupted'; writeJson(file, m);
    for (const h of interruptHooks) { try { h({ ...m }); } catch (e) { logEvent('error', 'run', `interrupted hook: ${e.message}`, { project: projectId }); } }
  }
  return m;
}
// READ-ONLY list for pages that keep asking (the Progress Graph): it never writes (a run the server lost while it ran is reported as interrupted,
// its file is left as it is), and the files are read again only when the folder changed (a run's file is always replaced, which changes the folder).
const peeked = new Map(); // project -> { key, list }
export function peekRuns(projectId) {
  let key; try { const st = fs.statSync(dir(projectId)); key = `${st.mtimeMs}:${st.size}`; } catch { return []; }
  let c = peeked.get(projectId);
  if (!c || c.key !== key) {
    const list = []; for (const f of fs.readdirSync(dir(projectId))) if (f.endsWith('.json')) { const m = readJson(path.join(dir(projectId), f)); if (m?.id) list.push(m); }
    c = { key, list }; peeked.set(projectId, c); if (peeked.size > 40) peeked.delete(peeked.keys().next().value);
  }
  return c.list.map((m) => { const l = live.get(m.id); return l ? { ...l.meta } : m.status === 'running' ? { ...m, status: 'interrupted' } : m; }).sort((a, b) => b.startedAt - a.startedAt);
}
export const getRun = (pid, id) => (live.has(id) ? { ...live.get(id).meta } : orphaned(pid, metaFile(pid, id), readJson(metaFile(pid, id))));
export const isLive = (id) => live.has(id); // (Progress Graph: a traced "running" step whose run is gone)
export const hasLiveRuns = (pid) => [...live.values()].some((c) => c.meta.projectId === pid && c.meta.kind !== 'delay'); // (a Comparison is instant) // a waiting Delay (maybe forever, in a loop) does not use the project's files
export const cancelRun = (id) => { const c = live.get(id); if (c) c.ac.abort(); return !!c; };
// Cancel every live run of a project (deleting the project: a waiting Delay would otherwise keep writing into it).
export const cancelProjectRuns = (pid) => { for (const c of live.values()) if (c.meta.projectId === pid) c.ac.abort(); };

// A promise that rejects with 'cancelled' as soon as `signal` aborts (also when it is aborted already).
export function abortable(p, signal) {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(new Error('cancelled'));
  let off = () => {};
  const stop = new Promise((_, reject) => { const on = () => reject(new Error('cancelled')); signal.addEventListener('abort', on, { once: true }); off = () => signal.removeEventListener('abort', on); });
  return Promise.race([p, stop]).finally(off);
}
// In-process lock per key (e.g. one scene file): waits for the previous holder; a cancel while waiting gives up the turn. Returns unlock().
const keyLocks = new Map();
export async function acquireLock(key, { signal, emit } = {}) {
  const prev = keyLocks.get(key);
  let release; const mine = new Promise((r) => { release = r; });
  const tail = (prev || Promise.resolve()).then(() => mine);
  keyLocks.set(key, tail);
  const unlock = () => { release(); if (keyLocks.get(key) === tail) keyLocks.delete(key); };
  try {
    if (prev) { emit?.({ type: 'phase', phase: 'queued' }); emit?.({ type: 'log', text: 'Waiting for another run on the same scene to finish…' }); await abortable(prev, signal); }
    if (signal?.aborted) throw new Error('cancelled');
  } catch (e) { unlock(); throw e; }
  return unlock;
}

// Replay stored events (seq > after) and then stream live ones until the run ends.
export function follow(projectId, id, after, send, onClose) {
  const parse = (l) => { try { return JSON.parse(l); } catch { return null; } }; // a corrupt line (e.g. a crash mid-write) is skipped, not thrown into the caller's SSE setup
  const stored = fs.existsSync(logFile(projectId, id)) ? fs.readFileSync(logFile(projectId, id), 'utf8').split('\n').filter(Boolean).map(parse).filter(Boolean) : [];
  let last = after;
  for (const e of stored) if (e.seq > last) { send(e); last = e.seq; }
  const ctx = live.get(id);
  if (!ctx) return onClose();
  const onEvent = (e) => { if (e.seq > last) { last = e.seq; send(e); } };
  ctx.emitter.on('event', onEvent);
  const onEnd = () => { ctx.emitter.off('event', onEvent); onClose(); };
  ctx.emitter.once('end', onEnd);
  return () => { ctx.emitter.off('event', onEvent); ctx.emitter.off('end', onEnd); }; // a closed connection leaves no listener behind
}
