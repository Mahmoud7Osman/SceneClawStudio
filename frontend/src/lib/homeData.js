// Data behind the Home page. Nothing here is new on the server: every number comes from what the studio already exposes
// (GET /api/projects/:id, /previews, /runs) and is summarised in the browser. Projects are fetched in the background, a few at a time,
// most recently edited first, and kept in a small cache so coming back to Home is instant (it refreshes quietly).
import { useSyncExternalStore } from 'react';
import { api, runsApi } from './api.js';
import { isTool } from './graph.js';
import { toast } from './notify.jsx';
import { copyLink } from './links.js';

const cache = new Map(); // project id -> details (see summarise)
const subs = new Set(); let version = 0;
const emit = () => { version += 1; subs.forEach((f) => f()); };
export const useHomeDetails = () => { useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version); return cache; };

// ---- colours for the little graph drawn on a project without a preview video ----
const GROUP_COLOR = { start: '#34d399', finish: '#fb7185', video: '#8b6cff', media: '#38bdf8', text: '#f5b94b', tool: '#2dd4bf', logic: '#f472b6', other: '#94a3b8' };
const TEXT = new Set(['prompt', 'transcript', 'examples', 'template']); const MEDIA = new Set(['media', 'assets']); const VIDEO = new Set(['video', 'transition']);
const LOGIC = new Set(['variable', 'compare', 'repeat', 'delay', 'iterator', 'listiterator', 'mapiterator', 'truefalse']);
export const groupOf = (n) => (n.type === 'start' ? 'start' : n.type === 'finish' ? 'finish' : VIDEO.has(n.type) ? 'video' : MEDIA.has(n.type) ? 'media' : TEXT.has(n.type) ? 'text' : LOGIC.has(n.type) ? 'logic' : isTool(n) ? 'tool' : 'other');
export const colorOf = (g) => GROUP_COLOR[g] || GROUP_COLOR.other;

const RATIOS = new Set(['16:9', '9:16', '1:1', '4:5', '21:9', '4:3', '3:4']);

// The Web Interface nodes of a project, as the Home page draws them. What the page shows is decided by the wires (the server does the same):
// an input wired to a trigger (Start / a tool's Trigger) is a BUTTON, one wired to anything else is a FIELD, an unwired one is hidden;
// an output (shown on the page) counts once something feeds it.
const isTrigger = (h) => h === 'trigger' || String(h || '').startsWith('trigger-');
function websOf(project) {
  const edges = Array.isArray(project?.edges) ? project.edges : [];
  return (project?.nodes || []).filter((n) => n?.type === 'webapp' && n.id).map((n) => {
    const d = n.data || {}; const nm = (x, fb) => String(x?.name || '').trim() || fb;
    const ins = (Array.isArray(d.inputs) ? d.inputs : []).filter((i) => i?.id).map((i) => {
      const w = edges.filter((e) => e.source === n.id && e.sourceHandle === `out:${i.id}`);
      return { name: nm(i, 'Input'), kind: !w.length ? 'none' : w.some((e) => isTrigger(e.targetHandle)) ? 'button' : 'field' };
    });
    const outs = (Array.isArray(d.outputs) ? d.outputs : []).filter((o) => o?.id && edges.some((e) => e.target === n.id && e.targetHandle === `show:${o.id}`)).map((o) => nm(o, 'Output'));
    return {
      id: n.id, appName: String(d.appName || '').trim(), description: String(d.description || '').trim(), on: d.enabled !== false, improve: d.improve !== false,
      buttons: ins.filter((i) => i.kind === 'button').map((i) => i.name), fields: ins.filter((i) => i.kind === 'field').map((i) => i.name), shows: outs,
      x: +n.position?.x || 0, y: +n.position?.y || 0,
    };
  }).sort((a, b) => a.y - b.y || a.x - b.x);
}

