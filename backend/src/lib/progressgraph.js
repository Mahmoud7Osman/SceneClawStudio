// PROGRESS GRAPH: the project's workflow (the nodes that are wired together with TRIGGER wires: On Finish / On Fail / True / False / Next …) as a plain
// picture for the web page's "Progress Graph" tab: boxes, diamonds for conditions, arrows, and for the latest PASS of the workflow which nodes ran, which
// branch each condition took and which paths were skipped. Read-only: it never starts or changes anything.
//
// WHAT IS SHOWN: only the part of the project that runs between THIS web interface and the Finish node: every node that is reachable from the web interface
// (through any wire: triggers, values, options, the Start → video → Finish chain) AND can reach Finish. Sub-nodes (Prompt, Media, Transcript, Assets …) are not
// drawn, but a wire that passes through one is kept (drawn from the node before it to the node after it). Everything else in the project is left out.
//
// The engine calls recordFire() whenever a trigger wire fires (lib/engine.js fire()); that is the only way to know which branch a condition took.
// The trace is kept per project in <project>/.fired.json (the last firing of every wire), so a reloaded page still shows the path that was taken.
// It lives in memory and is written to disk at most every 400 ms (in the background, atomically), so the engine never waits for it.
//
// COST: the picture (which steps, which wires, where everything is drawn: lib/progresslayout.js) is made once per change of project.json and kept;
// each request only works out the state of the latest pass, and pages that look at the same project at the same moment share one answer.
// A page asks with the stamp of what it shows (since=…) and the id of the picture it has (have=…): the answer is "same" (tiny), or only the
// state (the picture is not sent again). With wait=1 the answer is held until something changes (the engine reports every run and wire here)
// or for at most 25 s, so a page is told about a change at once instead of asking every second or two.
//
// PASS = the latest cluster of activity: node runs and wire firings whose times touch or are less than PASS_GAP apart (a long-running node keeps the pass open).
// Node state in the pass: pending (not reached yet), running, done, failed, stopped, skipped (a branch that was NOT taken, or only reachable through one).
// Wire state: taken, skipped (its source ran but this wire did not fire, e.g. the False wire of a condition that said True), pending.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { getProject, projectDir } from './storage.js';
import { readJson, writeJson } from './fsx.js';
import { peekRuns, isLive } from './runs.js';
import { nodeTitle, isTriggerEdge, isAttachment, isMain, TOOL_LABEL } from './graph.js';
import { listAgents } from './agents.js';
import { layoutGraph } from './progresslayout.js';

export const PASS_GAP_MS = Number(process.env.SC_PASS_GAP_MS) || 90000; const SETTLE_MS = 1500; const KEEP = 600;
export const MAX_STEPS = 250; // more steps than this are not drawn (the counts still update)
const MEMO_MS = 700; const WAIT_MS = 25000;
const fileOf = (pid) => path.join(projectDir(pid), '.fired.json');
const traces = new Map(); // project -> { wires: { edgeId: { at, n, handle } }, nodes: { nodeId: { status, startedAt, endedAt, error, result, chained, n } } }
// (small runs - Comparison, Arithmetic, Set Value … - delete their own run record a moment after they end, so the engine tells us about every node run here)
function load(pid) { if (!traces.has(pid)) { const f = readJson(fileOf(pid), {}) || {}; traces.set(pid, { wires: f.wires || {}, nodes: f.nodes || {} }); } return traces.get(pid); }

// ---- the trace on disk: written in the background at most every 400 ms; whatever is still waiting is written when the server exits
const dirty = new Set(); let flushTimer = null, flushing = Promise.resolve();
const body = (t) => JSON.stringify({ wires: t.wires, nodes: t.nodes });
const save = (pid) => { dirty.add(pid); if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; flushing = flushing.then(flush, flush); }, 400); };
async function flush() {
  const ids = [...dirty]; dirty.clear();
  for (const pid of ids) {
    const t = traces.get(pid); if (!t) continue;
    try { if (!fs.existsSync(projectDir(pid))) continue; const f = fileOf(pid), tmp = `${f}.${process.pid}.tmp`; await fs.promises.writeFile(tmp, body(t)); await fs.promises.rename(tmp, f); } catch { /* the picture must never break anything */ }
  }
}
export function flushTraces() { clearTimeout(flushTimer); flushTimer = null; for (const pid of dirty) { const t = traces.get(pid); try { if (t && fs.existsSync(projectDir(pid))) writeJson(fileOf(pid), JSON.parse(body(t))); } catch { /* exiting */ } } dirty.clear(); }
process.on('exit', flushTraces);

