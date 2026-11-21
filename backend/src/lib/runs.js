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
export const registerExecutors = (m) => { registry = m; };
const live = new Map(); // runId -> { emitter, ac, seq }
const dir = (pid) => path.join(projectDir(pid), '.runs');
const metaFile = (pid, id) => path.join(dir(pid), `${path.basename(id)}.json`);
const logFile = (pid, id) => path.join(dir(pid), `${path.basename(id)}.jsonl`);

function launch(projectId, { kind, agent, model, node, label, params }, executor) {
  ensureDir(dir(projectId));
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const meta = { id, projectId, kind, agent, model, node, label, status: 'running', startedAt: Date.now(), files: [] };
  writeJson(metaFile(projectId, id), meta);
  const ctx = { emitter: new EventEmitter(), ac: new AbortController(), seq: 0, meta };
  let resolveDone; const done = new Promise((r) => { resolveDone = r; });
  ctx.emitter.setMaxListeners(50);
  live.set(id, ctx);

  const emit = (ev) => {
    const e = { seq: ctx.seq++, ts: Date.now(), ...ev };
    fs.appendFileSync(logFile(projectId, id), JSON.stringify(e) + '\n');
    ctx.emitter.emit('event', e);
    if (ev.type === 'file' && !meta.files.includes(ev.path)) { meta.files.push(ev.path); writeJson(metaFile(projectId, id), meta); }
    if (ev.type === 'progress') { meta.progress = ev.value; }
    if (ev.type === 'usage') { // per-run totals (a run can call claude more than once, e.g. a repair round)
      meta.costUsd = (meta.costUsd || 0) + (ev.costUsd || 0);
      if (ev.tokens) { const t = meta.tokens ||= { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }; for (const k of Object.keys(t)) t[k] += ev.tokens[k] || 0; }
      writeJson(metaFile(projectId, id), meta);
    }
  };
  const finish = (status, extra = {}) => {
    Object.assign(meta, { status, endedAt: Date.now() }, extra);
    writeJson(metaFile(projectId, id), meta);
    emit({ type: 'end', status, ...extra });
    if (status === 'failed') logEvent('error', 'run', `${kind}${agent ? `/${agent}` : ''} run ${id} failed: ${extra.error || ''}`, { project: projectId, data: { run: id, node } });
    ctx.emitter.emit('end');
    live.delete(id);
    resolveDone({ ...meta });
  };

  emit({ type: 'phase', phase: 'preparing' });
  Promise.resolve()
    .then(() => executor({
      projectId, meta, params, emit, signal: ctx.ac.signal,
      // run a sub-run to completion (cancelled together with this run); returns its final meta
      child: async (spec) => {
        const c = launch(projectId, { ...spec, label: spec.label || spec.kind }, registry[spec.kind]);
        const stop = () => cancelRun(c.meta.id); ctx.ac.signal.addEventListener('abort', stop);
        // Mirror the child's live activity into this run, so a terminal following the parent (e.g. a pipeline started
        // by "Suggest changes") shows what the agent is doing instead of sitting silent until the child ends.
        const sub = c.meta.label && c.meta.label !== spec.kind ? c.meta.label : (spec.agent || spec.kind);
        const forward = (e) => {
          if (['text', 'tool', 'tool_result', 'log'].includes(e.type) && !e.final) emit({ ...stripSeq(e), sub });
          else if (e.type === 'phase' && e.phase !== 'preparing') emit({ type: 'phase', phase: e.phase, sub });
        };
        const cctx = live.get(c.meta.id); cctx?.emitter.on('event', forward);
        try { return await c.done; } finally { cctx?.emitter.off('event', forward); ctx.ac.signal.removeEventListener('abort', stop); }
      },
    }))
    .then((result) => finish('done', result || {}))
    .catch((e) => finish(ctx.ac.signal.aborted ? 'cancelled' : 'failed', { error: ctx.ac.signal.aborted ? undefined : e.message }));
  return { meta, done };
}
const stripSeq = ({ seq, ts, ...e }) => e;
export const startRun =(projectId, spec, executor) => launch(projectId, spec, executor).meta;

export function listRuns(projectId, filter = {}) {
  if (!fs.existsSync(dir(projectId))) return [];
  return fs.readdirSync(dir(projectId)).filter((f) => f.endsWith('.json')).map((f) => {
    const m = readJson(path.join(dir(projectId), f));
    const l = m && live.get(m.id); if (l) return { ...l.meta }; // in-memory meta carries live progress
    if (m?.status === 'running' && !live.has(m.id)) { m.status = 'interrupted'; writeJson(path.join(dir(projectId), f), m); } // server restarted mid-run
    return m;
  }).filter((m) => m && Object.entries(filter).every(([k, v]) => !v || m[k] === v)).sort((a, b) => b.startedAt - a.startedAt);
}
export const getRun = (pid, id) => (live.has(id) ? { ...live.get(id).meta } : readJson(metaFile(pid, id)));
export const hasLiveRuns = (pid) => [...live.values()].some((c) => c.meta.projectId === pid);
export const cancelRun = (id) => { const c = live.get(id); if (c) c.ac.abort(); return !!c; };

// Replay stored events (seq > after) and then stream live ones until the run ends.
export function follow(projectId, id, after, send, onClose) {
  const stored = fs.existsSync(logFile(projectId, id)) ? fs.readFileSync(logFile(projectId, id), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  let last = after;
  for (const e of stored) if (e.seq > last) { send(e); last = e.seq; }
  const ctx = live.get(id);
  if (!ctx) return onClose();
  const onEvent = (e) => { if (e.seq > last) { last = e.seq; send(e); } };
  ctx.emitter.on('event', onEvent);
  ctx.emitter.once('end', () => { ctx.emitter.off('event', onEvent); onClose(); });
  return () => ctx.emitter.off('event', onEvent);
}