// Runs started per day over the last DAYS days (oldest first, today last), from the run history the studio already keeps: the Home activity chart.
export const DAYS = 14;
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
function runDays(list) {
  const out = Array(DAYS).fill(0); const today = dayStart(Date.now());
  for (const r of list) { const t = +r.startedAt || +r.endedAt || 0; if (!t) continue; const back = Math.round((today - dayStart(t)) / 86400000); if (back >= 0 && back < DAYS) out[DAYS - 1 - back] += 1; }
  return out;
}

// A project JSON is large (every node's settings); keep only what the cards show.
function summarise(project, previews, runs) {
  const nodes = (project?.nodes || []).filter((n) => n && n.position);
  const start = nodes.find((n) => n.type === 'start'); const sd = start?.data || {};
  const rs = project?.settings?.render || {};
  const idx = new Map(); const sketch = { nodes: [], edges: [] };
  nodes.slice(0, 220).forEach((n) => { idx.set(n.id, sketch.nodes.length); sketch.nodes.push({ x: +n.position.x || 0, y: +n.position.y || 0, g: groupOf(n), w: n.type === 'video' ? 240 : 200 }); });
  (project?.edges || []).forEach((e) => { const a = idx.get(e.source), b = idx.get(e.target); if (a != null && b != null) sketch.edges.push([a, b]); });
  const list = Array.isArray(runs) ? runs : [];
  const running = list.filter((r) => r.status === 'running');
  const renders = list.filter((r) => ((r.kind === 'render' && r.scope !== 'node' && !r.draft) || r.kind === 'export') && r.status === 'done' && r.output); // the same videos "Copy link to latest video" counts
  const lastRender = renders.filter((r) => !r.downloadedAt).reduce((a, r) => (!a || (r.endedAt || r.startedAt || 0) > (a.endedAt || a.startedAt || 0) ? r : a), null);
  const lastRun = list.reduce((m, r) => Math.max(m, r.endedAt || r.startedAt || 0), 0);
  const pv = Object.values(previews && typeof previews === 'object' ? previews : {}).filter((x) => x?.url);
  const cover = pv.reduce((a, x) => (!a || x.v > a.v ? x : a), null);
  return {
    at: Date.now(),
    nodeCount: nodes.length, scenes: nodes.filter((n) => n.type === 'video').length,
    ratio: RATIOS.has(sd.ratio) ? sd.ratio : null, size: [720, 1080, 1440, 2160].includes(+sd.size) ? +sd.size : null, fps: +rs.fps > 0 ? +rs.fps : null,
    sketch, cover: cover ? { url: cover.url, v: cover.v } : null,
    running: running.length, runningNow: running[0] ? { label: running[0].label || running[0].kind, progress: +running[0].progress || 0, text: running[0].progressLabel || '' } : null,
    renders: renders.length, lastRender: lastRender ? { id: lastRender.id, at: lastRender.endedAt || lastRender.startedAt, bytes: lastRender.bytes, width: lastRender.width, height: lastRender.height, fps: lastRender.fps } : null,
    agentRuns: list.filter((r) => r.kind === 'agent').length, lastRun, webs: websOf(project), days: runDays(list),
  };
}

export async function loadDetails(id) {
  const [p, pv, rs] = await Promise.allSettled([api.project(id), api.previews(id), runsApi.list(id)]);
  if (p.status !== 'fulfilled') { cache.set(id, { ...(cache.get(id) || {}), at: Date.now(), failed: true }); emit(); return; }
  cache.set(id, summarise(p.value, pv.status === 'fulfilled' ? pv.value : {}, rs.status === 'fulfilled' ? rs.value : []));
  emit();
}

// Background loader: a few requests at a time, in the order given. Details younger than maxAge are not fetched again.
let active = 0; const waiting = []; const queued = new Set();
const pump = () => { while (active < 4 && waiting.length) { const id = waiting.shift(); active += 1; loadDetails(id).catch(() => {}).finally(() => { active -= 1; queued.delete(id); pump(); }); } };
export function requestDetails(ids, maxAge = 45000) {
  for (const id of ids) { const d = cache.get(id); if (queued.has(id) || (d && Date.now() - d.at < maxAge)) continue; queued.add(id); waiting.push(id); }
  pump();
}
export const forgetDetails = (id) => { cache.delete(id); emit(); };

