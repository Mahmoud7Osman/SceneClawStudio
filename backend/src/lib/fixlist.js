// The FIX LIST: "Suggest changes" in its Accumulative mode. Instead of applying each change at once, the user adds changes to a list (a time in the
// video + a description), watches the whole video, and then presses "Fix List": the fixlist executor (executors/fixlist.js) goes through the items
// one by one. Canvas and web page share ONE list per project: <project>/fixlist.json, kept out of project.json on purpose (the editor autosaves the whole
// project; a second writer such as the web page would fight with it).
//
// item = { id, text, base: 'video' | 'node', at: seconds | null, end?: seconds (node span),
//          node?: node id         base 'node': the node it was written for; base 'video': the node showing that moment (found when the picture was taken)
//          nodeAt?: seconds inside `node` (base 'video': where that moment is inside its node; later changes to OTHER nodes cannot move it)
//          send: 'node' | 'all'   'node' = only the node showing the moment (cheap); 'all' = every node's scene agent (a global change)
//          includeFrame, frame?: 'outputs/frames/....png', frameState: 'none' | 'pending' | 'ready' | 'failed', fps?, frameNo?,
//          kind?: 'autofix'     an INSTANT AUTO FIX frame (no text to write): the runner has a detector model look at the frame at `at` and the node's own
//                               scene agent fix what it finds (executors/framefix.js / globalfix.js). detectModel/detectEffort/fixModel/fixEffort belong to it
//          status: 'waiting' | 'running' | 'done' | 'failed', error?, runId?, from: 'canvas' | 'web', createdAt, updatedAt }
// A picture of the moment is taken when the item is ADDED (in the background): it shows what the user saw, even after earlier items changed the scenes,
// and it tells which node shows that moment. Times in the list are seconds (the UIs show the frame number beside them).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getProject, projectDir } from './storage.js';
import { readJson, writeJson } from './fsx.js';
import { listRuns } from './runs.js';
import { renderVideoStill, renderFrameStill } from './frameStill.js';
import { logEvent } from './log.js';
import { EFFORTS } from './claude.js';

export const MAX_ITEMS = 200; export const MAX_TEXT = 8000;
const MODELS = ['haiku', 'sonnet', 'opus'];
export const AUTOFIX_DEFAULTS = { detectModel: 'sonnet', fixModel: 'opus' }; // Instant Auto Fix: Sonnet looks, Opus fixes
const fileOf = (pid) => path.join(projectDir(pid), 'fixlist.json');
const bad = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const now = () => Date.now();

const load = (pid) => { const j = readJson(fileOf(pid), null); return { items: Array.isArray(j?.items) ? j.items : [] }; };
const save = (pid, data) => writeJson(fileOf(pid), data);
const exists = (pid) => { getProject(pid); }; // throws 404 for an unknown project
const absFrame = (pid, rel) => { const cwd = projectDir(pid); const f = path.resolve(cwd, String(rel || '')); return f.startsWith(path.join(cwd, 'outputs/frames') + path.sep) && f.endsWith('.png') ? f : null; };
const dropFrame = (pid, it) => { const f = it?.frame && absFrame(pid, it.frame); if (f) fs.rmSync(f, { force: true }); };

// ---- the picture of the moment, taken in the background, one at a time per project
let captureImpl = async ({ projectId, item }) => { // -> { path, frame?, fps?, node?, nodeAt? }
  const runId = `fix-${item.id}`;
  if (item.base === 'node') return { path: await renderFrameStill({ projectId, node: item.node, seconds: item.at, runId }) };
  const f = await renderVideoStill({ projectId, seconds: item.at, runId });
  return { path: f.path, frame: f.frame, fps: f.fps, node: f.node, nodeAt: f.nodeSeconds };
};
export const _setCapture = (fn) => { captureImpl = fn; }; // for tests
const chain = new Map(); // project -> promise (captures of one project never overlap)
const inflight = new Map(); // project/item -> promise