// ---- changes: the engine reports runs and wires here; a page that waits (wait=1) is answered at once
export const changes = new EventEmitter(); changes.setMaxListeners(0);
const memo = new Map(); // `${project}|${node}` -> { at, g }
const touched = (pid) => { for (const k of memo.keys()) if (k.startsWith(pid + '|')) memo.delete(k); changes.emit('change', pid); };

// a node run began (meta.status 'running') or ended (done / failed / cancelled / interrupted)
export function recordNode(pid, nodeId, meta, chained) {
  try {
    if (!nodeId && (meta.kind === 'pipeline' || meta.kind === 'render') && !meta.parent) nodeId = '$start'; // a whole-video run belongs to Start (compute maps it): its "chained" must be known too
    if (!nodeId) return; const t = load(pid); const old = t.nodes[nodeId]; const fresh = !old || old.runId !== meta.id;
    t.nodes[nodeId] = { runId: meta.id, status: meta.status, startedAt: meta.startedAt, endedAt: meta.endedAt || null, error: meta.error ? String(meta.error).slice(0, 300) : undefined, result: typeof meta.result === 'boolean' ? meta.result : undefined, label: meta.progressLabel || undefined, chained: chained === undefined ? old?.chained : !!chained, n: (old?.n || 0) + (fresh ? 1 : 0) };
    save(pid); touched(pid);
  } catch { /* the picture must never break the engine */ }
}

// called by the engine for every wire that fires: edges = the edges of the node's handle
export function recordFire(pid, edges) {
  try {
    if (!edges?.length) return; const t = load(pid); const at = Date.now();
    for (const e of edges) { const old = t.wires[e.id]; t.wires[e.id] = { at, n: (old?.n || 0) + 1, handle: e.sourceHandle }; }
    const ids = Object.keys(t.wires); if (ids.length > KEEP) for (const id of ids.sort((a, b) => t.wires[a].at - t.wires[b].at).slice(0, ids.length - KEEP)) delete t.wires[id];
    save(pid); touched(pid);
  } catch { /* the picture must never break the engine */ }
}
// the project was deleted: drop everything kept for it
export function forget(pid) { traces.delete(pid); dirty.delete(pid); for (const m of [memo, structs]) for (const k of m.keys()) if (k.startsWith(pid + '|')) m.delete(k); }

// resolves when the project changes (a run, a wire), after `ms`, or when the page goes away
export function waitForChange(pid, ms, signal) {
  return new Promise((res) => {
    if (signal?.aborted) return res(); let t = null;
    const done = () => { clearTimeout(t); changes.off('change', on); signal?.removeEventListener('abort', done); res(); };
    const on = (p) => { if (p === pid) done(); };
    t = setTimeout(done, ms); changes.on('change', on); signal?.addEventListener('abort', done, { once: true });
  });
}
// the answer to a waiting page: at once when its picture is out of date, else when something changes (or at the latest after WAIT_MS)
export async function graphWait(pid, webId, since, signal) {
  let g = graphOf(pid, webId); if (!since || g.stamp !== since) return g;
  const end = Date.now() + WAIT_MS;
  while (!signal?.aborted && Date.now() < end) { // look again now and then: a running step's progress and an edit of the project are not reported
    await waitForChange(pid, Math.max(40, Math.min(end - Date.now(), g.soon ? g.soon - Date.now() : g.pass?.live ? 3500 : 5000)), signal);
    if (signal?.aborted) break; g = graphOf(pid, webId); if (g.stamp !== since) return g;
  }
  return g;
}

