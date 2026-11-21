import React, { useEffect, useRef, useState } from 'react';
import { runsApi, followRun, mediaUrl } from '../lib/api.js';
import { MdView, MdModal } from './Markdown.jsx';

export const PHASES = { preparing: 'Preparing', 'building-context': 'Building context', thinking: 'Thinking', 'gathering-context': 'Reading context', 'creating-content': 'Creating content', composing: 'Composing timeline', rendering: 'Rendering video', queued: 'Waiting for another render', repairing: 'Fixing a broken scene', designing: 'Designing', building: 'Building scenes', slicing: 'Cutting node previews', 'running-tool': 'Running tool' };

// Bottom drawer that follows one run live (or replays a finished one).
export default function RunDrawer({ project, runId, onHide, height, setHeight }) {
  const [meta, setMeta] = useState(null); const [events, setEvents] = useState([]); const [phase, setPhase] = useState(''); const [progress, setProgress] = useState(null);
  const [shownPrompts, setShownPrompts] = useState({}); const [mdFile, setMdFile] = useState(null);
  useEffect(() => {
    setEvents([]); setPhase(''); setProgress(null);
    const refresh = () => runsApi.get(project.id, runId).then(setMeta);
    refresh();
    return followRun(project.id, runId, (e) => {
      if (e.type === 'phase') setPhase(e.phase); else if (e.type === 'progress') setProgress(e); else if (e.type === 'end') { setPhase(''); refresh(); }
      setEvents((x) => [...x, e]);
    }, refresh);
  }, [runId]);
  // Stick to the bottom like a terminal, unless the user scrolled up to read.
  const feed = useRef(); const stick = useRef(true);
  useEffect(() => { const f = feed.current; if (f && stick.current) f.scrollTop = f.scrollHeight; }, [events.length]);
  const root = useRef(); const [maxed, setMaxed] = useState(false); const [dragging, setDragging] = useState(false);
  // VS Code-style resize: drag the top edge. Height is clamped to the canvas area and remembered by the parent.
  const startDrag = (e) => {
    e.preventDefault(); setMaxed(false);
    const parentH = root.current.offsetParent.clientHeight; const y0 = e.clientY; const h0 = root.current.offsetHeight;
    const move = (ev) => setHeight(Math.min(parentH - 60, Math.max(110, h0 + (y0 - ev.clientY))));
    const up = () => { setDragging(false); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('resizing'); };
    setDragging(true); document.body.classList.add('resizing'); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const running = meta?.status === 'running';
  const usage = events.findLast((e) => e.type === 'usage');
  const results = Object.fromEntries(events.filter((e) => e.type === 'tool_result').map((e) => [e.id, e]));
  const final = events.findLast((e) => e.final)?.text;
  const nodeTitle = project.nodes.find((n) => n.id === meta?.node)?.data.title || meta?.node || '';
  const title = !meta ? 'Loading…' : meta.kind === 'agent' ? `${meta.agent} · ${nodeTitle}` : meta.kind === 'render' ? (meta.node ? `Preview · ${nodeTitle}` : 'Render video') : meta.kind === 'pipeline' ? (meta.node ? `Node pipeline · ${nodeTitle}` : 'Generate video') : meta.label || meta.kind;

  return (<div className="drawer" ref={root} style={maxed ? { height: 'calc(100% - 60px)' } : { height }} data-anim={dragging ? undefined : ''}>
    <div className="drawer-grip" onPointerDown={startDrag} onDoubleClick={() => setMaxed(!maxed)} title="Drag to resize · double-click to maximize" />
    <div className="drawer-head">
      <b>{title}</b><span className={`chip ${meta?.status}`}>{meta?.status}</span>
      {running && phase && <span className="phase">{PHASES[phase] || phase}…</span>}
      <span className="muted small grow">{meta?.model} {usage?.costUsd != null && `· $${usage.costUsd.toFixed(4)} · ${(usage.durationMs / 1000).toFixed(1)}s · ${usage.turns} turn(s)`}</span>
      {running && <button className="danger" onClick={() => runsApi.cancel(project.id, runId)}>Cancel</button>}
      <button className="ghost" onClick={() => setMaxed(!maxed)} title="Maximize / restore">{maxed ? '▾' : '▴'}</button>
      <button className="ghost" onClick={onHide} title="Hide terminal (Ctrl+`)">—</button>
    </div>
    {progress && <div className="prog"><div style={{ width: `${progress.value * 100}%` }} /><span>{progress.label}</span></div>}
    <div className="drawer-body">
      <div className="feed" ref={feed} onScroll={(e) => { const f = e.currentTarget; stick.current = f.scrollHeight - f.scrollTop - f.clientHeight < 60; }}>
        {events.map((e) => {
          const tag = e.sub ? <span className="chip sub">{e.sub}</span> : null;
          if (e.type === 'phase') return <div key={e.seq} className="ev phase-ev">{tag}▸ {PHASES[e.phase] || e.phase}</div>;
          if (e.type === 'prompt') { const open = !!shownPrompts[e.seq]; return <div key={e.seq} className="ev">{tag}<a onClick={() => setShownPrompts((p) => ({ ...p, [e.seq]: !p[e.seq] }))}>{open ? 'Hide' : 'Show'} prompt</a>{open && <pre className="output">{e.text}</pre>}</div>; }
          if (e.type === 'text') return e.final ? null : <div key={e.seq} className="ev text">{tag}{e.text}</div>;
          if (e.type === 'tool') { const r = results[e.id]; return <div key={e.seq} className={`ev tool ${r && !r.ok ? 'bad' : ''}`}>{tag}<code>{e.name}</code> {e.summary}{r ? (r.ok ? ' ✓' : ' ✕') : ' …'}</div>; }
          if (e.type === 'file') return <div key={e.seq} className="ev file">📄 {e.action}: <a href={mediaUrl(project.id, e.path)} target="_blank" rel="noreferrer" onClick={/\.md$/i.test(e.path) ? (ev) => { ev.preventDefault(); setMdFile(e.path); } : undefined}>{e.path}</a>{/\.md$/i.test(e.path) && <span className="muted"> (click to read rendered)</span>}</div>;
          if (e.type === 'log') return <div key={e.seq} className="ev log">{tag}{e.text}</div>;
          return null;
        })}
        {meta?.error && <div className="ev err">{meta.error}</div>}
      </div>
      {final && <div className="result"><h4>Result</h4><MdView text={final} filename={meta?.output?.split('/').pop()} /></div>}
    </div>
    {mdFile && <MdModal title={mdFile} url={mediaUrl(project.id, mdFile)} filename={mdFile.split('/').pop()} onClose={() => setMdFile(null)} />}
  </div>);
}
