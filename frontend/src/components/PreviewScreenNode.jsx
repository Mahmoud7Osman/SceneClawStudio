import React, { useContext, useEffect, useRef, useState } from 'react';
import { Handle, Position } from '@xyflow/react';
import LivePreview from './LivePreview.jsx';
import { PreviewCtx } from '../lib/previewCtx.js';
import { mediaUrl } from '../lib/api.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// Preview Screen (ToolBox): a small TV. Attach a Media node (video or audio) to watch / listen to it right on the canvas, honouring its IN / OUT marks;
// attach nothing and it shows the project's Remotion live preview (the same player as the Video tab).
function MediaScreen({ src, kind, inT, outT, alpha }) {
  const audio = kind === 'audio';
  if (kind === 'image') return <div className="tv-media"><div className="tv-screen checker"><img src={src} alt="" draggable={false} /></div></div>;
  const el = useRef(); const [playing, setPlaying] = useState(false); const [t, setT] = useState(0); const [dur, setDur] = useState(0);
  const lo = Number.isFinite(inT) ? inT : 0;
  const hi = () => (Number.isFinite(outT) && outT > lo ? outT : el.current?.duration || 0);
  useEffect(() => { setPlaying(false); setT(0); }, [src]);
  const toggle = () => { const v = el.current; if (!v) return; if (v.paused) { if (v.currentTime < lo || v.currentTime >= hi() - 0.05) v.currentTime = lo; v.play().catch(() => {}); } else v.pause(); };
  const Tag = audio ? 'audio' : 'video';
  return (<div className="tv-media">
    <div className={`tv-screen${audio ? ' audio' : ''}${alpha ? ' checker' : ''}`}>
      <Tag ref={el} src={src} preload="metadata" playsInline onClick={toggle} className="nodrag"
        onLoadedMetadata={(e) => { setDur(e.target.duration || 0); if (lo) e.target.currentTime = lo; setT(lo); }}
        onTimeUpdate={(e) => { const v = e.target; setT(v.currentTime); const h = hi(); if (h && v.currentTime >= h) { v.pause(); v.currentTime = lo; } }}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); if (el.current) el.current.currentTime = lo; }} />
      {audio && <div className="tv-note">♪</div>}
    </div>
    <div className="tv-ctl nodrag">
      <button className="tv-play" onClick={toggle} title={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
      <input type="range" min={lo} max={Math.max(lo + 0.01, hi() || dur || 1)} step="0.05" value={Math.min(Math.max(t, lo), hi() || dur || 1)} onChange={(e) => { if (el.current) el.current.currentTime = +e.target.value; setT(+e.target.value); }} />
      <span className="tv-time">{fmt(Math.max(0, t - lo))} / {fmt(Math.max(0, (hi() || dur) - lo))}</span>
    </div>
  </div>);
}

// The Virtual Desktop Agent's screen while it records (its "live preview" port). Only pictures arrive: there is nothing here to click through to.
function Stream({ src }) {
  const img = useRef(); const [attempt, setAttempt] = useState(0);
  useEffect(() => { const el = img.current; let timer; el.onerror = () => { timer = setTimeout(() => setAttempt((n) => n + 1), 1500); }; el.src = `${src}?t=${attempt}`; // not up yet: try again
    return () => { clearTimeout(timer); el.onerror = null; el.removeAttribute('src'); }; }, [src, attempt]); // removing src ends the connection
  return <img ref={img} className="tv-stream" alt="" draggable={false} />;
}
function LiveScreen({ projectId, node, recording }) {
  const src = `/api/projects/${encodeURIComponent(projectId)}/vdesktop/live/${encodeURIComponent(node)}`;
  return (<div className="tv-media">
    <div className="tv-screen">
      <div className="tv-wait muted small">{recording ? 'The desktop is starting…' : 'Not recording. The agent’s screen appears here while it runs.'}</div>
      {recording && <Stream src={src} />}
    </div>
    {recording && <div className="tv-ctl nodrag"><a className="small" href={src} target="_blank" rel="noreferrer">Watch large</a><span className="muted small">view only</span></div>}
  </div>);
}

export default function PreviewScreenNode({ id, data, selected }) {
  const { projectId, previewKey } = useContext(PreviewCtx); const m = data._src; const rem = !m;
  return (
    <div className={`node tool-node tv-node ${selected ? 'sel' : ''}`}>
      <div className="tv-bezel">
        <div className="tv-title">{data.title || 'Preview Screen'} <span className="muted small">{rem ? '· live preview' : `· ${m.label}`}</span></div>
        {rem ? (projectId ? <div className="tv-live nodrag nowheel"><LivePreview projectId={projectId} refreshKey={previewKey} bare /></div> : <div className="muted small">No project</div>)
          : m.kind === 'live' ? <LiveScreen projectId={projectId} node={m.node} recording={!!data._recording} />
          : <MediaScreen src={mediaUrl(projectId, m.ref)} kind={m.kind} inT={m.in} outT={m.out} alpha={m.alpha} />}
        <div className="tv-foot"><span className="tv-led" /><span className="muted small">{rem ? 'wire a Media / Assets “give”, a tool output (e.g. Single-Frame Puller), a Virtual Desktop Agent’s “live preview” or a Video node into the input to show it here instead' : m.kind === 'live' ? 'watching the agent’s screen · nothing you do here reaches it' : 'unplug the input to see the live preview'}</span></div>
      </div>
      <div className="tv-stand" />
      <Handle type="target" position={Position.Left} id="input" className="port-handle in" style={{ top: '50%' }} title="Input: a Media / Assets “give”, a ToolBox node's output port (image, video, audio it made) or a Video node's right-hand connection (its timeline media)" /><span className="port-label in" style={{ top: '50%' }}>input</span>
    </div>
  );
}