// ---- small helpers ----
export const hashOf = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
export const hueOf = (name) => 232 + (hashOf(String(name)) % 118); // blue → violet → magenta: every project gets its own tint, none clashes with the app

const UNITS = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
const rtf = typeof Intl !== 'undefined' && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' }) : null;
export function ago(ts, now = Date.now()) {
  const t = typeof ts === 'string' ? Date.parse(ts) : +ts; if (!Number.isFinite(t) || t <= 0) return '';
  const s = Math.round((t - now) / 1000); const a = Math.abs(s); if (a < 45) return 'just now';
  for (const [u, sec] of UNITS) if (a >= sec * 0.9 || u === 'minute') { const v = Math.round(s / sec); return rtf ? rtf.format(v, u) : `${Math.abs(v)} ${u}${Math.abs(v) === 1 ? '' : 's'} ago`; }
  return '';
}
export const when = (ts) => { const t = typeof ts === 'string' ? Date.parse(ts) : +ts; return Number.isFinite(t) && t > 0 ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
export const bytesText = (n) => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n || 0} B`);

// ---- what the user keeps in this browser (never in a project): pins, the projects opened last, view choices ----
const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };
export const getPins = () => { const v = read('sf.home.pins', []); return Array.isArray(v) ? v : []; };
export const setPins = (v) => write('sf.home.pins', v);
export const getRecent = () => { const v = read('sf.recent', []); return Array.isArray(v) ? v : []; };
export const getOpened = () => { const v = read('sf.home.opened', {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }; // project id -> when it was last opened here (ms)
export const pushRecent = (id) => { if (!id) return; write('sf.recent', [id, ...getRecent().filter((x) => x !== id)].slice(0, 12)); const o = getOpened(); const keep = Object.entries({ ...o, [id]: Date.now() }).sort((a, b) => b[1] - a[1]).slice(0, 60); write('sf.home.opened', Object.fromEntries(keep)); };
export const getView = () => ({ filter: 'all', sort: 'activity', mode: 'grid', ...(read('sf.home.view', {}) || {}) });
export const setView = (v) => write('sf.home.view', v);

// ---- opening a web interface from Home (no canvas) ----
// The page's link carries a token that only the server knows (POST …/webapp/<node>/doc is the call the node's own panel makes), so it is asked for when you click.
// The tab is opened inside the click (a browser blocks one opened after a wait) and sent to the link once the server answered.
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
async function webLink(pid, nid) {
  const r = await api.webappDoc(pid, nid, {}); if (r?.error || !r?.doc?.url) throw new Error(r?.error || 'The server gave no link for this web interface.');
  if (r.doc.enabled === false) throw new Error('Serving is switched off for this web interface. Turn it on in its node’s side panel.');
  let u; try { u = new URL(r.doc.url); } catch { return r.doc.url; }
  if (LOCAL.has(u.hostname) && !LOCAL.has(location.hostname)) return `${location.origin}${u.pathname}${u.search}`; // opened from another device: "localhost" would be that device
  return r.doc.url;
}
export async function openWeb(pid, nid, name) {
  const w = window.open('about:blank', '_blank');
  try { if (w) { w.document.title = 'Opening…'; w.document.body.style.cssText = 'margin:0;background:#0d1018;color:#9aa3bb;font:15px system-ui;display:grid;place-items:center;height:100vh'; w.document.body.textContent = `Opening ${name || 'the web interface'}…`; } } catch { /* a blocked popup */ }
  try { const url = await webLink(pid, nid); if (w) { w.opener = null; w.location.replace(url); } else window.open(url, '_blank', 'noopener'); }
  catch (e) { try { w?.close(); } catch { /* */ } toast('Could not open the web interface', e.message, 'error'); }
}
export async function copyWeb(pid, nid, name) {
  try { await copyLink(await webLink(pid, nid), 'Web interface link copied', `${name || 'Web interface'}: the link holds its access token, so treat it like a password.`); }
  catch (e) { toast('Could not copy the link', e.message, 'error'); }
}
