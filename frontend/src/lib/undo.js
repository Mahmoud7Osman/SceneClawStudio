import { useCallback, useRef, useState } from 'react';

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
  return { record, undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}
