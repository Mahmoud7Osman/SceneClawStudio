// PROGRESS GRAPH LAYOUT (pure: no I/O, no state). The workflow from the top (the web interface) to the bottom (Finish): one ROW per depth, and the
// paths that run in parallel (the branches of a condition, steps fed by the same step) sit SIDE BY SIDE in their row.
//
// EVERY wire is drawn, and none hides another:
//  - a wire leaves its step at its own point on the bottom edge and enters the next step at its own point on the top edge;
//  - between two rows it turns on its own TRACK (the gap between the rows grows with the number of tracks it needs);
//  - a wire that skips rows runs down a LANE between the cards. The long wires of one step share one lane (a trunk) and branch off into each
//    step they feed, so a step that feeds six others draws one lane, not six;
//  - a wire that goes back up (a loop) is laid out like the others, then drawn the other way round (dashed, arrow at the top).
// No wire passes behind a card; wires of different steps never run on top of each other.
//
// In:  nodes [{ id, shape, hint }]  (shape: entry | data | condition | loop | start | finish | task; hint: canvas y, for ties)
//      edges [{ id, from, to, port, targetHandle, trunk, count, label }]  (trunk: wires of one step with the same trunk value share a lane)
// Out: { W, H, n: { id: [x, y, w, h] }, e: { id: { p: [[x, y] …], a: [x, y, angle], l?: [x, y, anchor], c?: [x, y, anchor] } }, back: [edge ids] }

export const SIZE = { card: [180, 62], diamond: [176, 92] };
const GAP = { cc: 46, cl: 26, ll: 16 }; // card-card, card-lane, lane-lane
const PAD = 26, TRACK = 10, BOT = 15, R1 = 0.75;
const BACK_TARGETS = new Set(['trigger-break', 'trigger-continue', 'trigger-condition']);
const PORDER = { true: 0, do: 1, finish: 1, next: 2, preview: 2, evaluate: 2, render: 3, intact: 3, false: 4, fail: 5 };

const r1 = (v) => Math.round(v * 10) / 10;

// minimize Σ w (x - t)² with x[i] - x[i-1] >= sep[i] (pool adjacent violators on x - Σsep)
function place(t, w, sep) {
  const n = t.length; const S = new Array(n); let acc = 0; for (let i = 0; i < n; i++) { acc += i ? sep[i] : 0; S[i] = acc; }
  const st = []; // blocks { W, WT, n }
  for (let i = 0; i < n; i++) {
    st.push({ W: w[i], WT: w[i] * (t[i] - S[i]), n: 1 });
    while (st.length > 1) { const b = st[st.length - 1], a = st[st.length - 2]; if (a.WT / a.W <= b.WT / b.W) break; st.pop(); a.W += b.W; a.WT += b.WT; a.n += b.n; }
  }
  const x = []; for (const b of st) { const v = b.WT / b.W; for (let k = 0; k < b.n; k++) x.push(v + S[x.length]); }
  return x;
}