const SHAPE = (n) => (n.type === 'webapp' ? 'entry' : n.type === 'variable' ? 'data' : n.type === 'compare' ? 'condition' : ['listiter', 'mapiter', 'repeat'].includes(n.type) ? 'loop' : n.type === 'start' ? 'start' : n.type === 'finish' ? 'finish' : n.type === 'startup' ? 'start' : 'task');
const LABEL = { finish: '', fail: 'fail', true: 'true', false: 'false', intact: 'intact', next: 'next', do: 'do', evaluate: 'check', receive: '', preview: 'preview', render: 'render' };
const BACK_TARGETS = new Set(['trigger-break', 'trigger-continue', 'trigger-condition']);

// the nodes of the picture: reachable from the web interface AND able to reach Finish (sub-nodes may be passed through)
function relevant(p, webId) {
  const fwd = new Map(), bwd = new Map(); for (const n of p.nodes) { fwd.set(n.id, []); bwd.set(n.id, []); }
  for (const e of p.edges || []) { if (!fwd.has(e.source) || !fwd.has(e.target) || e.source === e.target) continue; fwd.get(e.source).push(e.target); bwd.get(e.target).push(e.source); }
  const walk = (from, adj) => { const seen = new Set(from); const q = [...from]; while (q.length) for (const x of adj.get(q.pop()) || []) if (!seen.has(x)) { seen.add(x); q.push(x); } return seen; };
  const fins = p.nodes.filter((n) => n.type === 'finish').map((n) => n.id); if (!fins.length || !fwd.has(webId)) return new Set();
  const a = walk([webId], fwd), b = walk(fins, bwd); return new Set([...a].filter((x) => b.has(x)));
}
const TYPE_NAME = { video: 'Video node', scene: 'Scene', transition: 'Transition', start: 'Start', finish: 'Finish', webapp: 'Web interface', variable: 'Variable', compare: 'Condition', listiter: 'List loop', mapiter: 'Map loop', repeat: 'Repeat loop', delay: 'Delay', arithmetic: 'Arithmetic' };
const typeLabelOf = (n) => TYPE_NAME[n.type] || TOOL_LABEL[n.type] || String(n.type || 'Step');
const PASSIVE = new Set(['entry', 'data']); // a web interface and a Variable do not "run": they are drawn, but have no state of their own

