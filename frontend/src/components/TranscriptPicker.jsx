import React, { useEffect, useRef, useState } from 'react';
import { api, fmt } from '../lib/api.js';
import { useFilesVersion } from '../lib/hooks.js';

// The text of a transcript file, selectable: press on a word (or line) and drag to another, release. The selection's times (first start → last end)
// are offered to the caller as IN / OUT. `mark` ({in,out}) is the window already set: its words are highlighted.
// Needs a transcript with timing (.srt / .vtt / .json, word-level or not); plain text has none.
export default function TranscriptPicker({ project, file, mark, applyLabel = 'Use selection as IN / OUT', onApply, extra }) {
  const [data, setData] = useState(null); const [sel, setSel] = useState(null); const [mIn, setMIn] = useState(null); const [mOut, setMOut] = useState(null); const drag = useRef(null); const fv = useFilesVersion();
  // another file: start over. A file event (any run finishing, Files opening) only re-reads the text and keeps the selection and Mark IN
  useEffect(() => { setData(null); setSel(null); setMIn(null); setMOut(null); }, [file, project.id]);
  useEffect(() => {
    let live = true;
    if (!file) return undefined;
    api.transcriptItems(project.id, file).then((r) => live && setData(r.items ? r : { error: r.error || 'no timing' })).catch(() => live && setData({ error: 'This transcript has no timing to select from (use .srt, .vtt or .json).' }));
    return () => { live = false; };
  }, [file, project.id, fv]);
  // the text changed under the selection (fewer items now): drop what no longer exists
  const n = data?.items?.length ?? 0;
  useEffect(() => { if (!n) return; if (sel && Math.max(sel.a, sel.b) >= n) setSel(null); if (mIn != null && mIn >= n) { setMIn(null); setMOut(null); } else if (mOut != null && mOut >= n) setMOut(null); }, [n]);
  useEffect(() => { const up = () => { drag.current = null; }; window.addEventListener('mouseup', up); return () => window.removeEventListener('mouseup', up); }, []);
  if (!file) return null;
  if (!data) return <div className="muted small">Loading…</div>;
  if (data.error) return <div className="muted small">{data.error}</div>;
  const items = data.items; const words = data.format === 'words';
  const lo = sel ? Math.min(sel.a, sel.b) : -1; const hi = sel ? Math.max(sel.a, sel.b) : -1;
  const marked = Number.isFinite(mark?.in) && Number.isFinite(mark?.out);
  const rLo = mIn != null ? mIn : -1; const rHi = mIn != null ? (mOut != null ? mOut : mIn) : -1;
  const cls = (i, it) => `tp-i${words ? ' w' : ''}${(i >= lo && i <= hi) || (i >= rLo && i <= rHi) ? ' sel' : ''}${marked && it.end > mark.in && it.start < mark.out ? ' mk' : ''}`;
  const range = (a, b) => ({ in: items[a].start, out: items[b].end, text: items.slice(a, b + 1).map((i) => i.text).join(' '), items });
  // Two ways: Mark IN / Mark OUT buttons (click an item, Mark IN; click another, Mark OUT; Mark OUT right after Mark IN keeps just that one), or drag.
  const picked = mIn != null && mOut != null ? range(mIn, mOut) : sel && mIn == null ? range(lo, hi) : null;
  const reset = () => { setSel(null); setMIn(null); setMOut(null); };
  const markIn = () => { setMIn(lo); if (mOut != null && mOut < lo) setMOut(null); };
  const markOut = () => setMOut(hi);
  return (<div className="tp">
    <div className={`tp-body${words ? ' words' : ''}`} onMouseLeave={() => { drag.current = null; }}>
      {items.map((it, i) => (<span key={i} className={cls(i, it)} title={`${fmt(it.start)} → ${fmt(it.end)}`}
        onMouseDown={(e) => { e.preventDefault(); drag.current = i; setSel({ a: i, b: i }); }}
        onMouseEnter={() => { if (drag.current != null) setSel({ a: drag.current, b: i }); }}>{!words && <b className="tp-t">{fmt(it.start)}</b>}{it.text}{words ? ' ' : '\n'}</span>))}
    </div>
    <div className="muted small tp-hint">Both ends are <b>included</b>: <b>Mark IN</b> starts at the beginning of the {words ? 'word' : 'line'} you clicked, <b>Mark OUT</b> ends at the end of the {words ? 'word' : 'line'} you clicked. Mark OUT right after Mark IN selects just that one.</div>
    <div className="tp-bar">
      <span className="muted small">{picked ? <>Selected: IN <b>{fmt(picked.in)}</b> → OUT <b>{fmt(picked.out)}</b> · {(picked.out - picked.in).toFixed(1)}s</> : mIn != null ? <>IN <b>{fmt(items[mIn].start)}</b> set · click the {words ? 'word' : 'line'} to end on, then Mark OUT</> : `Click ${words ? 'a word' : 'a line'}, then Mark IN (or press and drag)${marked ? ' · highlighted: the current IN/OUT' : ''}`}</span>
      <span className="tp-act">{extra}<button className="mini" disabled={!sel} onClick={markIn} title="The selection starts at the beginning of the clicked item (that item is included)">Mark IN</button><button className="mini" disabled={mIn == null || (!sel && mOut == null) || (sel && hi < mIn)} onClick={markOut} title="The selection ends at the end of the clicked item (that item is included). Press it right after Mark IN to take just that one">Mark OUT</button>{(mIn != null || sel) && <button className="ghost mini" onClick={reset}>Clear</button>}<button className="primary mini" disabled={!picked} onClick={() => { onApply(picked); reset(); }}>{applyLabel}</button></span>
    </div>
  </div>);
}