export function layoutGraph(nodes, edges) {
  const byId = new Map(nodes.map((n) => [n.id, n])); edges = edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);
  const out = new Map(nodes.map((n) => [n.id, []])), inn = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) { out.get(e.from).push(e); inn.get(e.to).push(e); }

  // ---- 1. which wires go back (they close a loop): found by a depth-first walk from the top; loop break / continue wires always do
  const seen = new Map(), back = new Set();
  const visit = (id) => { seen.set(id, 1); for (const e of out.get(id)) { const s = seen.get(e.to); if (s === 1 || BACK_TARGETS.has(e.targetHandle)) back.add(e.id); else if (!s) visit(e.to); } seen.set(id, 2); };
  const roots = [...nodes.filter((n) => n.shape === 'entry'), ...nodes.filter((n) => n.shape !== 'entry' && !inn.get(n.id).length).sort((a, b) => a.hint - b.hint)];
  for (const n of roots) if (!seen.get(n.id)) visit(n.id);
  for (const n of nodes) if (!seen.get(n.id)) visit(n.id);

  // ---- 2. rows: the longest path from the top; a Variable sits right above the first step it feeds
  const fOut = new Map(nodes.map((n) => [n.id, []])), fIn = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) if (!back.has(e.id)) { fOut.get(e.from).push(e); fIn.get(e.to).push(e); }
  const deg = new Map(nodes.map((n) => [n.id, fIn.get(n.id).length])); const topo = []; const q = nodes.filter((n) => !deg.get(n.id)).map((n) => n.id);
  while (q.length) { const id = q.shift(); topo.push(id); for (const e of fOut.get(id)) { deg.set(e.to, deg.get(e.to) - 1); if (!deg.get(e.to)) q.push(e.to); } }
  for (const n of nodes) if (!topo.includes(n.id)) topo.push(n.id); // (cannot happen: back wires break every cycle)
  const rank = new Map(nodes.map((n) => [n.id, 0]));
  for (const id of topo) for (const e of fOut.get(id)) rank.set(e.to, Math.max(rank.get(e.to), rank.get(id) + 1));
  for (const id of [...topo].reverse()) {
    const n = byId.get(id); if (n.shape !== 'data' || !fOut.get(id).length) continue;
    const lo = fIn.get(id).length ? Math.max(...fIn.get(id).map((e) => rank.get(e.from))) + 1 : 0; rank.set(id, Math.max(lo, Math.min(...fOut.get(id).map((e) => rank.get(e.to))) - 1));
  }
  { const used = [...new Set(rank.values())].sort((a, b) => a - b); const m = new Map(used.map((r, i) => [r, i])); for (const [k, v] of rank) rank.set(k, m.get(v)); } // no empty rows
  const maxR = Math.max(0, ...rank.values());

  // ---- 3. the layered picture: real items (steps) and lane items (one per row a long wire passes); segments join items of neighbouring rows
  const items = new Map(); // id -> { id, r, w, h, real, shape, hint }
  for (const n of nodes) { const [w, h] = n.shape === 'condition' ? SIZE.diamond : SIZE.card; items.set(n.id, { id: n.id, r: rank.get(n.id), w, h, real: true, shape: n.shape, hint: n.hint || 0 }); }
  const segs = []; const pathOf = new Map(); const sameRank = [];
  const seg = (a, b, eids, port) => { const s = { i: segs.length, a, b, eids, port }; segs.push(s); return s; };
  const groups = new Map(); // trunk key -> { top, list: [{ e, bot, rev }] }
  for (const e of edges) {
    let top = e.from, bot = e.to, rev = false; if (back.has(e.id) && rank.get(e.to) < rank.get(e.from)) { top = e.to; bot = e.from; rev = true; }
    const span = rank.get(bot) - rank.get(top);
    if (span === 0) { sameRank.push({ e, top, bot }); pathOf.set(e.id, { same: true, rev: false }); continue; }
    if (span === 1) { pathOf.set(e.id, { segs: [seg(top, bot, [e.id], e.port)], rev }); continue; }
    const key = rev ? 'r:' + e.id : 'f:' + top + '|' + (e.trunk || ''); if (!groups.has(key)) groups.set(key, { key, top, list: [] }); groups.get(key).list.push({ e, bot, rev });
  }
  for (const g of groups.values()) {
    const rt = rank.get(g.top), rb = Math.max(...g.list.map((x) => rank.get(x.bot))); const d = new Map();
    const hint = Math.min(...g.list.map((x) => items.get(x.bot).hint));
    for (let r = rt + 1; r < rb; r++) { const id = `~${g.key}~${r}`; items.set(id, { id, r, w: 0, h: 0, real: false, hint }); d.set(r, id); }
    const first = seg(g.top, d.get(rt + 1), g.list.map((x) => x.e.id), g.list[0].e.port); const mid = new Map();
    for (let r = rt + 1; r < rb - 1; r++) mid.set(r, seg(d.get(r), d.get(r + 1), g.list.filter((x) => rank.get(x.bot) > r + 1).map((x) => x.e.id)));
    for (const x of g.list) { const rbx = rank.get(x.bot); const chain = [first]; for (let r = rt + 1; r < rbx - 1; r++) chain.push(mid.get(r)); chain.push(seg(d.get(rbx - 1), x.bot, [x.e.id])); pathOf.set(x.e.id, { segs: chain, rev: x.rev }); }
  }
  const eById = new Map(edges.map((e) => [e.id, e]));

  // ---- 4. order inside each row: barycentres, swept down and up; the order with the fewest crossings wins
  const layers = Array.from({ length: maxR + 1 }, () => []); for (const it of items.values()) layers[it.r].push(it.id);
  const ups = new Map(), downs = new Map(); for (const it of items.keys()) { ups.set(it, []); downs.set(it, []); }
  for (const s of segs) { downs.get(s.a).push(s); ups.get(s.b).push(s); }
  const idx = new Map(); const reindex = () => { for (const l of layers) l.forEach((id, i) => idx.set(id, i)); };
  const pOff = (s) => ((PORDER[s.port] ?? 2) - 2) * 0.04; // true / do to the left, false / fail to the right
  layers[0].sort((a, b) => (items.get(a).shape === 'entry' ? -1 : 0) - (items.get(b).shape === 'entry' ? -1 : 0) || items.get(a).hint - items.get(b).hint); reindex();
  const bary = (id, dir) => { const l = dir > 0 ? ups.get(id) : downs.get(id); if (!l.length) return null; return l.reduce((x, s) => x + idx.get(dir > 0 ? s.a : s.b) + (dir > 0 ? pOff(s) : 0), 0) / l.length; };
  const sortLayer = (r, dir) => { const l = layers[r]; const v = new Map(l.map((id) => [id, bary(id, dir)])); l.sort((a, b) => (v.get(a) ?? idx.get(a)) - (v.get(b) ?? idx.get(b)) || items.get(a).hint - items.get(b).hint || idx.get(a) - idx.get(b)); l.forEach((id, i) => idx.set(id, i)); };
  for (let r = 1; r <= maxR; r++) sortLayer(r, 1);
  const segsAt = Array.from({ length: maxR + 1 }, () => []); for (const s of segs) segsAt[items.get(s.a).r].push(s);
  const crossings = () => { let c = 0; for (let r = 0; r < maxR; r++) { const ss = segsAt[r]; for (let i = 0; i < ss.length; i++) for (let j = i + 1; j < ss.length; j++) { const a1 = idx.get(ss[i].a), a2 = idx.get(ss[j].a), b1 = idx.get(ss[i].b), b2 = idx.get(ss[j].b); if ((a1 - a2) * (b1 - b2) < 0) c++; } } return c; };
  let best = layers.map((l) => [...l]), bestC = crossings();
  for (let it = 0; it < 12 && bestC > 0; it++) {
    if (it % 2) for (let r = maxR - 1; r >= 0; r--) sortLayer(r, -1); else for (let r = 1; r <= maxR; r++) sortLayer(r, 1);
    const c = crossings(); if (c < bestC) { bestC = c; best = layers.map((l) => [...l]); }
  }
  best.forEach((l, r) => { layers[r] = l; }); reindex();

  // ---- 5. x: each item as close as possible to the items it is wired to (lanes pulled straight hardest), never closer to its neighbour than the gap
  const X = new Map(); const sepOf = (a, b) => { const A = items.get(a), B = items.get(b); return A.w / 2 + B.w / 2 + (A.real && B.real ? GAP.cc : A.real || B.real ? GAP.cl : GAP.ll); };
  for (const l of layers) { let x = 0; l.forEach((id, i) => { if (i) x += sepOf(l[i - 1], id); X.set(id, x); }); const mid = x / 2; for (const id of l) X.set(id, X.get(id) - mid); }
  // a lane (all the lane items of one trunk) is one rigid block: it has one x, and only bends where a card is in its way
  const blockOf = new Map(), blocks = new Map(); for (const it of items.values()) if (!it.real) { const k = it.id.slice(1, it.id.lastIndexOf('~')); blockOf.set(it.id, k); (blocks.get(k) || blocks.set(k, []).get(k)).push(it.id); }
  const ends = new Map(); for (const [k, l] of blocks) { const set = new Set(); for (const id of l) { for (const s of ups.get(id)) if (items.get(s.a).real) set.add(s.a); for (const s of downs.get(id)) if (items.get(s.b).real) set.add(s.b); } ends.set(k, [...set]); }
  const BX = new Map(); const mean = (l) => l.reduce((x, v) => x + v, 0) / l.length;
  for (const [k, l] of blocks) BX.set(k, mean(l.map((id) => X.get(id))));
  const sweep = (mode, laneW) => {
    const order = mode === 1 ? [...layers.keys()].reverse() : [...layers.keys()];
    for (const r of order) {
      const l = layers[r]; if (!l.length) continue; const t = [], w = [], sep = [];
      l.forEach((id, i) => {
        sep.push(i ? sepOf(l[i - 1], id) : 0);
        if (!items.get(id).real) { t.push(BX.get(blockOf.get(id))); w.push(laneW); return; }
        const nb = [...(mode !== 1 ? ups.get(id).map((s) => s.a) : []), ...(mode !== 0 ? downs.get(id).map((s) => s.b) : [])].map((o) => [X.get(o), items.get(o).real ? 4 : 0.12]); // steps line up under each other; a lane hardly pulls a step
        const W = nb.reduce((x, [, k]) => x + k, 0); t.push(W ? nb.reduce((x, [v, k]) => x + v * k, 0) / W : X.get(id)); w.push(W || 0.05);
      });
      place(t, w, sep).forEach((x, i) => X.set(l[i], x));
    }
    if (laneW < 1) for (const [k, l] of blocks) { const m = mean(l.map((id) => X.get(id))); const e = ends.get(k); BX.set(k, e.length ? 0.8 * m + 0.2 * mean(e.map((id) => X.get(id))) : m); }
  };
  for (let it = 0; it < 48; it++) sweep(it % 3, 0.3); // 1. the steps line up; the lanes only make room
  // 2. each lane at one x that clears every row it passes: a lane beside the steps goes as far out as its widest row needs
  for (const [k, l] of blocks) {
    const side = l.map((id) => { const L = layers[items.get(id).r], i = idx.get(id); return [L.slice(0, i).some((o) => items.get(o).real), L.slice(i + 1).some((o) => items.get(o).real)]; });
    const xs = l.map((id) => X.get(id)); BX.set(k, side.every(([, rt]) => !rt) ? Math.max(...xs) : side.every(([lt]) => !lt) ? Math.min(...xs) : mean(xs));
  }
  for (let it = 0; it < 30; it++) sweep(it % 3, 1000); // 3. lanes held straight; the steps settle around them

  // ---- 6. ports: each segment gets its own point on the card's bottom (out) and top (in) edge, in the order of the other ends (fewer crossings)
  const bottoms = new Map(), tops = new Map();
  for (const s of segs) { if (items.get(s.a).real) (bottoms.get(s.a) || bottoms.set(s.a, []).get(s.a)).push(s); if (items.get(s.b).real) (tops.get(s.b) || tops.set(s.b, []).get(s.b)).push(s); }
  for (const x of sameRank) { (tops.get(x.top) || tops.set(x.top, []).get(x.top)).push({ same: x, end: 'a', other: x.bot }); (tops.get(x.bot) || tops.set(x.bot, []).get(x.bot)).push({ same: x, end: 'b', other: x.top }); }
  const counted = (s) => (s.eids || []).some((id) => (eById.get(id)?.count || 1) > 1);
  const spread = (id, list, out) => {
    const it = items.get(id); const m = list.length; if (!m) return;
    const other = (s) => (s.same ? X.get(s.other) : X.get(out ? s.b : s.a)); list.sort((p, q) => other(p) - other(q) || (out ? pOff(p) - pOff(q) : 0));
    const sp = m < 2 ? 0 : it.shape === 'condition' ? Math.min(44, (it.w * 0.5) / (m - 1)) : Math.min(list.some(counted) ? 22 : 18, (it.w - 44) / (m - 1));
    // the wire to / from the step straight above or below keeps the middle, so the main path is a straight line; the others sit beside it, in order
    const mainI = it.shape === 'condition' || m < 2 ? -1 : list.findIndex((q) => !q.same && items.get(out ? q.b : q.a).real && Math.abs(other(q) - X.get(id)) < 2);
    const lim = (it.w - 44) / 2; const off = mainI >= 0 && Math.max(mainI, m - 1 - mainI) * sp <= lim ? (j) => (j - mainI) * sp : (j) => (j - (m - 1) / 2) * sp;
    list.forEach((s, j) => { const x = X.get(id) + off(j); if (s.same) s.same[s.end === 'a' ? 'x1' : 'x2'] = x; else s[out ? 'x1' : 'x2'] = x; });
  };
  for (const [id, l] of bottoms) spread(id, l, true); for (const [id, l] of tops) spread(id, l, false);
  // a lane that is less than a pixel off the point it comes from is put exactly under it (top down), so it runs straight
  for (const l of layers) for (const id of l) { if (items.get(id).real) continue; const s = ups.get(id)[0]; if (!s) continue; const src = items.get(s.a).real ? s.x1 : X.get(s.a); if (Math.abs(X.get(id) - src) < R1) X.set(id, src); }
  for (const s of segs) { if (!items.get(s.a).real) s.x1 = X.get(s.a); if (!items.get(s.b).real) s.x2 = X.get(s.b); if (Math.abs(s.x1 - s.x2) < (items.get(s.b).real ? R1 : 0.01)) s.x2 = s.x1; } // (a card's entry point may move by less than a pixel)

  // ---- 7. tracks: in each gap between two rows, every wire that has to move sideways gets a track; wires whose spans overlap get different tracks,
  //         stacked in the order that crosses least (and never so that one wire's vertical part lies on another's)
  const chans = new Map(); const chanOf = (c) => (chans.get(c) || chans.set(c, { c, list: [], same: [], labels: false }).get(c));
  for (const s of segs) { const c = chanOf(items.get(s.a).r); if (s.x1 !== s.x2) c.list.push(s); else (c.vert ||= []).push(s.x1); if (s.eids?.some((id) => eById.get(id)?.label) && items.get(s.a).real) c.labels = true; }
  for (const x of sameRank) chanOf(items.get(x.top).r - 1).same.push(x);
  const lo = (s) => Math.min(s.x1, s.x2) - 6, hi = (s) => Math.max(s.x1, s.x2) + 6; const ovl = (p, q) => lo(p) < hi(q) && lo(q) < hi(p);
  const inside = (x, s) => x > Math.min(s.x1, s.x2) + 0.5 && x < Math.max(s.x1, s.x2) - 0.5; const at = (x, y) => Math.abs(x - y) < 3;
  const above = (A, B) => (inside(A.x2, B) ? 1 : 0) + (inside(B.x1, A) ? 1 : 0) + (at(A.x2, B.x1) ? 50 : 0); // cost of A's track above B's (50: A's way down would lie on B's)
  for (const ch of chans.values()) {
    const order = []; const xs = [...(ch.vert || []), ...ch.list.flatMap((s) => [s.x1, s.x2])];
    const fit = (s, from = 0) => { let bestI = from, bestCost = Infinity; for (let i = from; i <= order.length; i++) { let cost = 0; order.forEach((o, k) => { if (!ovl(o, s)) return; cost += k < i ? above(o, s) : above(s, o); }); if (cost < bestCost) { bestCost = cost; bestI = i; } } return [bestI, bestCost]; };
    for (const s of [...ch.list].sort((p, q) => lo(p) - lo(q))) {
      const [i, cost] = fit(s);
      // whichever way round, this wire's way down would lie on another's (two lanes swapping sides): it moves sideways twice, through a free x in between
      const xm = cost >= 50 ? [0.5, 0.35, 0.65, 0.2, 0.8].map((f) => s.x1 + (s.x2 - s.x1) * f).find((x) => xs.every((v) => Math.abs(v - x) > 4)) : undefined;
      if (xm === undefined) { order.splice(i, 0, s); continue; }
      const U = { s, x1: s.x1, x2: xm, up: true }, L = { s, x1: xm, x2: s.x2 }; s.xm = xm; xs.push(xm);
      const [iu] = fit(U); order.splice(iu, 0, U); const [il] = fit(L, iu + 1); order.splice(il, 0, L);
    }
    let T = 0; order.forEach((s, k) => { let t = 0; for (let j = 0; j < k; j++) if (ovl(order[j], s)) t = Math.max(t, order[j].track + 1); s.track = t; T = Math.max(T, t + 1); if (s.s) s.s[s.up ? 'track' : 'track2'] = t; });
    ch.same.forEach((x, k) => { x.track = T + k; }); T += ch.same.length; ch.T = T;
    ch.top = ch.labels ? 22 : 12; ch.h = T ? Math.max(34, ch.top + (T - 1) * TRACK + BOT + 2) : ch.c < 0 ? 0 : 34;
  }

  // ---- 8. y: rows and gaps from the top down
  const rowH = layers.map((l) => Math.max(0, ...l.map((id) => items.get(id).h)) || 24); const rowTop = [], chTop = new Map();
  let y = PAD; if (chans.get(-1)?.T) { chTop.set(-1, y); y += chans.get(-1).h; }
  for (let r = 0; r <= maxR; r++) { rowTop[r] = y; y += rowH[r]; if (r < maxR) { chTop.set(r, y); y += chans.get(r)?.h ?? 34; } }
  const H = y + PAD;
  const box = (id) => { const it = items.get(id); const cy = rowTop[it.r] + rowH[it.r] / 2; return { x: X.get(id) - it.w / 2, y: cy - it.h / 2, w: it.w, h: it.h, cx: X.get(id), cy, shape: it.shape }; };
  const yOut = (id, x) => { const it = items.get(id); if (!it.real) return rowTop[it.r] + rowH[it.r]; const b = box(id); return b.shape === 'condition' ? b.cy + (b.h / 2) * (1 - (2 * Math.abs(x - b.cx)) / b.w) : b.y + b.h; };
  const yIn = (id, x) => { const it = items.get(id); if (!it.real) return rowTop[it.r]; const b = box(id); return b.shape === 'condition' ? b.cy - (b.h / 2) * (1 - (2 * Math.abs(x - b.cx)) / b.w) : b.y; };
  const ty = (c, t) => chTop.get(c) + chans.get(c).top + t * TRACK;

  // ---- 9. the wires as point lists (rounded corners are drawn by the page)
  const clean = (pts) => { const p = []; for (const [x, yy] of pts) { const q = [r1(x), r1(yy)], l = p[p.length - 1]; if (l && l[0] === q[0] && l[1] === q[1]) continue; p.push(q); } for (let i = p.length - 2; i > 0; i--) { const [a, b, c] = [p[i - 1], p[i], p[i + 1]]; if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) p.splice(i, 1); } return p; };
  const E = {};
  for (const e of edges) {
    const P = pathOf.get(e.id); let pts = [];
    if (P.same) { const x = sameRank.find((s) => s.e.id === e.id); const t = ty(items.get(x.top).r - 1, x.track); pts = [[x.x1, yIn(x.top, x.x1)], [x.x1, t], [x.x2, t], [x.x2, yIn(x.bot, x.x2)]]; }
    else for (const s of P.segs) { const c = items.get(s.a).r; if (!pts.length) pts.push([s.x1, yOut(s.a, s.x1)]); if (s.x1 === s.x2) pts.push([s.x2, yIn(s.b, s.x2)]); else if (s.xm !== undefined) { const t = ty(c, s.track), t2 = ty(c, s.track2); pts.push([s.x1, t], [s.xm, t], [s.xm, t2], [s.x2, t2], [s.x2, yIn(s.b, s.x2)]); } else { const t = ty(c, s.track); pts.push([s.x1, t], [s.x2, t], [s.x2, yIn(s.b, s.x2)]); } }
    if (P.rev) pts.reverse(); pts = clean(pts);
    const [ax, ay] = pts[pts.length - 1], [px, py] = pts[pts.length - 2] || [ax, ay - 1]; const ang = Math.round((Math.atan2(ay - py, ax - px) * 180) / Math.PI);
    const o = { p: pts, a: [ax, ay, ang] };
    if (e.label) { const [sx, sy] = pts[0], down = (pts[1]?.[1] ?? sy + 1) > sy; const src = box(e.from); const left = sx < src.cx - 1; o.l = [r1(left ? sx - 5 : sx + 5), r1(down ? sy + 12 : sy - 5), left ? 'end' : 'start']; }
    if ((e.count || 1) > 1) o.c = [r1(ax + 5), r1(ang === 90 ? ay - 6 : ay + 13), 'start'];
    E[e.id] = o;
  }

  // ---- 10. fit: everything (cards, wires, labels) inside the picture with a margin
  let minX = Infinity, maxX = -Infinity;
  for (const id of items.keys()) { const it = items.get(id); if (!it.real) continue; minX = Math.min(minX, X.get(id) - it.w / 2); maxX = Math.max(maxX, X.get(id) + it.w / 2); }
  for (const o of Object.values(E)) { for (const [x] of o.p) { minX = Math.min(minX, x - 4); maxX = Math.max(maxX, x + 4); } if (o.l) { const w = 34; if (o.l[2] === 'end') minX = Math.min(minX, o.l[0] - w); else maxX = Math.max(maxX, o.l[0] + w); } if (o.c) maxX = Math.max(maxX, o.c[0] + 22); }
  if (!Number.isFinite(minX)) { minX = 0; maxX = 0; }
  const dx = PAD - minX; const sx = (v) => r1(v + dx);
  const Nout = {}; for (const n of nodes) { const b = box(n.id); Nout[n.id] = [sx(b.x), r1(b.y), b.w, b.h]; }
  for (const o of Object.values(E)) { o.p = o.p.map(([x, yy]) => [sx(x), yy]); o.a[0] = sx(o.a[0]); if (o.l) o.l[0] = sx(o.l[0]); if (o.c) o.c[0] = sx(o.c[0]); }
  return { W: Math.ceil(maxX - minX + PAD * 2), H: Math.ceil(H), n: Nout, e: E, back: [...back], rows: maxR + 1, crossings: bestC };
}
