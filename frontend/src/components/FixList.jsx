import React, { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { api, fixlistFrameUrl } from '../lib/api.js';
import { parseTime, showTime } from '../lib/clock.js';
import { previewSeconds } from '../lib/previewClock.js';
import { toast } from '../lib/notify.jsx';
import { nodeTitle } from '../lib/graph.js';

// The FIX LIST: "Suggest changes" in its Accumulative mode. You add changes (a time + a description) while you watch the video, then press
// "Fix list": the server goes through them one by one (backend/src/lib/executors/fixlist.js). One list per project, shared with the web page.

// "Accumulative" is a browser preference shared by the whole-video and the node panels
const KEY = 'sf.fixlist.acc';
const readAcc = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export function useAccumulative() {
  const [on, setOn] = useState(readAcc);
  useEffect(() => { const h = () => setOn(readAcc()); window.addEventListener('sf-fixlist-acc', h); return () => window.removeEventListener('sf-fixlist-acc', h); }, []);
  return [on, (v) => { try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* storage blocked */ } setOn(v); window.dispatchEvent(new Event('sf-fixlist-acc')); }];
}
export const AccSwitch = ({ on, set, disabled }) => (<label className={`check fixl-acc${disabled ? ' dim' : ''}`} title="Collect several changes first (each with its time), watch the whole video, then fix them one by one with “Fix list”.">
  <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} /> <span><Icon name="list" /> Accumulative <span className="muted small">(collect changes, then fix them one by one)</span></span></label>);

// the list from the server: reloaded when it changes, and while something in it is moving (a picture being taken, a run fixing items)
export function useFixList(pid, runs) {
  const [list, setList] = useState({ items: [], fps: null, running: false }); const [err, setErr] = useState(''); const alive = useRef(true);
  const load = useCallback(() => (!pid ? Promise.resolve(null) : api.fixlist(pid)).then((l) => { if (l && alive.current) { setList(l); setErr(''); } return l; }).catch((e) => { if (alive.current) setErr(e.message); }), [pid]);
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, [load]);
  const sig = (runs || []).filter((r) => r.kind === 'fixlist').map((r) => `${r.id}${r.status}`).join();
  useEffect(() => { load(); }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps -- a fix-list run started or ended
  const moving = list.items.some((i) => i.frameState === 'pending' || i.status === 'running') || (runs || []).some((r) => r.kind === 'fixlist' && r.status === 'running');
  useEffect(() => { if (!moving) return undefined; const t = setInterval(load, 1800); return () => clearInterval(t); }, [moving, load]);
  return { list, err, reload: load };
}

const STATUS = { waiting: 'waiting', running: 'fixing…', done: 'done', failed: 'failed' };
export function itemWhen(it, list, nodes) { // "01:12.4 · frame 2172" / "00:02–00:04 in Intro" / "general"
  const fps = it.fps || list.fps; const fr = (s) => (fps ? ` · frame ${Math.round(s * fps)}` : '');
  if (it.at == null) return 'general';
  const inNode = it.base === 'node' ? ` in ${nodeTitle(nodes.find((n) => n.id === it.node) || { id: it.node || '?', data: {} })}` : '';
  return `${showTime(it.at)}${it.end > it.at ? `–${showTime(it.end)}` : fr(it.at)}${inNode}`;
}
function scopeOf(it, nodes) {
  if (it.send === 'all') return { label: 'every node', tip: it.at == null ? 'A general change: every node’s scene agent applies it where it is relevant.' : 'Every node’s scene agent applies this where it is relevant.' };
  const n = it.node && nodes.find((x) => x.id === it.node);
  if (n) return { label: nodeTitle(n), tip: 'Only this node’s scene agent is asked (cheaper).' };
  if (it.frameState === 'pending') return { label: 'finding the node…', tip: 'A picture of that moment is being taken; it also tells which node shows it.' };
  return { label: 'every node', tip: 'No single node shows that moment (or its picture could not be taken): every node is asked.' };
}

