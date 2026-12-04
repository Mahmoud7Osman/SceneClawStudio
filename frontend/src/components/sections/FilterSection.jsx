import React, { useEffect, useRef, useState } from 'react';
import { mediaUrl } from '../../lib/api.js';
import { CHROMA_DEFAULTS, attachmentsOf, chromaParams, isAudioFile } from '../../lib/graph.js';
import { drawKeyed } from '../../lib/chromaKey.js';

const Slider = ({ label, hint, value, onChange }) => (
  <label>{label}: {value.toFixed(2)}<input type="range" min="0" max="1" step="0.01" value={value} onChange={(e) => onChange(+e.target.value)} />
    <span className="muted small">{hint}</span></label>);

// Live check of the key on a frame of the attached video, over a checkerboard (transparent = checkerboard shows).
function KeyPreview({ src, params }) {
  const cv = useRef(); const vid = useRef(); const raf = useRef(); const [playing, setPlaying] = useState(false); const [t, setT] = useState(0); const [dur, setDur] = useState(0);
  const paint = () => { if (vid.current?.readyState >= 2) try { drawKeyed(cv.current, vid.current, params); } catch { /* canvas not readable */ } };
  useEffect(paint, [src, params.keyColor, params.similarity, params.smoothness, params.spillSuppression]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!playing) return undefined; const loop = () => { paint(); setT(vid.current?.currentTime || 0); raf.current = requestAnimationFrame(loop); }; raf.current = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf.current); }); // eslint-disable-line react-hooks/exhaustive-deps
  return (<div className="key-preview">
    <video ref={vid} src={src} muted playsInline preload="auto" crossOrigin="anonymous" style={{ display: 'none' }}
      onLoadedMetadata={(e) => { setDur(e.target.duration || 0); e.target.currentTime = Math.min(1, (e.target.duration || 0) / 2); }} onLoadedData={paint} onSeeked={paint} onEnded={() => setPlaying(false)} />
    <canvas ref={cv} className="checker" />
    <div className="row"><button className="mini" onClick={() => { const v = vid.current; if (!v) return; if (playing) { v.pause(); setPlaying(false); } else { setPlaying(true); v.play().catch(() => setPlaying(false)); } }}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
      <input className="grow" type="range" min="0" max={dur || 1} step="0.04" value={t} onChange={(e) => { const v = vid.current; v.currentTime = +e.target.value; setT(+e.target.value); }} /></div>
  </div>);
}

// Filter node: chroma key (green screen). Mirrors Remotion's colorKey(): keyColor, similarity, smoothness, spillSuppression.
export default function FilterSection({ project, node, update }) {
  const d = node.data; const p = chromaParams(d);
  const media = attachmentsOf(project.nodes, project.edges, node.id).find((a) => a.type === 'media' && a.data?.file);
  const audio = media && isAudioFile(media.data.file);
  const assetFiles = attachmentsOf(project.nodes, project.edges, node.id).filter((a) => a.type === 'assets').flatMap((a) => a.data?.files || []);
  const assetVideo = assetFiles.find((f) => /\.(mov|mp4|webm|m4v|mkv)$/i.test(f)); // an Assets input: keyed elements the scene places itself
  const prevSrc = media && !audio ? mediaUrl(project.id, `videos/${media.data.file}`) : assetVideo ? mediaUrl(project.id, assetVideo) : null;
  const set = (patch) => update(patch);
  return (<>
    <div className="muted small">Removes a solid background colour (chroma key / green screen) from the video of the Media node attached below, so what is behind it shows through. Chain: <b>Media → Filter → Video node</b>. Audio files cannot be keyed.</div>
    {!media && !assetFiles.length && <div className="hint">No input yet: hover the dot at the bottom of this node and attach a <b>Media</b> node (the video node's own footage) or an <b>Assets</b> node (a green-screen clip or image the scene places itself, e.g. a cat).</div>}
    {assetFiles.length > 0 && <div className="hint">Assets input: {assetFiles.length} keyed file{assetFiles.length > 1 ? 's' : ''} (not the video's own picture). The scene agents get them with this key and decide where and when to show them.</div>}
    {audio && <div className="hint">“{media.data.file}” is an audio file: chroma key needs a video, so this filter is ignored.</div>}
    <label className="row"><input type="checkbox" checked={d.enabled !== false} onChange={(e) => set({ enabled: e.target.checked })} /> Filter on (untick to compare with the original)</label>
    <label>Key colour
      <div className="row"><input type="color" value={p.keyColor} onChange={(e) => set({ keyColor: e.target.value })} /><code>{p.keyColor}</code>
        <button className="mini" onClick={() => set({ keyColor: '#00ff00' })}>Green</button><button className="mini" onClick={() => set({ keyColor: '#0000ff' })}>Blue</button></div></label>
    <Slider label="Similarity (tolerance)" hint="How close to the key colour a pixel must be to disappear. Raise it until the background is gone; too high eats the subject." value={p.similarity} onChange={(v) => set({ similarity: v })} />
    <Slider label="Smoothness (edge feather)" hint="0 = hard cut-out edge; higher = softer, semi-transparent edge." value={p.smoothness} onChange={(v) => set({ smoothness: v })} />
    <Slider label="Spill suppression" hint="Removes key-colour light bleeding onto hair and edges (green fringes)." value={p.spillSuppression} onChange={(v) => set({ spillSuppression: v })} />
    <div className="row"><button className="mini" onClick={() => set({ ...CHROMA_DEFAULTS })}>Reset to defaults</button></div>
    {prevSrc && d.enabled !== false && <KeyPreview key={prevSrc} src={prevSrc} params={p} />}
    <div className="muted small">The keyed video plays over black (and under any scene the agents write). Preview and Render video both apply it.</div>
  </>);
}