function queueCapture(pid, id) {
  const key = `${pid}/${id}`; if (inflight.has(key)) return inflight.get(key);
  const run = async () => {
    const data = load(pid); const item = data.items.find((i) => i.id === id);
    if (!item || item.frameState !== 'pending' || item.at == null) return;
    const cap = item.cap || 0;
    let res; let failure = '';
    try { res = await captureImpl({ projectId: pid, item: { ...item } }); } catch (e) { failure = String(e?.message || e).slice(0, 300); }
    const d2 = load(pid); const it = d2.items.find((i) => i.id === id);
    if (!it || (it.cap || 0) !== cap) { if (res?.path) fs.rmSync(res.path, { force: true }); return !!it; } // deleted: nothing more. Edited meanwhile: this picture is stale, take the new one (returns true)
    if (res?.path) {
      Object.assign(it, { frame: path.relative(projectDir(pid), res.path), frameState: 'ready', frameError: undefined, updatedAt: now() });
      if (res.fps) it.fps = res.fps; if (Number.isFinite(res.frame)) it.frameNo = res.frame;
      if (it.base === 'video') { if (res.node) { it.node = res.node; it.nodeAt = Number.isFinite(res.nodeAt) ? res.nodeAt : null; } else { delete it.node; delete it.nodeAt; } } // a moment between nodes: no single node shows it
    } else { Object.assign(it, { frameState: 'failed', frameError: failure || 'The picture could not be taken.', updatedAt: now() }); logEvent('warn', 'run', `fix list: the picture for ${id} failed: ${failure}`, { project: pid }); }
    save(pid, d2);
    return false;
  };
  const mine = () => inflight.get(key) === p;
  const p = (chain.get(pid) || Promise.resolve()).then(run)
    .then((again) => { if (again) { if (mine()) inflight.delete(key); queueCapture(pid, id); } }) // not returned: the new job waits for THIS one in the chain, awaiting it here would wait forever // edited while its picture was being taken: a new request arrived while this one was in flight and was folded into it
    .catch((e) => logEvent('error', 'run', `fix list capture: ${e.message}`, { project: pid })).finally(() => { if (mine()) inflight.delete(key); });
  chain.set(pid, p); inflight.set(key, p); return p;
}
// Resolves when the picture of this item is taken (or failed): the runner waits for it so it never sends an item without its node
export async function framed(pid, id, signal, timeoutMs = 180000) {
  const t0 = now();
  while (!signal?.aborted && now() - t0 < timeoutMs) {
    const it = load(pid).items.find((i) => i.id === id); if (!it || it.frameState !== 'pending') return it || null;
    if (!inflight.has(`${pid}/${id}`)) queueCapture(pid, id);
    await Promise.race([inflight.get(`${pid}/${id}`), new Promise((r) => setTimeout(r, 1500))]);
  }
  return load(pid).items.find((i) => i.id === id) || null;
}

