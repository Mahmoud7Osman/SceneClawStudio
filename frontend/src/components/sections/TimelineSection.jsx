import React, { useEffect, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { api, mediaUrl, fmt } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';
import { attachmentsOf, mediaOf } from '../../lib/graph.js';
import TranscriptPicker from '../TranscriptPicker.jsx';
import NumberField from './NumberField.jsx';
import FloatingControls from './FloatingControls.jsx';

const base = (f) => f?.replace(/\.[^.]+$/, '');
const isAudio = (f) => /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i.test(f || '');

export default function TimelineSection({ project, node, update }) {
  const d = node.data; const v = useRef(); const bar = useRef(); const stopAt = useRef(null);
  const [t, setT] = useState(0);
  const [videos, setVideos] = useState([]); const [trs, setTrs] = useState([]); const [slice, setSlice] = useState(null);
  const filesVersion = useFilesVersion();
  const dur = d.duration || 0;
  const hasWin = d.in != null && d.out != null;
  const audio = isAudio(d.videoFile);

  useEffect(() => { api.files(project.id, 'videos').then(setVideos).catch(() => setVideos([])); api.files(project.id, 'transcripts').then(setTrs).catch(() => setTrs([])); }, [project.id, filesVersion]);

  useEffect(() => {
    if (!d.transcriptFile || !hasWin) return setSlice(null);
    const h = setTimeout(() => api.slice(project.id, { file: d.transcriptFile, in: d.in, out: d.out, duration: d.duration }).then(setSlice).catch(() => setSlice(null)), 250);
    return () => clearTimeout(h);
  }, [d.transcriptFile, d.in, d.out, d.duration, project.id]);

  // Smooth playhead: follow the video every animation frame while playing (timeupdate only fires ~4x/s).
  useEffect(() => {
    let raf;
    const tick = () => {
      const el = v.current;
      if (el) {
        setT(el.currentTime);
        if (stopAt.current != null && el.currentTime >= stopAt.current) { el.pause(); stopAt.current = null; }
        if (!el.paused) raf = requestAnimationFrame(tick);
      }
    };
    const el = v.current; if (!el) return;
    const onPlay = () => { raf = requestAnimationFrame(tick); };
    el.addEventListener('play', onPlay); el.addEventListener('seeked', tick);
    return () => { cancelAnimationFrame(raf); el.removeEventListener('play', onPlay); el.removeEventListener('seeked', tick); };
  }, [d.videoFile]);

  const seek = (s) => { if (v.current && Number.isFinite(s)) { v.current.currentTime = s; setT(s); } };
  // Browser recordings (Recorder takes, webm/ogg) carry no duration in their header: duration is Infinity until the browser has scanned to the end,
  // so seek far past the end once, keep the real length when it shows up, and come back to 0. Never store a non-finite duration.
  const takeDuration = (el) => {
    const keep = (x) => { if (Number.isFinite(x) && x > 0 && Math.abs((d.duration || 0) - x) > 0.01) update({ duration: x }); };
    if (Number.isFinite(el.duration)) return keep(el.duration);
    if (el.dataset.probing) return;
    el.dataset.probing = '1';
    const done = () => { if (!Number.isFinite(el.duration)) return; el.removeEventListener('durationchange', done); delete el.dataset.probing; el.currentTime = 0; setT(0); keep(el.duration); };
    el.addEventListener('durationchange', done); el.currentTime = 1e101;
  };
  const pct = (s) => `${(s / (dur || 1)) * 100}%`;
  const timeAt = (clientX) => { const r = bar.current.getBoundingClientRect(); return Math.min(dur, Math.max(0, ((clientX - r.left) / r.width) * dur)); };
  const markIn = (at = t) => update({ in: at, out: d.out != null && d.out > at ? d.out : dur > at ? Math.min(dur, at + 5) : at + 5 }); // length not known yet: never an inverted window
  const markOut = (at = t) => update({ out: at, in: d.in != null && d.in < at ? d.in : Math.max(0, at - 5) });
  const playWindow = () => { if (!hasWin || !v.current) return; seek(d.in); stopAt.current = d.out; v.current.play().catch(() => { stopAt.current = null; }); };

  // Drag the window's edges (or click the bar to seek).
  const drag = (edge) => (e) => {
    e.stopPropagation(); e.preventDefault();
    const move = (ev) => {
      const at = timeAt(ev.clientX);
      if (edge === 'in') update({ in: Math.min(at, (d.out ?? dur) - 0.1) }); else update({ out: Math.max(at, (d.in ?? 0) + 0.1) });
      seek(at);
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  const atts = attachmentsOf(project.nodes, project.edges, node.id); const mediaNode = mediaOf(project.nodes, project.edges, node.id); const trNode = atts.find((a) => a.type === 'transcript' && a.data?.file);
  const pickVideo = (name) => {
    const match = trs.find((f) => base(f.name) === base(name)); // auto-link "talk.srt" when picking "talk.mp4"
    // A transcript that was auto-linked to the PREVIOUS media must not stay on the new one (agents would work from the wrong words).
    const stale = d.transcriptFile && d.videoFile && base(d.transcriptFile) === base(d.videoFile) && base(d.videoFile) !== base(name || '');
    update({ videoFile: name || undefined, in: undefined, out: undefined, duration: undefined, ...(match && (!d.transcriptFile || stale) ? { transcriptFile: match.name } : stale ? { transcriptFile: undefined } : {}) });
  };

  return (<>
    <label>Animation engine<select value={['manim', 'three', 'hyperframes'].includes(d.engine) ? d.engine : 'remotion'} onChange={(e) => { const v = e.target.value; update({ engine: v === 'remotion' ? undefined : v, ...(!d.title || ['Video Node', 'Manim Node', 'ThreeD Video Node', 'Hyperframe Video Node'].includes(d.title) ? { title: v === 'three' ? 'ThreeD Video Node' : v === 'manim' ? 'Manim Node' : v === 'hyperframes' ? 'Hyperframe Video Node' : 'Video Node' } : {}) }); }}>
      <option value="remotion">Remotion (React scene over the video)</option><option value="manim">Manim (Python animation, replaces the picture)</option><option value="three">ThreeD (real-time 3D scene, replaces the picture)</option><option value="hyperframes">HyperFrames (HTML / GSAP composition over the video)</option></select></label>
    <label>Title
      <input value={d.title ?? ''} placeholder="Video Node" onChange={(e) => update({ title: e.target.value })} />
    </label>
    <label>Media (video or audio){mediaNode && <span className="muted small"> · from the attached Media node</span>}
      <select value={d.videoFile || ''} disabled={!!mediaNode} onChange={(e) => pickVideo(e.target.value)}>
        <option value="">— none —</option>{videos.map((f) => <option key={f.name}>{f.name}</option>)}
      </select>
    </label>
    {!videos.length && <div className="muted small">No media yet — upload a video or audio file in the Files tab.</div>}
    {d.videoFile && (<>
      {React.createElement(audio ? 'audio' : 'video', { ref: v, src: mediaUrl(project.id, `videos/${d.videoFile}`), controls: true, className: audio ? 'audio-el' : 'video', tabIndex: 0,
        title: 'Keys: I = mark in, O = mark out, P = play window',
        onKeyDown: (e) => { if (e.key === 'i') markIn(); else if (e.key === 'o') markOut(); else if (e.key === 'p') playWindow(); },
        onLoadedMetadata: (e) => takeDuration(e.target),
        onTimeUpdate: (e) => { if (e.target.paused) setT(e.target.currentTime); } })}
      <div className="bar" ref={bar} onPointerDown={(e) => seek(timeAt(e.clientX))}>
        {hasWin && <div className="range" style={{ left: pct(d.in), width: pct(d.out - d.in) }}>
          <span className="grip l" onPointerDown={drag('in')} title="Drag to adjust in" />
          <span className="grip r" onPointerDown={drag('out')} title="Drag to adjust out" />
        </div>}
        <div className="playhead" style={{ left: pct(t) }} />
      </div>
      <div className="row">
        <button onClick={() => markIn()} title="Key: I">[ In {fmt(t)}</button>
        <button onClick={() => markOut()} title="Key: O">Out ] {fmt(t)}</button>
        <button disabled={!hasWin} onClick={playWindow} title="Key: P"><Icon name="play" /> Play window</button>
        <button className="ghost" disabled={!hasWin} onClick={() => update({ in: undefined, out: undefined })}>Clear</button>
      </div>
      <label className="check" title="When you set the out point, the next node is filled with everything after it"><input type="checkbox" checked={d.splitRest !== false} onChange={(e) => update({ splitRest: e.target.checked })} /> Send the rest of the video (out → end) to the next node</label>
      <div className="row small">
        <span>In <b>{fmt(d.in)}</b> <a onClick={() => d.in != null && seek(d.in)}>go</a></span>
        <span>{hasWin && <>Length <b>{(d.out - d.in).toFixed(1)}s</b></>}</span>
        <span>Out <b>{fmt(d.out)}</b> <a onClick={() => d.out != null && seek(d.out)}>go</a></span>
      </div>
    </>)}
    {!d.videoFile && <label>Duration (seconds)<span className="muted small"> · no media attached</span>
      <NumberField min={0.5} max={3600} step="0.5" value={d.durationSec} placeholder={String(d.clipId && d.clipDuration ? d.clipDuration : 5)} onCommit={(v) => update({ durationSec: v })} />
    </label>}
    {d.videoFile && !audio && d.engine !== 'manim' && d.engine !== 'three' && (mediaNode
      ? <div className="muted small">Floating Object: {mediaNode.data.floating?.enabled ? 'on' : 'off'} · set it in the attached Media node.</div>
      : <FloatingControls project={project} node={node} value={d.floating} onChange={(floating) => update({ floating })} />)}
    {d.videoFile && <label>Source audio volume: {Math.round((d.videoVolume ?? 1) * 100)}%<input type="range" min="0" max="1" step="0.05" value={d.videoVolume ?? 1} onChange={(e) => update({ videoVolume: +e.target.value })} /></label>}
    <label>Transcript
      <select value={d.transcriptFile || ''} disabled={!!trNode} title={trNode ? 'Set by the attached Transcript node' : ''} onChange={(e) => update({ transcriptFile: e.target.value || undefined })}>
        <option value="">— none —</option>{trs.map((f) => <option key={f.name}>{f.name}</option>)}
      </select>
    </label>
    {d.transcriptFile && d.videoFile && (<>
      <label className="muted small">Mark IN / OUT from the transcript <span className="muted">· or set exact times above, both work</span></label>
      <TranscriptPicker project={project} file={d.transcriptFile} mark={hasWin ? d : null} applyLabel="Set IN / OUT" onApply={(r) => { update({ in: +r.in.toFixed(3), out: +r.out.toFixed(3) }); seek(r.in); }} />
    </>)}
    {slice && (<div className="slice">
      {!slice.exact && <em>Plain-text transcript: timing is approximate. Use .srt/.vtt/.json for exact mapping.<br /></em>}
      {slice.exact && slice.segments.length > 0 && (
        <div className="row small"><button className="mini" onClick={() => update({ in: slice.segments[0].start, out: slice.segments.at(-1).end })}>Snap window to cue boundaries</button></div>
      )}
      {slice.exact ? slice.segments.map((s, i) => (
        <div key={i} className="cue" onClick={() => seek(s.start)}><code>{fmt(s.start)}</code> {s.text}</div>
      )) : (slice.text || '(no speech in window)')}
      {slice.exact && !slice.segments.length && '(no speech in window)'}
    </div>)}
    {d.videoFile && !hasWin && <div className="hint">Tip: setting a timeline window for this node improves result precision. Without one, the whole video is used.</div>}
  </>);
}
