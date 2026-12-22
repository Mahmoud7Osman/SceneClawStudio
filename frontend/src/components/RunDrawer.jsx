import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { runsApi, followRun, mediaUrl, api } from '../lib/api.js';
import { toast } from '../lib/notify.jsx';
import { MdView, MdModal } from './Markdown.jsx';

// /media serves only these file types (no scene code): other paths are shown as text, a node's scene opens through the scene API
const SERVED = /\.(mp4|webm|mov|mkv|mp3|wav|m4a|ogg|aac|flac|opus|png|jpe?g|gif|webp|svg|glb|srt|vtt|txt|json|md)$/i;
const SCENE = /^src\/scenes\/([^/]+)\.tsx$/;

export const PHASES = { preparing: 'Preparing', 'building-context': 'Building context', thinking: 'Thinking', 'gathering-context': 'Reading context', 'creating-content': 'Creating content', composing: 'Composing timeline', rendering: 'Rendering video', queued: 'Waiting for another render', repairing: 'Fixing a broken scene', designing: 'Designing', building: 'Building scenes', slicing: 'Cutting node previews', exporting: 'Encoding the final file', sending: 'Sending to webhook', 'running-tool': 'Running tool' };

// Bottom drawer that follows one run live (or replays a finished one).
export default function RunDrawer({ project, runId, onHide, height, setHeight }) {
  const [meta, setMeta] = useState(null); const [metaErr, setMetaErr] = useState(false); const [events, setEvents] = useState([]); const [phase, setPhase] = useState(''); const [progress, setProgress] = useState(null);
  const [shownPrompts, setShownPrompts] = useState({}); const [mdFile, setMdFile] = useState(null); const [code, setCode] = useState(null);
  const openScene = (p) => api.scene(project.id, p.match(SCENE)[1]).then((r) => setCode({ title: p, text: `\`\`\`tsx\n${r.code || ''}\n\`\`\`` })).catch((x) => toast('Could not open the scene', x.message, 'error'));
  const feed = useRef(); const stick = useRef(true); // stick to the bottom like a terminal, unless the user scrolled up to read
  useEffect(() => {
    // A new run starts clean: no header, feed, bar or scroll position of the previous one, and a late reply for it is ignored (alive).
    setMeta(null); setMetaErr(false); setEvents([]); setPhase(''); setProgress(null); stick.current = true;
    let alive = true; let after = -1; let stop = null; let retry = null; let metaRetry = null;
    // backend unreachable: keep what is shown; with nothing shown yet, say so and try again every few seconds
    const refresh = () => runsApi.get(project.id, runId).then((m) => { if (alive) { setMeta(m); setMetaErr(false); } return m; }).catch(() => { if (alive) { setMetaErr(true); clearTimeout(metaRetry); metaRetry = setTimeout(refresh, 3000); } return null; });
    // The stream ends when the run ends, but also when the connection drops (backend restart, proxy reset, sleep): then follow it
    // again from the last event seen, until the run is no longer running.
    const connect = () => { stop = followRun(project.id, runId, (e) => {
      if (!alive) return; if (Number.isFinite(e.seq)) after = Math.max(after, e.seq);
      if (e.type === 'phase') setPhase(e.phase); else if (e.type === 'progress') { setProgress(e); return; } else if (e.type === 'end') { setPhase(''); refresh(); }
      setEvents((x) => [...x, e]); // progress events are never drawn in the feed: they only move the bar
    }, () => { if (!alive) return; refresh().then((m) => { if (alive && (!m || m.status === 'running')) retry = setTimeout(connect, 2000); }); }, after); };
    refresh(); connect();
    return () => { alive = false; stop?.(); clearTimeout(retry); clearTimeout(metaRetry); };
  }, [runId]);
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
  const title = !meta ? (metaErr ? 'Run details unavailable (backend unreachable), retrying…' : 'Loading…') : meta.kind === 'agent' ? `${meta.agent} · ${nodeTitle}` : meta.kind === 'export' ? 'Export' : meta.kind === 'webhook' ? 'Send to webhook' : meta.kind === 'render' ? (meta.node ? `Preview · ${nodeTitle}` : 'Render video') : meta.kind === 'pipeline' ? (meta.node ? `Node pipeline · ${nodeTitle}` : meta.label || 'Generate video') : meta.label || meta.kind;

  return (<div className="drawer" ref={root} style={maxed ? { height: 'calc(100% - 60px)' } : { height }} data-anim={dragging ? undefined : ''}>
    <div className="drawer-grip" onPointerDown={startDrag} onDoubleClick={() => setMaxed(!maxed)} title="Drag to resize · double-click to maximize" />
    <div className="drawer-head">
      <b>{title}</b><span className={`chip ${meta?.status}`}>{meta?.status}</span>
      {running && phase && <span className="phase">{PHASES[phase] || phase}…</span>}
      <span className="muted small grow">{meta?.model} {usage?.costUsd != null && `· $${usage.costUsd.toFixed(4)} · ${(usage.durationMs / 1000).toFixed(1)}s · ${usage.turns} turn(s)`}</span>
      {running && <button className="danger" onClick={() => runsApi.cancel(project.id, runId).catch((x) => toast('Could not cancel', x.message, 'error'))}>Cancel</button>}
      <button className="ghost" onClick={() => setMaxed(!maxed)} title="Maximize / restore">{maxed ? '▾' : '▴'}</button>
      <button className="ghost" onClick={onHide} title="Hide terminal (Ctrl+`)">—</button>
    </div>
    {running && progress && <div className="prog"><div style={{ width: `${progress.value * 100}%` }} /><span>{progress.label}</span></div>}
    <div className="drawer-body">
      <div className="feed" ref={feed} onScroll={(e) => { const f = e.currentTarget; stick.current = f.scrollHeight - f.scrollTop - f.clientHeight < 60; }}>
        {events.map((e) => {
          const tag = e.sub ? <span className="chip sub">{e.sub}</span> : null;
          if (e.type === 'phase') return <div key={e.seq} className="ev phase-ev">{tag}▸ {PHASES[e.phase] || e.phase}</div>;
          if (e.type === 'prompt') { const open = shownPrompts[e.seq] ?? !!e.open; return <div key={e.seq} className="ev">{tag}<a onClick={() => setShownPrompts((p) => ({ ...p, [e.seq]: !p[e.seq] }))}>{open ? 'Hide' : 'Show'} prompt</a>{open && <pre className="output">{e.text}</pre>}</div>; }
          if (e.type === 'text') return e.final ? null : <div key={e.seq} className="ev text">{tag}{e.text}</div>;
          if (e.type === 'tool') { const r = results[e.id]; return <div key={e.seq} className={`ev tool ${r && !r.ok ? 'bad' : ''}`}>{tag}<code>{e.name}</code> {e.summary}{r ? (r.ok ? <> <Icon name="check" /></> : <> <Icon name="x" /></>) : ' …'}</div>; }
          if (e.type === 'file') return <div key={e.seq} className="ev file"><Icon name="file" /> {e.action}: {SCENE.test(e.path) ? <a onClick={() => openScene(e.path)} title="Show the scene's current code">{e.path}</a>
            : SERVED.test(e.path) ? <a href={mediaUrl(project.id, e.path)} target="_blank" rel="noreferrer" onClick={/\.md$/i.test(e.path) ? (ev) => { ev.preventDefault(); setMdFile(e.path); } : undefined}>{e.path}</a> : <code>{e.path}</code>}{/\.md$/i.test(e.path) && <span className="muted"> (click to read rendered)</span>}</div>;
          if (e.type === 'log') return <div key={e.seq} className="ev log">{tag}{e.text}</div>;
          return null;
        })}
        {meta?.error && <div className="ev err">{meta.error}</div>}
      </div>
      {final && <div className="result"><h4>Result</h4><MdView text={final} filename={meta?.output?.split('/').pop()} /></div>}
    </div>
    {code && <MdModal title={code.title} text={code.text} onClose={() => setCode(null)} />}
    {mdFile && <MdModal title={mdFile} url={mediaUrl(project.id, mdFile)} filename={mdFile.split('/').pop()} onClose={() => setMdFile(null)} />}
  </div>);
}