// ---- reading
function settle(pid, data) { // items "running" for a run that is gone (server restart, cancelled): back to waiting
  let changed = false; if (!data.items.some((it) => it.status === 'running')) return;
  const live = new Set(listRuns(pid, { status: 'running', kind: 'fixlist' }).map((r) => r.id));
  const gone = data.items.filter((it) => it.status === 'running' && it.instant && !live.has(it.runId)); // an Instant Auto Fix stopped by a restart: it was never part of the list
  if (gone.length) { for (const it of gone) dropFrame(pid, it); data.items = data.items.filter((it) => !gone.includes(it)); changed = true; }
  for (const it of data.items) if (it.status === 'running' && !live.has(it.runId)) { it.status = 'waiting'; it.error = 'The run that was fixing this stopped before it finished.'; delete it.runId; changed = true; }
  if (changed) save(pid, data);
}
export function view(pid) {
  exists(pid); const data = load(pid); settle(pid, data);
  for (const it of data.items) if (it.frameState === 'pending' && !inflight.has(`${pid}/${it.id}`)) queueCapture(pid, it.id); // a picture lost to a restart is taken again
  const fps = Number(getProject(pid).settings?.render?.fps) || null;
  return { items: data.items.map(({ cap, ...it }) => it), fps, running: data.items.some((i) => i.status === 'running') };
}
export const items = (pid) => load(pid).items; // the raw list (view() also repairs stale "running" items and queues missing pictures)
export const get = (pid, id) => load(pid).items.find((i) => i.id === id) || null;
export const frameFile = (pid, id) => { const it = get(pid, id); const f = it?.frame && it.frameState === 'ready' ? absFrame(pid, it.frame) : null; return f && fs.existsSync(f) ? f : null; };
// what "Fix List" will do: items still waiting or failed, in list order; node = only that node's items
export function todo(pid, { node, ids } = {}) {
  const want = Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
  const data = load(pid); settle(pid, data); // an item left "running" by a restart is fixed again
  return data.items.filter((i) => (i.status === 'waiting' || i.status === 'failed') && (!want || want.has(i.id)) && (!node || (i.send === 'node' && i.node === node)));
}