// ---- the picture of the project (which steps, which wires, where they are drawn): made again only when project.json changes
const structs = new Map(); // `${project}|${node}` -> { key, s }
const sha = (x) => crypto.createHash('sha1').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex').slice(0, 16);
const nice = (h) => String(h || '').replace(/^(opt|in|out|show|trigger)[:-]?/, '').replace(/[:_-]+/g, ' · ').trim();
function structureOf(pid, webId) {
  const file = path.join(projectDir(pid), 'project.json'); const statKey = () => { const st = fs.statSync(file); return `${st.mtimeMs}:${st.size}`; };
  let key; try { key = statKey(); } catch { throw Object.assign(new Error('Not found'), { status: 404 }); }
  const k = `${pid}|${webId}`; const c = structs.get(k); if (c && c.key === key) return c.s;
  const p = getProject(pid); try { key = statKey(); } catch { /* deleted meanwhile */ } // (opening an old project may update its file once)
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const inSet = relevant(p, webId); const shown = (id) => inSet.has(id) && !isAttachment(byId.get(id));
  const nodes = p.nodes.filter((n) => shown(n.id)).map((n) => ({ id: n.id, type: n.type, title: n.type === 'webapp' ? (n.data?.appName || 'Web interface') : nodeTitle(n), shape: SHAPE(n), typeLabel: typeLabelOf(n), hint: n.position?.y || 0, passive: PASSIVE.has(SHAPE(n)) }));
  const ids = new Set(nodes.map((n) => n.id)); const edgeOf = (e, extra = {}) => ({ id: e.id, from: e.source, to: e.target, port: e.sourceHandle || '', targetHandle: e.targetHandle || '', trigger: isTriggerEdge(e), flow: isTriggerEdge(e) || (!e.sourceHandle && isMain(byId.get(e.source)) && isMain(byId.get(e.target))), label: LABEL[e.sourceHandle] ?? '', ...extra });
  const edges = []; const seenPair = new Set();
  for (const e of p.edges || []) if (ids.has(e.source) && ids.has(e.target) && e.source !== e.target) { edges.push(edgeOf(e)); seenPair.add(`${e.source}>${e.target}>${e.sourceHandle}`); }
  // a wire through a sub-node that is not drawn: a -> (sub-node) -> b becomes a -> b
  for (const h of p.nodes) if (inSet.has(h.id) && isAttachment(h)) for (const i of p.edges.filter((x) => x.target === h.id && ids.has(x.source))) for (const o of p.edges.filter((x) => x.source === h.id && ids.has(x.target))) {
    const key2 = `${i.source}>${o.target}>${i.sourceHandle}`; if (i.source === o.target || seenPair.has(key2)) continue; seenPair.add(key2);
    edges.push({ id: `via-${h.id}-${i.id}-${o.id}`, from: i.source, to: o.target, port: i.sourceHandle || '', targetHandle: o.targetHandle || '', trigger: false, flow: false, label: '' });
  }
  // BUNDLES: all wires between the same two steps are drawn as ONE wire with a count; a condition / loop keeps its ports apart (true and false mean different things)
  const shapeOf = new Map(nodes.map((n) => [n.id, n.shape])); const groups = new Map();
  for (const e of edges) { const split = shapeOf.get(e.from) === 'condition' || shapeOf.get(e.from) === 'loop'; const g = `${e.from}|${e.to}|${split ? e.port : ''}`; (groups.get(g) || groups.set(g, []).get(g)).push(e); }
  const bundles = []; const bundleOf = new Map();
  for (const list of groups.values()) {
    const f = list[0]; const same = (x) => (list.every((y) => y[x] === f[x]) ? f[x] : ''); const split = shapeOf.get(f.from) === 'condition' || shapeOf.get(f.from) === 'loop';
    const b = { id: f.id, from: f.from, to: f.to, port: same('port'), label: same('label'), trigger: list.some((x) => x.trigger), flow: list.some((x) => x.flow), count: list.length, trunk: split ? f.port : '',
      targetHandle: (list.find((x) => BACK_TARGETS.has(x.targetHandle)) || f).targetHandle, parts: list.map((x) => ({ name: x.trigger ? (x.label || x.port || 'trigger') : (nice(x.targetHandle) || nice(x.port) || 'value') })) };
    bundles.push(b); for (const x of list) bundleOf.set(x.id, b.id);
  }
  const tooBig = nodes.length > MAX_STEPS;
  const geo = nodes.length < 2 || tooBig ? null : layoutGraph(nodes.map((n) => ({ id: n.id, shape: n.shape, hint: n.hint })), bundles);
  const back = new Set(geo?.back || []); for (const e of edges) e.back = back.has(bundleOf.get(e.id)); for (const b of bundles) b.back = back.has(b.id);
  const outNodes = nodes.map(({ hint, ...n }) => n); const outBundles = bundles.map(({ targetHandle, ...b }) => b);
  const s = { nodes: outNodes, edges, bundles: outBundles, bundleOf, geo, tooBig, ids, startId: p.nodes.find((n) => n.type === 'start')?.id, finId: p.nodes.find((n) => n.type === 'finish')?.id };
  s.layoutKey = sha({ n: outNodes, b: outBundles, geo });
  structs.set(k, { key, s }); if (structs.size > 40) structs.delete(structs.keys().next().value);
  // the trace forgets nodes and wires that are no longer in the project
  { const t = load(pid); const nIds = new Set(p.nodes.map((n) => n.id)), eIds = new Set((p.edges || []).map((e) => e.id)); let cut = false;
    for (const id of Object.keys(t.nodes)) if (!nIds.has(id) && id !== '$start') { delete t.nodes[id]; cut = true; } for (const id of Object.keys(t.wires)) if (!eIds.has(id)) { delete t.wires[id]; cut = true; } if (cut) save(pid); }
  return s;
}

const fileKey = (pid) => { try { const st = fs.statSync(path.join(projectDir(pid), 'project.json')); return `${st.mtimeMs}:${st.size}`; } catch { return ''; } };
let agentsCache = { at: 0, map: new Map() };
const agentNamesNow = () => { if (Date.now() - agentsCache.at > 30000) { try { agentsCache = { at: Date.now(), map: new Map(listAgents().map((a) => [a.id, a.name || a.id])) }; } catch { agentsCache.at = Date.now(); } } return agentsCache.map; };

