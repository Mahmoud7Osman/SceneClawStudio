import React, { useEffect, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { mediaUrl } from '../../lib/api.js';
import { CHROMA_DEFAULTS, CK_PREVIEW, CK_RENDER, attachmentsOf, chromaParams, isAudioFile } from '../../lib/graph.js';
import { drawKeyed } from '../../lib/chromaKey.js';

export const Slider = ({ label, hint, value, onChange }) => (
  <label>{label}: {value.toFixed(2)}<input type="range" min="0" max="1" step="0.01" value={value} onChange={(e) => onChange(+e.target.value)} />
    <span className="muted small">{hint}</span></label>);

// Live check of the key on a frame of the attached video, over a checkerboard (transparent = checkerboard shows).
export function KeyPreview({ src, params }) {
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

const lastRun = (runs, node) => (runs || []).find((r) => r.node === node.id && r.kind === 'chromakey');
// Chroma Key (ToolBox): tune the key once, see it live (Preview ports), then burn it into the media (Render ports).
export default function ChromaKeySection({ project, node, update, runs, startRun }) {
  const d = node.data; const p = chromaParams(d); const [err, setErr] = useState(''); const [sel, setSel] = useState('');
  const media = attachmentsOf(project.nodes, project.edges, node.id).filter((a) => a.type === 'media' && a.data?.file);
  const cur = media.find((m) => m.id === sel) || media.find((m) => !isAudioFile(m.data.file)) || media[0];
  const wired = (m, h) => project.edges.filter((e) => e.source === node.id && e.sourceHandle === `${h}${m.id}`).map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const r = lastRun(runs, node); const busy = r?.status === 'running';
  const go = async (mode) => { setErr(''); try { await startRun(node.id, { kind: 'chromakey', node: node.id, mode }); } catch (e) { setErr(e.message); } };
  const anyRender = media.some((m) => wired(m, CK_RENDER).length);
  const set = (patch) => update(patch);
  return (<>
    <div className="muted small">Attach <b>Media</b> nodes (dot at the bottom). Each one gets a <b>Preview</b> output (wire it to a Media node: that node is keyed live in the preview, nothing is rendered) and a <b>Render</b> output (wire it to the Media node that should receive the burned transparent video). Trigger: <b>trigger</b> = hand the media to the Preview ports; <b>render</b> = burn the key into new files.</div>
    {!media.length && <div className="hint">No media yet: hover the dot at the bottom of this node and attach a <b>Media</b> node.</div>}
    {media.length > 0 && <div className="whx-info">{media.map((m) => (<div key={m.id} className="small"><Icon name="media" /> <b>{m.data.file}</b>{isAudioFile(m.data.file) ? ' (audio: cannot be keyed)' : ''} · Preview → {wired(m, CK_PREVIEW).length ? `${wired(m, CK_PREVIEW).length} node` : 'not wired'} · Render → {wired(m, CK_RENDER).length ? `${wired(m, CK_RENDER).length} node` : 'not wired'}</div>))}</div>}
    <label className="row"><input type="checkbox" checked={d.enabled !== false} onChange={(e) => set({ enabled: e.target.checked })} /> Key on (untick to compare with the original)</label>
    <label>Key colour
      <div className="row"><input type="color" value={p.keyColor} onChange={(e) => set({ keyColor: e.target.value })} /><code>{p.keyColor}</code>
        <button className="mini" onClick={() => set({ keyColor: '#00ff00' })}>Green</button><button className="mini" onClick={() => set({ keyColor: '#0000ff' })}>Blue</button></div></label>
    <Slider label="Similarity (tolerance)" hint="How close to the key colour a pixel must be to disappear. Raise it until the background is gone; too high eats the subject." value={p.similarity} onChange={(v) => set({ similarity: v })} />
    <Slider label="Smoothness (edge feather)" hint="0 = hard cut-out edge; higher = softer, semi-transparent edge." value={p.smoothness} onChange={(v) => set({ smoothness: v })} />
    <Slider label="Spill suppression" hint="Removes key-colour light bleeding onto hair and edges (green fringes)." value={p.spillSuppression} onChange={(v) => set({ spillSuppression: v })} />
    <div className="row"><button className="mini" onClick={() => set({ ...CHROMA_DEFAULTS })}>Reset to defaults</button></div>
    <label>Burn quality
      <select value={d.quality || 'fast'} onChange={(e) => set({ quality: e.target.value })}>
        <option value="fast">Fast (about 5× faster than Best, slightly softer)</option><option value="balanced">Balanced</option><option value="best">Best (slowest)</option></select>
      <span className="muted small">Only affects “Burn into media”. VP9 with transparency is slow to encode: Fast ≈ 110 frames/s, Balanced ≈ 48, Best ≈ 21 (1080×1080, this machine).</span></label>
    {media.length > 1 && <label className="small muted">Check the key on
      <select value={cur?.id || ''} onChange={(e) => setSel(e.target.value)}>{media.map((m) => <option key={m.id} value={m.id}>{m.data.file}</option>)}</select></label>}
    {cur && !isAudioFile(cur.data.file) && d.enabled !== false && <KeyPreview key={cur.data.file} src={mediaUrl(project.id, `videos/${cur.data.file}`)} params={p} />}
    <div className="row">
      <button className="mini" disabled={busy || !media.length} onClick={() => go('preview')} title="Hand every attached media to the Media node wired to its Preview port (keyed live, nothing rendered)">Apply to Preview ports</button>
      <button className="mini" disabled={busy || !anyRender} onClick={() => go('render')} title="Burn the key into a new transparent video (WebM) per media whose Render port is wired, and put it in that Media node">{busy && r?.params?.mode === 'render' ? 'Burning…' : 'Burn into media (Render)'}</button></div>
    {err && <div className="hint err">{err}</div>}
    {r && <div className="muted small">Last run: {r.status}{r.error ? ` — ${r.error}` : ''}</div>}
    <div className="muted small">Burned files are WebM (VP9 + alpha) saved in Files → Videos; the original media is never touched. Burning uses the same maths as the live key, so it looks like what you tuned.</div>
  </>);
}
