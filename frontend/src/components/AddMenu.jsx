import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ATTACH_ICON, ATTACH_LABEL, ATTACH_HINT, isAttachment, isTerminal, nodeTitle } from '../lib/graph.js';

const SECTIONS = [
  { id: 'timeline', label: 'Timeline', color: '#7c5cff', hint: 'The chain from Start to Finish' },
  { id: 'toolbox', label: 'Toolbox', color: '#2dd4bf', hint: 'Independent tools with inputs and outputs' },
  { id: 'attach', label: 'Sub-nodes', color: '#fbbf24', hint: 'Inputs for a node (prompt, context, music...): select a node first' },
  { id: 'annotation', label: 'Annotation', color: '#ff5c7a', hint: 'Draw on the canvas · saved with the project, not rendered' },
];
const ITEMS = [
  { s: 'annotation', type: 'text', icon: 'T', label: 'Text', hint: 'Click on the canvas and type', kw: 'annotation annotate paint draw note label text write' },
  { s: 'annotation', type: 'rect', icon: '▭', label: 'Rectangle', hint: 'Drag to draw a box', kw: 'annotation annotate paint draw rectangle box square shape' },
  { s: 'annotation', type: 'circle', icon: '◯', label: 'Circle', hint: 'Drag to draw a circle or ellipse', kw: 'annotation annotate paint draw circle ellipse oval shape' },
  { s: 'annotation', type: 'pen', icon: '✎', label: 'Pen', hint: 'Draw freehand', kw: 'annotation annotate paint draw pen freehand pencil sketch' },
  { s: 'timeline', type: 'video', icon: '▶', label: 'Video node', hint: 'A part of a video or audio file', kw: 'video audio media clip footage scene source mp3 wav' },
  { s: 'timeline', type: 'transition', icon: '↔', label: 'Transition node', hint: 'Between two video nodes', kw: 'transition fade slide wipe flip cut' },
  { s: 'timeline', type: 'clip', icon: '🎬', label: 'SceneFlow clip', hint: 'A saved scene from Global, no agents', kw: 'clip sceneflow saved scene reuse global library' },
  { s: 'toolbox', type: 'voicebox', icon: '🔊', label: 'VoiceBox', hint: 'Narration script → speech → Media node', kw: 'voice voicebox narration narrator speech tts audio script' },
  { s: 'toolbox', type: 'transcribe', icon: '📝', label: 'Transcribe', hint: 'Media in → Transcript node out', kw: 'transcribe transcript parakeet speech to text subtitles' },
  { s: 'toolbox', type: 'research', icon: '🔎', label: 'Research', hint: 'Prompt and links in → Context node out', kw: 'research web search links facts notes' },
  { s: 'toolbox', type: 'webcontext', icon: '🌐', label: 'Context from web', hint: 'Link (+ prompt) in → notes from the page, as a Context node', kw: 'web context browser website page link read scrape info facts notes' },
  { s: 'toolbox', type: 'pptx', icon: '📊', label: 'PowerPoint', hint: '.pptx in → a chain of Video nodes (slide picture + notes), beside the timeline', kw: 'powerpoint pptx ppt slides deck presentation keynote notes' },
  { s: 'toolbox', type: 'autocut', icon: '✂️', label: 'WebAV Autocut', hint: 'Media + word transcript in → approve cuts → trimmed media', kw: 'autocut cut trim filler uh um ah silence remove webav edit' },
  ...[
    ['prompt', 'prompt text instruction describe command'], ['context', 'context background info notes text paste images screenshot links urls'],
    ['media', 'media audio video file source mp3 mp4 wav input'], ['transcript', 'transcript srt subtitles words text'],
    ['examples', 'examples images references photos pictures'], ['assets', 'assets logo files images'], ['brand', 'brand colors fonts logo palette style guidelines'],
    ['skill', 'skill skills md markdown instructions recipe'], ['music', 'background music audio song soundtrack'], ['sfx', 'sound pack effect effects sfx audio sensory uisfx'],
  ].map(([type, kw]) => ({ s: 'attach', type, icon: ATTACH_ICON[type], label: ATTACH_LABEL[type], hint: ATTACH_HINT[type], kw })),
];
const base = (f) => String(f || '').split('/').pop();
const haystack = (n) => [nodeTitle(n), isAttachment(n) ? ATTACH_LABEL[n.type] : n.type, n.data?.text, n.data?.videoFile, n.data?.file, ...(n.data?.files || []).map(base), n.data?.style, n.data?.transcriptFile].filter(Boolean).join(' ').toLowerCase();
const matches = (text, q) => q.toLowerCase().split(/\s+/).filter(Boolean).every((t) => text.includes(t));
const Plus = () => (<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>);

