import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { ViewportPortal, useReactFlow } from '@xyflow/react';

// Painting layer for the node canvas: Text, Rectangle, Circle, Pen. Shapes live in flow coordinates (they pan/zoom with the
// nodes) and are stored in project.annotations. Select tool: click a shape to select, drag to move, Delete to remove.
export const COLORS = ['#f5f5f7', '#7c5cff', '#2dd4bf', '#fbbf24', '#ff5c7a'];
const HINT = { text: 'Click on the canvas, type, press Enter', rect: 'Drag to draw a rectangle', circle: 'Drag to draw a circle (Shift = perfect circle)', pen: 'Drag to draw freehand', reroute: 'Click where the Rerouter should go' };
const SIZE = 3; const FONT = 22;
const uid = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function bbox(a) {
  if (a.type === 'text') return { x: a.x, y: a.y, w: Math.max(20, a.text.length * FONT * 0.6), h: FONT * 1.3 };
  if (a.type === 'pen') { const xs = a.points.map((p) => p[0]); const ys = a.points.map((p) => p[1]); const x = Math.min(...xs); const y = Math.min(...ys); return { x: a.x + x, y: a.y + y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; }
  return { x: a.x, y: a.y, w: a.w, h: a.h };
}

function Shape({ a, selected, onDown }) {
  const common = { fill: 'none', stroke: a.color, strokeWidth: a.size || SIZE, strokeLinecap: 'round', strokeLinejoin: 'round' };
  const hit = { fill: 'none', stroke: 'transparent', strokeWidth: 16, style: { pointerEvents: 'stroke', cursor: 'move' }, onPointerDown: onDown };
  let body = null; let hitEl = null;
  if (a.type === 'rect') { body = <rect x={a.x} y={a.y} width={a.w} height={a.h} rx={4} {...common} />; hitEl = <rect x={a.x} y={a.y} width={a.w} height={a.h} {...hit} />; }
  else if (a.type === 'circle') { const p = { cx: a.x + a.w / 2, cy: a.y + a.h / 2, rx: a.w / 2, ry: a.h / 2 }; body = <ellipse {...p} {...common} />; hitEl = <ellipse {...p} {...hit} />; }
  else if (a.type === 'pen') { const d = a.points.map((p, i) => `${i ? 'L' : 'M'}${a.x + p[0]} ${a.y + p[1]}`).join(' '); body = <path d={d} {...common} />; hitEl = <path d={d} {...hit} />; }
  else if (a.type === 'text') body = <text x={a.x} y={a.y} fontSize={FONT} fill={a.color} dominantBaseline="hanging" style={{ pointerEvents: 'all', cursor: 'move', userSelect: 'none', fontFamily: 'inherit' }} onPointerDown={onDown}>{a.text}</text>;
  const b = selected ? bbox(a) : null;
  return (<g className="nopan nodrag">{body}{hitEl}{b && <rect x={b.x - 6} y={b.y - 6} width={b.w + 12} height={b.h + 12} fill="none" stroke="#7c5cff" strokeWidth={1.5} strokeDasharray="5 4" style={{ pointerEvents: 'none' }} />}</g>);
}

export default function Annotations({ items, onChange, onSelectShape, tool, setTool, onPlaceReroute }) {
  const rf = useReactFlow();
  const [color, setColor] = useState(COLORS[0]);
  const [draft, setDraft] = useState(null); const [sel, setSel] = useState(null); const [drag, setDrag] = useState(null); const [typing, setTyping] = useState(null);
  const origin = useRef(null); const textAt = useRef(null); const cancelText = useRef(false);
  const flowPos = (e) => rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
  const rel = (e) => { const r = e.currentTarget.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  useEffect(() => {
    const k = (e) => {
      if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'Escape') { setTool('select'); setSel(null); setTyping(null); }
      else if (sel && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); e.stopPropagation(); onChange(items.filter((a) => a.id !== sel)); setSel(null); }
    };
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
  }, [sel, items, onChange]);
  useEffect(() => { if (sel && !items.some((a) => a.id === sel)) setSel(null); }, [items, sel]); // e.g. after undo
  // a click anywhere else (a node, the canvas, a panel) drops the shape selection, so Delete acts on the node again
  useEffect(() => {
    if (!sel) return undefined;
    const d = (e) => { if (!e.target.closest?.('.paint-svg, .paint-bar')) setSel(null); };
    window.addEventListener('pointerdown', d, true); return () => window.removeEventListener('pointerdown', d, true);
  }, [sel]);

  // ---- drawing (capture layer, active for every tool except select) ----
  const down = (e) => {
    if (e.button !== 0) return;
    const p = flowPos(e);
    if (tool === 'reroute') { onPlaceReroute?.(p); setTool('select'); return; } // a Rerouter is not a shape: it is placed where you click
    if (tool === 'text') { textAt.current = { ...rel(e), fx: p.x, fy: p.y, value: '' }; return; } // the input opens on pointer-up, so this click can't steal its focus
    e.currentTarget.setPointerCapture(e.pointerId); origin.current = p;
    setDraft(tool === 'pen' ? { id: uid(), type: 'pen', x: p.x, y: p.y, points: [[0, 0]], color, size: SIZE } : { id: uid(), type: tool, x: p.x, y: p.y, w: 0, h: 0, color, size: SIZE });
  };
  const move = (e) => {
    if (!draft) return; const p = flowPos(e); const o = origin.current;
    if (draft.type === 'pen') { const last = draft.points[draft.points.length - 1]; const q = [p.x - o.x, p.y - o.y]; if (Math.hypot(q[0] - last[0], q[1] - last[1]) * rf.getZoom() < 2) return; setDraft({ ...draft, points: [...draft.points, q] }); return; }
    let dx = p.x - o.x; let dy = p.y - o.y;
    if (draft.type === 'circle' && e.shiftKey) { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * m; dy = Math.sign(dy || 1) * m; }
    setDraft({ ...draft, x: Math.min(o.x, o.x + dx), y: Math.min(o.y, o.y + dy), w: Math.abs(dx), h: Math.abs(dy) });
  };
  const up = () => {
    if (tool === 'text' && textAt.current) { cancelText.current = false; setTyping(textAt.current); textAt.current = null; return; }
    if (!draft) return; const d = draft; setDraft(null);
    const tiny = d.type === 'pen' ? d.points.length < 2 : d.w < 4 && d.h < 4; if (tiny) return;
    onChange([...items, d]); setSel(d.id); setTool('select');
  };
  const commitText = () => {
    const t = typing; setTyping(null); if (cancelText.current || !t || !t.value.trim()) return; // Esc cancels (the blur that follows must not commit)
    const a = { id: uid(), type: 'text', x: t.fx, y: t.fy, text: t.value.trim(), color, size: SIZE }; onChange([...items, a]); setSel(a.id); setTool('select');
  };
  const wheel = (e) => { rf.zoomTo(Math.min(2, Math.max(0.2, rf.getZoom() * (e.deltaY < 0 ? 1.1 : 0.9))), { duration: 0 }); };

  // ---- select tool: move shapes ----
  const startDrag = (a) => (e) => {
    if (tool !== 'select' || e.button !== 0) return;
    e.stopPropagation(); setSel(a.id); onSelectShape?.();
    const p = flowPos(e); const el = e.currentTarget; el.setPointerCapture?.(e.pointerId);
    const mv = (ev) => { const q = flowPos(ev); setDrag({ id: a.id, dx: q.x - p.x, dy: q.y - p.y }); };
    const end = (ev) => {
      el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', end);
      const q = flowPos(ev); const dx = q.x - p.x; const dy = q.y - p.y; setDrag(null);
      if (Math.abs(dx) + Math.abs(dy) > 0.5) onChange(items.map((s) => (s.id === a.id ? { ...s, x: s.x + dx, y: s.y + dy } : s)));
    };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', end);
  };

  const shown = items.map((a) => (drag && drag.id === a.id ? { ...a, x: a.x + drag.dx, y: a.y + drag.dy } : a));
  return (<>
    <ViewportPortal>
      <svg className="paint-svg" width="1" height="1" style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
        {shown.map((a) => <Shape key={a.id} a={a} selected={a.id === sel} onDown={startDrag(a)} />)}
        {draft && <Shape a={draft} />}
      </svg>
    </ViewportPortal>
    {tool !== 'select' && <div className={`paint-capture ${tool}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onWheel={wheel}>
      {typing && <input autoFocus className="paint-input" style={{ left: typing.x, top: typing.y, color }} value={typing.value} placeholder="Type, Enter to place"
        onPointerDown={(e) => e.stopPropagation()} onChange={(e) => setTyping({ ...typing, value: e.target.value })} onBlur={commitText}
        onKeyDown={(e) => { if (e.key === 'Enter') commitText(); else if (e.key === 'Escape') { cancelText.current = true; setTyping(null); } }} />}
    </div>}
    {(tool !== 'select' || sel) && <div className="paint-bar" onPointerDown={(e) => e.stopPropagation()}>
      <span className="pb-hint">{tool !== 'select' ? HINT[tool] : 'Drag to move · Delete to remove'}</span>
      {tool !== 'reroute' && <><span className="pb-sep" />
      {COLORS.map((c) => <button key={c} className={`pb-col ${c === color ? 'on' : ''}`} style={{ background: c }} title="Color" onClick={() => { setColor(c); if (sel) onChange(items.map((a) => (a.id === sel ? { ...a, color: c } : a))); }} />)}
      <span className="pb-sep" />
      <button className="pb" title="Delete selected (Delete)" disabled={!sel} onClick={() => { onChange(items.filter((a) => a.id !== sel)); setSel(null); }}><Icon name="trash" /></button></>}
      <button className="pb pb-done" title="Done (Esc)" onClick={() => { setTool('select'); setSel(null); setTyping(null); }}><Icon name="check" /> Done</button>
    </div>}
  </>);
}
