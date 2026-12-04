import { useCallback, useRef, useState } from 'react';

// What changed between two lists of graph items (nodes or edges, by id), as a function that applies the same change to another list.
const keyOf = (x) => x.id ?? `${x.source}|${x.sourceHandle ?? ''}|${x.target}|${x.targetHandle ?? ''}`;
const same = (a, b) => JSON.stringify({ ...a, selected: undefined }) === JSON.stringify({ ...b, selected: undefined });
export function listDelta(before = [], after = []) {
  const was = new Map(before.map((x) => [keyOf(x), x])); const now = new Map(after.map((x) => [keyOf(x), x]));
  const added = after.filter((x) => !was.has(keyOf(x))); const removed = new Set([...was.keys()].filter((k) => !now.has(k)));
  const changed = new Map(after.filter((x) => was.has(keyOf(x)) && !same(was.get(keyOf(x)), x)).map((x) => [keyOf(x), x]));
  if (!added.length && !removed.size && !changed.size) return null;
  return (list = []) => {
    const have = new Set(list.map(keyOf));
    return [...list.filter((x) => !removed.has(keyOf(x))).map((x) => (changed.has(keyOf(x)) ? { ...changed.get(keyOf(x)), selected: x.selected } : x)), ...added.filter((x) => !have.has(keyOf(x)))];
  };
}
// Delta of a whole snapshot ({ nodes, edges }) -> snapshot => snapshot, or null when nothing changed.
export function graphDelta(before, after) {
  const dn = listDelta(before.nodes, after.nodes); const de = listDelta(before.edges, after.edges);
  return dn || de ? (s) => ({ ...s, nodes: dn ? dn(s.nodes) : s.nodes, edges: de ? de(s.edges) : s.edges }) : null;
}

// Undo/redo of the graph (nodes + edges). Rapid edits (dragging, typing) are coalesced into one step.
export function useUndo(limit = 100) {
  const past = useRef([]); const future = useRef([]); const last = useRef(0);
  const [, bump] = useState(0);
  const record = useCallback((snap) => {
    const now = Date.now();
    if (now - last.current > 700) { past.current.push(snap); if (past.current.length > limit) past.current.shift(); }
    last.current = now; future.current = []; bump((x) => x + 1);
  }, [limit]);
  const undo = useCallback((current) => {
    const s = past.current.pop(); if (!s) return null;
    future.current.push(current); last.current = 0; bump((x) => x + 1); return s;
  }, []);
  const redo = useCallback((current) => {
    const s = future.current.pop(); if (!s) return null;
    past.current.push(current); last.current = 0; bump((x) => x + 1); return s;
  }, []);
  // Changes that did not come from the user (the engine delivered a tool result, made nodes…) are carried into every
  // snapshot, so undo / redo only revert the user's own edits. fn: snapshot -> snapshot.
  const rebase = useCallback((fn) => { past.current = past.current.map(fn); future.current = future.current.map(fn); }, []);
  return { record, undo, redo, rebase, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}