// The "+ Nodes" button (bottom-left of the canvas). Sections: Timeline, Toolbox, Sub-nodes (attachments), Annotation; search spans all of them.
export default function AddMenu({ onAdd, onAnnotate, selectedLabel, nodes = [], onFocus }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [tab, setTab] = useState('timeline'); const [active, setActive] = useState(0);
  const ref = useRef(); const input = useRef();
  const close = () => { setOpen(false); setQ(''); };
  useEffect(() => {
    const h = (e) => !ref.current?.contains(e.target) && close();
    const k = (e) => {
      if (e.key === 'Escape') close();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); setTimeout(() => input.current?.focus(), 0); }
    };
    window.addEventListener('mousedown', h); window.addEventListener('keydown', k);
    return () => { window.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, []);
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 0); }, [open]);
  useEffect(() => setActive(0), [q, tab]);

  const searching = !!q.trim();
  const items = useMemo(() => ITEMS.filter((t) => (searching ? matches(`${t.label} ${t.hint} ${t.kw}`.toLowerCase(), q) : t.s === tab)), [q, tab]);
  const found = useMemo(() => (searching ? nodes.filter((n) => matches(haystack(n), q)).slice(0, 6) : []), [q, nodes]);
  const list = [...items.map((t) => ({ kind: 'add', t })), ...found.map((n) => ({ kind: 'node', n }))];
  const run = (it) => { if (!it) return; close(); if (it.kind === 'add') (it.t.s === 'annotation' ? onAnnotate(it.t.type) : onAdd(it.t.type)); else onFocus(it.n.id); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(list.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(list[active]); }
  };
  const color = (s) => SECTIONS.find((x) => x.id === s)?.color;
  const cur = SECTIONS.find((x) => x.id === tab);
  const Row = ({ t, i }) => (<button className={`am-item ${i === active ? 'active' : ''}`} style={{ '--c': color(t.s) }} role="menuitem" onMouseEnter={() => setActive(i)} onClick={() => run(list[i])}>
    <span className="am-ico">{t.icon}</span><span className="am-txt"><b>{t.label}</b><small>{t.hint}</small></span></button>);

  return (<div className="am" ref={ref}>
    <button className={`am-btn ${open ? 'open' : ''}`} onClick={() => (open ? close() : setOpen(true))} aria-haspopup="menu" aria-expanded={open} title="Add nodes (Ctrl+K)"><Plus /> Nodes</button>
    {open && <div className="am-pop" role="menu">
      <div className="am-search">
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search nodes and tools…" aria-label="Search" />
        {q && <button className="ghost mini" onClick={() => { setQ(''); input.current?.focus(); }} title="Clear">✕</button>}
      </div>
      {!searching && <div className="am-tabs" role="tablist">{SECTIONS.map((s) => (<button key={s.id} role="tab" aria-selected={tab === s.id} className={tab === s.id ? 'on' : ''} style={{ '--c': s.color }} onClick={() => setTab(s.id)}>{s.label}</button>))}</div>}
      <div className="am-body">
        {!searching && <div className="am-sub">{cur.hint}</div>}
        {items.map((t) => <Row key={t.type} t={t} i={list.findIndex((x) => x.t === t)} />)}
        {searching && found.length > 0 && <div className="am-sub">On the canvas</div>}
        {found.map((n) => { const i = list.findIndex((x) => x.n === n); return (
          <button key={n.id} className={`am-item ${i === active ? 'active' : ''}`} style={{ '--c': '#8a92a6' }} onMouseEnter={() => setActive(i)} onClick={() => run(list[i])}>
            <span className="am-ico">{isAttachment(n) ? ATTACH_ICON[n.type] : n.type === 'transition' ? '↔' : isTerminal(n) ? (n.type === 'start' ? '⏵' : '⏹') : '▶'}</span>
            <span className="am-txt"><b>{nodeTitle(n)}</b><small>{isAttachment(n) ? ATTACH_LABEL[n.type] : n.type}{n.data?.text ? ` · ${n.data.text.slice(0, 40)}` : ''}</small></span><em>go to</em></button>); })}
        {searching && !list.length && <div className="am-empty">Nothing matches “{q}”.</div>}
      </div>
      <div className="am-foot">
        <span className="am-sel">{tab === 'annotation' && !searching ? 'Pick a tool, then draw on the canvas (Esc to finish)' : tab === 'toolbox' && !searching ? 'Placed freely on the canvas, outside the timeline' : tab === 'attach' || searching ? (selectedLabel ? `Added as a sub-node of “${selectedLabel}”` : 'Select a node first: sub-nodes belong to a node') : selectedLabel ? `Inserted after “${selectedLabel}”` : 'Select a node to insert after it'}</span>
      </div>
    </div>}
  </div>);
}