function Row({ pid, it, i, n, list, nodes, reload, go, locked }) {
  const [edit, setEdit] = useState(false);
  const sc = scopeOf(it, nodes);
  if (edit) return <Edit {...{ pid, it, list, nodes, reload, close: () => setEdit(false) }} />;
  const url = it.frameState === 'ready' ? fixlistFrameUrl(pid, it.id, it.updatedAt) : null;
  return (<li className={`fixl-it ${it.status}`} data-id={it.id}>
    <div className="fixl-th" title={it.frameState === 'failed' ? `The picture could not be taken: ${it.frameError || ''}` : it.frameState === 'pending' ? 'Taking a picture of that moment…' : it.frameState === 'ready' ? 'The picture the agent will see (taken when you added this)' : 'No time: no picture'}>
      {url ? <img src={url} alt="" loading="lazy" /> : <span className={`fixl-ph${it.frameState === 'pending' ? ' spin' : ''}`}><Icon name={it.frameState === 'pending' ? 'refresh' : 'image'} /></span>}
    </div>
    <div className="fixl-main">
      <div className="fixl-meta"><span className="pill fixl-when"><Icon name="timer" /> {itemWhen(it, list, nodes)}</span><span className="pill fixl-scope" title={sc.tip}>{sc.label}</span><span className={`chip fixl-st ${it.status}`}>{STATUS[it.status] || it.status}</span></div>
      <div className="fixl-text">{it.text}</div>
    </div>
    <div className="fixl-act">
      <button className="mini" title="Move up" disabled={locked || i === 0} onClick={() => go(it.id, -1)}><Icon name="up" /></button>
      <button className="mini" title="Move down" disabled={locked || i === n - 1} onClick={() => go(it.id, 1)}><Icon name="down" /></button>
      <button className="mini" title="Edit" disabled={it.status === 'running'} onClick={() => setEdit(true)}><Icon name="edit" /></button>
      <button className="mini danger" title="Remove from the list" disabled={it.status === 'running'} onClick={() => api.fixlistRemove(pid, it.id).then(reload).catch((e) => toast('Could not remove', e.message, 'error'))}><Icon name="trash" /></button>
    </div>
    {it.error && <div className="err small fixl-err" title="Why this change could not be fixed. It stays in the list: press Fix list to try again.">{it.error}</div>}
  </li>);
}