// the whole answer: the picture and the state of the latest pass. Pages that ask about the same project within MEMO_MS share one answer.
export function graphOf(pid, webId, now = Date.now()) {
  const mk = `${pid}|${webId}`; const m = memo.get(mk); const fk = fileKey(pid);
  if (m && now - m.at < MEMO_MS && now >= m.at && m.fk === fk) return m.g; // (an edit of the project is seen at once)
  const g = compute(pid, webId, now); memo.set(mk, { at: now, g, fk }); if (memo.size > 80) memo.delete(memo.keys().next().value); return g;
}
function compute(pid, webId, now) {
  const S = structureOf(pid, webId);
  const base = { ok: true, layoutKey: S.layoutKey, nodes: S.nodes, edges: S.bundles, geo: S.geo };
  if (S.nodes.length < 2) { const g = { ...base, empty: true, state: {}, edgeState: {}, pass: null, summary: {} }; g.stamp = sha(['empty', S.layoutKey]); return g; }
  const ids = S.ids, startId = S.startId, finId = S.finId; const outNodes = S.nodes, outEdges = S.edges;
  // ---- the latest pass
  const runs = peekRuns(pid).map((r) => {
    const node = r.node && ids.has(r.node) ? r.node : (!r.node && (r.kind === 'pipeline' || r.kind === 'render') && !r.parent && startId && ids.has(startId) ? startId : null); return node ? { ...r, gnode: node, chained: r.parent ? true : undefined } : null;
  }).filter(Boolean);
  const tn = load(pid).nodes; // runs the engine reported (they outlive the small runs' deleted records)
  for (const [key, r0] of Object.entries(tn)) { const id = key === '$start' ? startId : key; if (!id || !ids.has(id)) continue;
    const r = r0.status === 'running' && !isLive(r0.runId) ? { ...r0, status: 'interrupted' } : r0; // its run is gone (restart, copied project): not running any more
    { const dup = runs.find((x) => x.gnode === id && x.id === r.runId); if (dup) { if (dup.chained === undefined) dup.chained = r.chained; if (dup.result === undefined) dup.result = r.result; } else runs.push({ id: r.runId, gnode: id, status: r.status, startedAt: r.startedAt, endedAt: r.endedAt, error: r.error, result: r.result, chained: r.chained, progressLabel: r.label, kind: 'node' }); } }
  const trace = load(pid).wires; const edgeIds = new Set(outEdges.map((e) => e.id)); const fired = Object.entries(trace).filter(([id]) => edgeIds.has(id)).map(([id, w]) => ({ id, ...w }));
  const spans = [...runs.map((r) => [r.startedAt, r.status === 'running' ? now : (r.endedAt || r.startedAt)]), ...fired.map((w) => [w.at, w.at])].sort((a, b) => a[0] - b[0]);
  let pass = null;
  if (spans.length) { // newest cluster: walk back while the gap to the cluster's start is small
    let start = spans[spans.length - 1][0]; let end = spans[spans.length - 1][1];
    for (let i = spans.length - 2; i >= 0; i--) { if (spans[i][1] >= start - PASS_GAP_MS) { start = Math.min(start, spans[i][0]); end = Math.max(end, spans[i][1]); } }
    const roots = runs.filter((r) => r.chained !== true && r.startedAt >= start); // a run started by hand / by a page begins a new pass of the workflow
    if (roots.length) start = Math.max(start, ...roots.map((r) => r.startedAt));
    const cost = runs.filter((r) => r.startedAt >= start - 300).reduce((x, r) => x + (+r.costUsd || 0), 0);
    pass = { start, end, cost: Math.round(cost * 1e4) / 1e4, live: runs.some((r) => r.status === 'running' && r.startedAt >= start - 300) };
  }
  const agentNames = agentNamesNow();
  const state = {}; const edgeState = {}; let soon = false;
  const inPass = (t) => pass && t >= pass.start - 300;
  const myRuns = new Map(); for (const r of runs) if (pass && inPass(r.startedAt)) (myRuns.get(r.gnode) || myRuns.set(r.gnode, []).get(r.gnode)).push(r);
  const firedIn = new Map(); for (const w of fired) if (inPass(w.at)) firedIn.set(w.id, w);
  const norm = (r) => (r.status === 'running' ? 'running' : r.status === 'done' ? 'done' : r.status === 'cancelled' ? 'stopped' : 'failed'); // interrupted / failed
  for (const n of outNodes) {
    if (n.passive) { state[n.id] = { status: 'passive', runs: 0 }; continue; }
    const rs = (myRuns.get(n.id) || []).sort((a, b) => a.startedAt - b.startedAt); const last = rs[rs.length - 1];
    if (!last) { state[n.id] = { status: 'pending', runs: 0 }; continue; }
    const live = rs.find((r) => r.status === 'running'); const bad = !live && norm(last) !== 'done' ? last : null; const use = live || bad || last; const status = norm(use);
    const detail = status === 'running' ? (use.progressLabel || use.label || '') : status === 'failed' ? String(use.error || use.status).slice(0, 160) : '';
    const result = n.shape === 'condition' && status === 'done' && typeof last.result === 'boolean' ? last.result : undefined;
    const agentName = (id) => agentNames.get(id) || id; const agents = [...new Set(rs.map((r) => r.agent).filter(Boolean))].map(agentName); const cost = rs.reduce((x, r) => x + (+r.costUsd || 0), 0);
    state[n.id] = { status, runs: rs.filter((r) => r.kind === 'node' || !r.parent).length || 1, startedAt: Math.min(...rs.map((r) => r.startedAt)), endedAt: live ? null : (Math.max(...rs.map((r) => r.endedAt || 0)) || null), ...(agents.length ? { agents } : {}), ...(use.model ? { model: use.model } : {}), ...(cost > 0 ? { cost: Math.round(cost * 1e4) / 1e4 } : {}), ...(detail ? { detail } : {}), ...(result !== undefined ? { result } : {}), ...(typeof use.progress === 'number' && status === 'running' ? { progress: Math.max(0, Math.min(1, use.progress)) } : {}) };
  }
  // a node without runs of its own (Startup, a Finish with only wires) is "done" when one of its wires fired in this pass
  for (const n of outNodes) if (state[n.id].status === 'pending' && outEdges.some((e) => e.from === n.id && firedIn.has(e.id))) state[n.id] = { status: 'done', runs: 0, via: 'fired' };
  // a whole-video run that finished: the video nodes it left alone were up to date (kept as they were); Finish is reached when it is through
  const st0 = startId && state[startId];
  if (st0?.status === 'done') {
    for (const n of outNodes) if ((n.type === 'video' || n.type === 'scene' || n.type === 'transition') && state[n.id].status === 'pending') state[n.id] = { status: 'done', runs: 0, detail: 'Unchanged: kept as it was', via: 'kept' };
    if (finId && state[finId]?.status === 'pending') state[finId] = { status: 'done', runs: 0, via: 'chain' };
  }
  if (finId && state[finId]?.status === 'pending' && outEdges.some((e) => e.to === finId && e.trigger && firedIn.has(e.id))) state[finId] = { status: 'done', runs: 0, via: 'arrived' }; // a wire fired into Finish
  const ended = (id) => ['done', 'failed', 'stopped'].includes(state[id]?.status);
  const reached = (id) => ['running', 'done', 'failed', 'stopped'].includes(state[id]?.status) || state[id]?.status === 'passive';
  for (const e of outEdges) {
    if (!pass) { edgeState[e.id] = { s: 'pending' }; continue; }
    if (e.trigger) { // a trigger wire: it fired in this pass or it did not (the engine tells us)
      if (firedIn.has(e.id)) edgeState[e.id] = { s: 'taken', n: firedIn.get(e.id).n, at: firedIn.get(e.id).at };
      else { // (soon: the moment the wire will count as not taken)
        const from = state[e.from]?.endedAt || (pass.live ? state[e.from]?.startedAt || pass.start : pass.end) || now; // (a live pass's end is "now": never use it)
        const settled = now - from > SETTLE_MS; if (ended(e.from) && !settled) soon = Math.min(soon || Infinity, from + SETTLE_MS + 60); edgeState[e.id] = { s: ended(e.from) && settled ? 'skipped' : 'pending' }; }
    } else { // a value / option / chain wire: used when the node it goes into has been reached
      const f = state[e.from]?.status, t = state[e.to]?.status;
      edgeState[e.id] = { s: f === 'skipped' || t === 'skipped' ? 'skipped' : (f === 'passive' || ended(e.from) || f === 'running') && reached(e.to) && t !== 'passive' ? 'taken' : t === 'passive' && f !== 'pending' && f !== 'skipped' ? 'taken' : 'pending' };
    }
  }
  // nodes that can no longer run in this pass: every trigger wire into them is skipped
  for (let changed = true; changed;) {
    changed = false;
    for (const n of outNodes) {
      if (state[n.id].status !== 'pending') continue; const ins = outEdges.filter((e) => e.to === n.id && !e.back && e.trigger); if (!ins.length) continue;
      if (ins.every((e) => edgeState[e.id].s === 'skipped')) { state[n.id] = { status: 'skipped', runs: 0 }; changed = true; for (const o of outEdges.filter((e) => e.from === n.id)) if (edgeState[o.id].s === 'pending') edgeState[o.id] = { s: 'skipped' }; }
    }
  }
  // a step that is not part of the latest pass but finished in an earlier one: "done earlier" (not "waiting")
  const lastOf = new Map(); for (const r of runs) { const o = lastOf.get(r.gnode); if (!o || r.startedAt > o.startedAt) lastOf.set(r.gnode, r); }
  for (const n of outNodes) if (state[n.id].status === 'pending') { const r = lastOf.get(n.id); if (r && norm(r) === 'done') { const rs = runs.filter((x) => x.gnode === n.id && x.startedAt >= r.startedAt - 1000 && x.startedAt <= (r.endedAt || r.startedAt)); const cost = rs.reduce((x, y) => x + (+y.costUsd || 0), 0); state[n.id] = { status: 'done', stale: true, runs: 0, startedAt: r.startedAt, endedAt: r.endedAt || null, ...(r.model ? { model: r.model } : {}), ...(cost > 0 ? { cost: Math.round(cost * 1e4) / 1e4 } : {}) }; } }
  { const sS = state[startId]; if (finId && state[finId]?.status === 'pending' && sS?.status === 'done' && sS.stale) state[finId] = { status: 'done', stale: true, runs: 0, startedAt: sS.startedAt, endedAt: sS.endedAt, via: 'chain' }; }
  // the state of each drawn wire (a bundle): taken when any of its wires was used
  const members = new Map(); for (const e of outEdges) { const b = S.bundleOf.get(e.id); (members.get(b) || members.set(b, []).get(b)).push(edgeState[e.id]); }
  const bundledState = {};
  for (const b of S.bundles) {
    const sts = members.get(b.id) || []; const taken = sts.filter((x) => x.s === 'taken');
    bundledState[b.id] = taken.length ? { s: 'taken', n: Math.max(...taken.map((x) => x.n || 1)), at: Math.max(...taken.map((x) => x.at || 0)) } : sts.length && sts.every((x) => x.s === 'skipped') ? { s: 'skipped' } : { s: 'pending' };
    if (b.count > 1) bundledState[b.id].ps = sts.map((x) => (x.s === 'taken' ? 't' : x.s === 'skipped' ? 's' : 'p')).join('');
  }
  const real = outNodes.filter((n) => !n.passive); const count = (x) => real.filter((n) => state[n.id].status === x).length;
  const summary = { nodes: real.length, running: count('running'), done: real.filter((n) => state[n.id].status === 'done' && !state[n.id].stale).length, earlier: real.filter((n) => state[n.id].stale).length, failed: count('failed') + count('stopped'), skipped: count('skipped'), pending: count('pending') };
  const g = { ...base, empty: false, ...(S.tooBig ? { tooBig: true } : {}), state, edgeState: bundledState, pass, summary, soon };
  g.stamp = sha([S.layoutKey, state, bundledState, pass?.live ? { ...pass, end: 0 } : pass, summary]); return g; // (a live pass's end is "now": not a change)
}
