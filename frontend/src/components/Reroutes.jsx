import React, { useEffect } from 'react';
import { ViewportPortal, useReactFlow } from '@xyflow/react';
import Icon from './Icon.jsx';
import { SIDES, ARROW, pin, toggleVia, dropRerouter } from '../lib/reroute.js';

// The picture in the middle of a Rerouter: a line that comes in at the In side and leaves at the Out side (an arrow), so the box says what it does.
const AXIS = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
function Glyph({ r }) {
  const S = r.size; const c = S / 2; const k = S * 0.26; const a = AXIS[r.inSide]; const b = AXIS[r.outSide]; const same = r.inSide === r.outSide;
  const along = (v, s) => [v[1] ? s : 0, v[0] ? s : 0]; // a step along the side (perpendicular to its normal)
  const p0 = [c + a[0] * (c - k) + (same ? along(a, -S * 0.16)[0] : 0), c + a[1] * (c - k) + (same ? along(a, -S * 0.16)[1] : 0)];
  const p1 = [c + b[0] * (c - k) + (same ? along(b, S * 0.16)[0] : 0), c + b[1] * (c - k) + (same ? along(b, S * 0.16)[1] : 0)];
  const ctl = same ? [c - a[0] * S * 0.06, c - a[1] * S * 0.06] : [c, c];
  const ah = 4.5; const tip = [p1[0] + b[0] * 2, p1[1] + b[1] * 2]; const n = [-b[1], b[0]]; // chevron at the Out end, pointing out
  const head = `M${tip[0] - b[0] * ah + n[0] * ah} ${tip[1] - b[1] * ah + n[1] * ah} L${tip[0]} ${tip[1]} L${tip[0] - b[0] * ah - n[0] * ah} ${tip[1] - b[1] * ah - n[1] * ah}`;
  const gid = `rrg-${r.id}`;
  return (<svg className="rr-glyph" width={S} height={S} viewBox={`0 0 ${S} ${S}`} aria-hidden="true">
    <defs><linearGradient id={gid} gradientUnits="userSpaceOnUse" x1={p0[0]} y1={p0[1]} x2={p1[0] + 0.01} y2={p1[1] + 0.01}><stop offset="0" stopColor="var(--rr-in)" /><stop offset="1" stopColor="var(--rr-out)" /></linearGradient></defs>
    <path d={`M${p0[0]} ${p0[1]} Q${ctl[0]} ${ctl[1]} ${p1[0]} ${p1[1]}`} fill="none" stroke={`url(#${gid})`} strokeWidth="2.4" strokeLinecap="round" />
    <path d={head} fill="none" stroke="var(--rr-out)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>);
}

// The Rerouter boxes (drawn above the wires) and the bar to set one up. Nothing here is a node: see lib/reroute.js.
// Select a box -> pick which side wires arrive at / leave from, switch on "Pick wires" and click the wires to run through it, reorder its lanes.
export default function Reroutes({ project, view, change, snapshot, sel, setSel, pick, setPick, titleOf }) {
  const rf = useReactFlow(); const items = project.reroutes || []; const cur = sel ? view.get(sel) : null;
  const flowPos = (e) => rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
  const patch = (id, o, persist = true, rec = true) => change((p) => ({ ...p, reroutes: (p.reroutes || []).map((r) => (r.id === id ? { ...r, ...o } : r)) }), persist, rec);

  useEffect(() => { if (sel && !view.has(sel)) { setSel(null); setPick(false); } }, [view, sel]); // e.g. after undo
  useEffect(() => {
    if (!sel) return undefined;
    const k = (e) => {
      if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'Escape') { setSel(null); setPick(false); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); change((p) => dropRerouter(p, sel)); setSel(null); setPick(false); }
    };
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
  }, [sel]);

  const startDrag = (r) => (e) => {
    if (e.button !== 0) return; e.stopPropagation(); setSel(r.id);
    const p0 = flowPos(e); const el = e.currentTarget; el.setPointerCapture?.(e.pointerId); let moved = false;
    const mv = (ev) => { const q = flowPos(ev); if (!moved) { if (Math.abs(q.x - p0.x) + Math.abs(q.y - p0.y) < 2) return; moved = true; snapshot(); } patch(r.id, { x: Math.round(r.x + q.x - p0.x), y: Math.round(r.y + q.y - p0.y) }, false); };
    const end = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', end); if (moved) change((p) => p, true, false); }; // one save, no extra undo step
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', end);
  };
  const WORD = { left: 'the left', top: 'the top', right: 'the right', bottom: 'the bottom' };
  const side = (key, label, hint) => (<span className={`rr-field ${key === 'inSide' ? 'in' : 'out'}`}><span className="rr-sides" title={hint}>
    {SIDES.map((s) => <button key={s} className={`rr-edge ${s} ${cur[key] === s ? 'on' : ''}`} title={`${hint} ${WORD[s]}`} onClick={() => patch(cur.id, { [key]: s })} />)}
    <i className={`rr-mid ${cur[key]}`}>{ARROW[key === 'inSide' ? ({ left: 'right', right: 'left', top: 'bottom', bottom: 'top' })[cur[key]] : cur[key]]}</i></span><span className="rr-lbl">{label}</span></span>);
  const edgeOf = (id) => project.edges.find((e) => e.id === id);
  const move = (i, d) => { const o = [...cur.lanes]; const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; patch(cur.id, { order: o }); };

  return (<>
    <ViewportPortal>
      {items.map((it) => { const r = view.get(it.id); if (!r) return null; const on = sel === r.id; const n = Math.max(1, r.lanes.length);
        return (<div key={r.id} className={`rr nopan nodrag ${on ? 'sel' : ''}`} style={{ left: r.x, top: r.y, width: r.size, height: r.size }} onPointerDown={startDrag(r)} title="Rerouter: drag to move, click to set up">
          <Glyph r={r} />
          {Array.from({ length: n }, (_, i) => { const a = pin(r, r.inSide, i); const b = pin(r, r.outSide, i); const used = i < r.lanes.length;
            return (<React.Fragment key={i}><i className={`rr-pin in ${used ? 'used' : ''}`} style={{ left: a.x - r.x - 1.5, top: a.y - r.y - 1.5 }} /><i className={`rr-pin out ${used ? 'used' : ''}`} style={{ left: b.x - r.x - 1.5, top: b.y - r.y - 1.5 }} /></React.Fragment>); })}
        </div>); })}
    </ViewportPortal>
    {cur && <div className="rr-bar paint-bar" onPointerDown={(e) => e.stopPropagation()}>
      <span className="rr-title"><b>Rerouter</b><small>{cur.lanes.length} wire{cur.lanes.length === 1 ? '' : 's'}</small></span><span className="pb-sep" />
      {side('inSide', 'In', 'Wires arrive from')}<span className="rr-flow">→</span>{side('outSide', 'Out', 'Wires leave toward')}<span className="pb-sep" />
      <button className={`pb rr-pick ${pick ? 'on' : ''}`} title="Click wires on the canvas to run them through this rerouter (click again to remove)" onClick={() => setPick(!pick)}>{pick ? 'Click wires…' : '+ Add wires'}</button>
      <button className="pb" title="Delete this rerouter (the wires stay connected, drawn straight again)" onClick={() => { change((p) => dropRerouter(p, cur.id)); setSel(null); setPick(false); }}><Icon name="trash" /></button>
      <button className="pb pb-done" title="Done (Esc)" onClick={() => { setSel(null); setPick(false); }}><Icon name="check" /> Done</button>
      {cur.lanes.length > 0 && <div className="rr-lanes">{cur.lanes.map((id, i) => { const e = edgeOf(id); if (!e) return null;
        return (<div key={id} className="rr-lane"><span className="rr-n">{i + 1}</span><span className="rr-t">{titleOf(e.source)} → {titleOf(e.target)}</span>
          <button className="pb" disabled={i === 0} title="Move up" onClick={() => move(i, -1)}><Icon name="chevron-up" /></button><button className="pb" disabled={i === cur.lanes.length - 1} title="Move down" onClick={() => move(i, 1)}><Icon name="chevron-down" /></button>
          <button className="pb rr-x" title="Take this wire out of the rerouter" onClick={() => change((p) => ({ ...p, edges: toggleVia(p.edges, id, cur.id) }))}><Icon name="x" /></button></div>); })}</div>}
    </div>}
  </>);
}