// ---- writing
function clean(pid, body, { forUpdate = false, old } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  const auto = forUpdate ? old.kind === 'autofix' : b.kind === 'autofix';
  if (auto) { // an Instant Auto Fix frame: nothing to write, only a moment and the models
    if (!forUpdate) out.kind = 'autofix';
    for (const k of ['detectModel', 'fixModel']) if (!forUpdate || b[k] !== undefined) out[k] = MODELS.includes(b[k]) ? b[k] : AUTOFIX_DEFAULTS[k];
    for (const k of ['detectEffort', 'fixEffort']) if (!forUpdate || b[k] !== undefined) out[k] = EFFORTS.includes(b[k]) ? b[k] : undefined;
    if (!forUpdate || b.text !== undefined) { const t = String(b.text ?? '').trim(); out.text = (t || 'Instant Auto Fix: find and fix the problems in this frame').slice(0, MAX_TEXT); }
  } else if (!forUpdate || b.text !== undefined) { const t = String(b.text ?? '').trim(); if (!t) throw bad(422, 'Describe the change.'); out.text = t.slice(0, MAX_TEXT); }
  const base = forUpdate ? old.base : b.base === 'node' ? 'node' : 'video';
  if (!forUpdate) { out.base = base; }
  if (auto && (!forUpdate ? num(b.at) === null : b.at !== undefined && num(b.at) === null)) throw bad(422, 'Instant Auto Fix needs the moment (a time) of the frame.');
  if (!forUpdate || b.at !== undefined) { const at = num(b.at); if (at !== null && (!Number.isFinite(at) || at < 0)) throw bad(422, 'Pick a valid time in the video.'); out.at = at; }
  const at = out.at !== undefined ? out.at : old?.at;
  if (!forUpdate || b.end !== undefined || b.at !== undefined) {
    if (base === 'node') { const end = num(b.end !== undefined ? b.end : old?.end); if (end !== null) { if (!Number.isFinite(end) || at == null || end <= at) throw bad(422, 'The end of a span must be a valid time after its start.'); out.end = end; } else out.end = null; }
  }
  if (!forUpdate && base === 'node') { // written for one node
    const n = getProject(pid).nodes.find((x) => x.id === String(b.node || '') && (x.type === 'video' || x.type === 'scene'));
    if (!n) throw bad(404, 'That video node does not exist (any more).'); out.node = n.id; out.send = 'node';
  }
  if (base === 'video' && (!forUpdate || b.send !== undefined)) out.send = b.send === 'all' || at == null ? 'all' : 'node';
  if (auto) out.includeFrame = true; // the picture is also its thumbnail
  else if (!forUpdate || b.includeFrame !== undefined) out.includeFrame = b.includeFrame === undefined ? base === 'video' : !!b.includeFrame;
  return out;
}
export function add(pid, body, from = 'canvas') {
  exists(pid); const data = load(pid);
  if (data.items.length >= MAX_ITEMS) throw bad(409, `The list is full (${MAX_ITEMS} items): fix or clear some first.`);
  const f = clean(pid, body);
  const item = { id: `f${now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, ...f, frameState: f.at == null ? 'none' : 'pending', status: 'waiting', from: from === 'web' ? 'web' : 'canvas', createdAt: now(), updatedAt: now(), cap: 1 };
  data.items.push(item); save(pid, data);
  if (item.frameState === 'pending') queueCapture(pid, item.id);
  const { cap, ...pub } = item; return pub;
}
export function update(pid, id, body) {
  exists(pid); const data = load(pid); const it = data.items.find((i) => i.id === id);
  if (!it) throw bad(404, 'That item does not exist (any more).'); if (it.status === 'running') throw bad(409, 'This item is being fixed right now.');
  const f = clean(pid, body, { forUpdate: true, old: it }); const retime = ('at' in f && f.at !== it.at) || ('end' in f && (f.end ?? null) !== (it.end ?? null));
  Object.assign(it, f); if (it.end === null) delete it.end;
  if (retime) { // another moment: the old picture and the node found for it are no longer true
    dropFrame(pid, it); delete it.frame; delete it.fps; delete it.frameNo; if (it.base === 'video') { delete it.node; delete it.nodeAt; }
    it.cap = (it.cap || 0) + 1; it.frameState = it.at == null ? 'none' : 'pending';
    if (it.base === 'video' && it.at == null) it.send = 'all';
  }
  if (it.status === 'done' || it.status === 'failed') { it.status = 'waiting'; delete it.error; delete it.runId; } // an edited item is fixed again by the next "Fix List"
  it.updatedAt = now(); save(pid, data);
  if (it.frameState === 'pending') queueCapture(pid, it.id);
  const { cap, ...pub } = it; return pub;
}
export function remove(pid, id) {
  exists(pid); const data = load(pid); const it = data.items.find((i) => i.id === id);
  if (!it) throw bad(404, 'That item does not exist (any more).'); if (it.status === 'running') throw bad(409, 'This item is being fixed right now.');
  dropFrame(pid, it); data.items = data.items.filter((i) => i.id !== id); save(pid, data); return { ok: true };
}
export function reorder(pid, ids) {
  exists(pid); const data = load(pid); const order = (Array.isArray(ids) ? ids : []).map(String); const rank = new Map(order.map((id, k) => [id, k]));
  data.items = data.items.map((it, k) => ({ it, k })).sort((a, b) => (rank.has(a.it.id) ? rank.get(a.it.id) : order.length + a.k) - (rank.has(b.it.id) ? rank.get(b.it.id) : order.length + b.k)).map((x) => x.it);
  save(pid, data); return view(pid);
}
export function clear(pid, which) { // 'finished' = the done ones; 'all' = everything that is not being fixed right now
  exists(pid); const data = load(pid); const drop = (i) => i.status !== 'running' && (which === 'all' || i.status === 'done');
  for (const it of data.items) if (drop(it)) dropFrame(pid, it);
  data.items = data.items.filter((i) => !drop(i)); save(pid, data); return view(pid);
}

// ---- the runner's side (executors/fixlist.js)
export function drop(pid, id) { // remove an item whatever its state (the run that owned it is ending)
  const data = load(pid); const it = data.items.find((i) => i.id === id); if (!it) return false;
  dropFrame(pid, it); data.items = data.items.filter((i) => i.id !== id); save(pid, data); return true;
}
export function mark(pid, id, patch) {
  const data = load(pid); const it = data.items.find((i) => i.id === id); if (!it) return null;
  for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete it[k]; else it[k] = v; }
  it.updatedAt = now(); save(pid, data); return it;
}
