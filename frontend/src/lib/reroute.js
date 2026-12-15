// Rerouters: little junction boxes that only change how wires are DRAWN ("cable management"). They are not nodes and the backend never sees them:
//   project.reroutes = [{ id, x, y, inSide, outSide, order? }]   where the box is, which side wires arrive at / leave from, the order of its lanes
//   edge.data.via    = [rerouterId, ...]                          the junctions this wire is drawn through, in order (the wire itself still goes source -> target)
// The wire's source and target stay exactly what they were, so the logic, the engine and the export are untouched; an app without this feature draws a straight wire.
import { createContext } from 'react';
import { getSmoothStepPath } from '@xyflow/react';

export const RerouteCtx = createContext(null);
export const SIDES = ['left', 'top', 'right', 'bottom'];
export const ARROW = { left: '←', top: '↑', right: '→', bottom: '↓' };
export const GAP = 16; // distance between two lanes (flow pixels)
export const rrSize = (lanes) => Math.max(56, (Math.max(1, lanes) + 1) * GAP); // the box is a square (at least 56) that grows with its lanes

// edge ids drawn through a rerouter, in lane order: the saved order first, then the rest by id
export function lanesOf(rr, edges) {
  const through = edges.filter((e) => Array.isArray(e.data?.via) && e.data.via.includes(rr.id)).map((e) => e.id);
  const have = new Set(through); const first = (rr.order || []).filter((id) => have.has(id)); const seen = new Set(first);
  return [...first, ...through.filter((id) => !seen.has(id)).sort()];
}
// id -> rerouter with its lanes and size (rebuilt when the rerouters or the wires change)
export function buildRerouteView(reroutes = [], edges = []) {
  const m = new Map();
  for (const r of reroutes) { const lanes = lanesOf(r, edges); m.set(r.id, { ...r, inSide: SIDES.includes(r.inSide) ? r.inSide : 'left', outSide: SIDES.includes(r.outSide) ? r.outSide : 'right', lanes, size: rrSize(lanes.length) }); }
  return m;
}
// where lane i of a rerouter meets a side
export function pin(r, side, i) {
  const o = (r.size - (Math.max(1, r.lanes.length) - 1) * GAP) / 2 + i * GAP; // lanes are centred on the side
  return side === 'left' ? { x: r.x, y: r.y + o } : side === 'right' ? { x: r.x + r.size, y: r.y + o } : side === 'top' ? { x: r.x + o, y: r.y } : { x: r.x + o, y: r.y + r.size };
}
// the wire's drawing: source -> (in pin, out pin of each rerouter) -> target, every hop a rounded right-angle path
export function routedPath(p, via, edgeId, view) {
  const hops = (via || []).map((id) => view?.get(id)).filter(Boolean).map((r) => ({ r, lane: Math.max(0, r.lanes.indexOf(edgeId)) }));
  if (!hops.length) return null;
  let from = { x: p.sourceX, y: p.sourceY, pos: p.sourcePosition }; let d = '';
  const hop = (a, b) => { d += getSmoothStepPath({ sourceX: a.x, sourceY: a.y, sourcePosition: a.pos, targetX: b.x, targetY: b.y, targetPosition: b.pos, borderRadius: 8, offset: 16 })[0]; };
  for (const { r, lane } of hops) { hop(from, { ...pin(r, r.inSide, lane), pos: r.inSide }); from = { ...pin(r, r.outSide, lane), pos: r.outSide }; }
  hop(from, { x: p.targetX, y: p.targetY, pos: p.targetPosition });
  return d;
}
// add / remove a wire to / from a rerouter's route (edges: project.edges -> new edges)
export function toggleVia(edges, edgeId, rrId) {
  return edges.map((e) => { if (e.id !== edgeId) return e; const via = Array.isArray(e.data?.via) ? e.data.via : []; const next = via.includes(rrId) ? via.filter((x) => x !== rrId) : [...via, rrId];
    const { via: _drop, ...rest } = e.data || {}; return { ...e, data: next.length ? { ...rest, via: next } : (Object.keys(rest).length ? rest : undefined) }; });
}
export const dropRerouter = (project, id) => ({ ...project, reroutes: (project.reroutes || []).filter((r) => r.id !== id), edges: project.edges.map((e) => (e.data?.via?.includes(id) ? toggleVia([e], e.id, id)[0] : e)) });