function Edit({ pid, it, list, nodes, reload, close }) {
  const [text, setText] = useState(it.text); const [at, setAt] = useState(it.at == null ? '' : showTime(it.at)); const [end, setEnd] = useState(it.end > it.at ? showTime(it.end) : '');
  const [send, setSend] = useState(it.send); const [pic, setPic] = useState(!!it.includeFrame); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const a = parseTime(at); const b = parseTime(end); const timeBad = (at.trim() && a == null) || (end.trim() && (b == null || a == null || b <= a));
  const now = (set) => { const s = previewSeconds(); if (s == null) { toast('Open the live preview first', 'Play or scrub the preview, then press “now”.', 'error'); return; } set(showTime(s)); };
  const save = async () => {
    if (!text.trim()) { setErr('Describe the change.'); return; } if (timeBad) { setErr('Enter valid times, e.g. 72.4 or 01:12.4 (the end must come after the start).'); return; }
    setBusy(true); setErr('');
    try { await api.fixlistUpdate(pid, it.id, { text: text.trim(), at: at.trim() ? a : null, ...(it.base === 'node' ? { end: end.trim() ? b : null } : { send: at.trim() ? send : 'all' }), includeFrame: pic }); await reload(); close(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (<li className="fixl-it fixl-edit" data-id={it.id}>
    <div className="fixl-form">
      <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-label="Change" />
      <div className="row"><label className="inline grow">{it.base === 'node' ? 'At / from' : 'At'}<input value={at} placeholder="empty = general" onChange={(e) => setAt(e.target.value)} aria-label="At" /></label><button className="mini" title="Use the live preview's current time" onClick={() => now(setAt)}><Icon name="pin" /> now</button></div>
      {it.base === 'node' && <div className="row"><label className="inline grow">Until <span className="muted small">(optional)</span><input value={end} placeholder="empty = one frame" onChange={(e) => setEnd(e.target.value)} aria-label="Until" /></label><button className="mini" onClick={() => now(setEnd)}><Icon name="pin" /> now</button></div>}
      {it.base === 'video' && at.trim() && <label className="inline">Send to<select value={send} onChange={(e) => setSend(e.target.value)} aria-label="Send to"><option value="node">Only the node showing that moment</option><option value="all">Every node</option></select></label>}
      {at.trim() && !(it.base === 'node' && end.trim()) && <label className="check"><input type="checkbox" checked={pic} onChange={(e) => setPic(e.target.checked)} /> <span><Icon name="image" /> Show the agent a picture of that moment</span></label>}
      {err && <div className="err small">{err}</div>}
      <div className="row"><button className="primary" disabled={busy || !text.trim() || timeBad} onClick={save}>Save</button><button disabled={busy} onClick={close}>Cancel</button></div>
    </div>
  </li>);
}

// Hold-to-confirm for the destructive button: the first click arms it, the second (within 3 s) does it
function Confirm({ label, armed, onGo, disabled, title }) {
  const [on, setOn] = useState(false); useEffect(() => { if (!on) return undefined; const t = setTimeout(() => setOn(false), 3000); return () => clearTimeout(t); }, [on]);
  return <button className={`mini${on ? ' danger' : ''}`} disabled={disabled} title={title} onClick={() => { if (on) { setOn(false); onGo(); } else setOn(true); }}>{on ? armed : label}</button>;
}

// node: show (and fix) only the items of this node (the node panel); nodes: the project's nodes (titles); onFix: starts the run (with the models of this panel)
export function FixListView({ pid, hook, nodes, node, onFix, busy }) {
  const { list, err, reload } = hook; const [fixing, setFixing] = useState(false);
  const all = list.items; const shown = node ? all.filter((i) => i.send === 'node' && i.node === node) : all;
  const waiting = shown.filter((i) => i.status === 'waiting' || i.status === 'failed'); const running = list.running || all.some((i) => i.status === 'running');
  const go = async (id, d) => { // swap with the neighbour (inside what is shown), keeping everything else where it is
    const ids = all.map((i) => i.id); const vis = shown.map((i) => i.id); const k = vis.indexOf(id); const o = vis[k + d]; if (o == null) return;
    const x = ids.indexOf(id); const y = ids.indexOf(o); [ids[x], ids[y]] = [ids[y], ids[x]];
    try { await api.fixlistReorder(pid, ids); await reload(); } catch (e) { toast('Could not move', e.message, 'error'); }
  };
  const clearBy = async (which) => { // the node panel clears only its own items; the video panel clears the project's list
    try { if (!node) await api.fixlistClear(pid, which); else for (const it of shown) if (it.status !== 'running' && (which === 'all' || it.status === 'done')) await api.fixlistRemove(pid, it.id); await reload(); }
    catch (e) { toast('Could not clear', e.message, 'error'); }
  };
  const fix = async () => { setFixing(true); try { const ok = await onFix(); if (ok !== false) setTimeout(reload, 400); } finally { setFixing(false); } };
  return (<div className="fixl-list" aria-label="Fix list">
    <div className="fixl-head"><b><Icon name="list" /> Fix list</b><span className="pill">{shown.length}</span><span className="muted small grow">{node ? 'Changes for this node' : 'Changes collected for the video'} · fixed one by one, in this order</span></div>
    {err && <div className="err small">{err}</div>}
    {!shown.length && <div className="muted small fixl-none">Nothing in the list yet. Describe a change above and press <b>Add to list</b>.</div>}
    {shown.length > 0 && <ul className="cards fixl-items">{shown.map((it, i) => <Row key={it.id} {...{ pid, it, i, n: shown.length, list, nodes, reload, go, locked: running }} />)}</ul>}
    {shown.length > 0 && <div className="row fixl-foot">
      <button className="primary grow" disabled={!waiting.length || running || busy || fixing} title={running ? 'The list is being fixed right now' : busy ? 'Wait for the running generation to finish' : ''} onClick={fix}><Icon name="play" /> {running ? 'Fixing…' : `Fix list (${waiting.length})`}</button>
      <Confirm label="Clear finished" armed="Clear finished?" disabled={running || !shown.some((i) => i.status === 'done')} onGo={() => clearBy('finished')} />
      <Confirm label="Clear all" armed="Really clear all?" disabled={running} onGo={() => clearBy('all')} />
    </div>}
  </div>);
}
