import React, { useEffect, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { api, mediaUrl } from '../../lib/api.js';
import { bumpFiles } from '../../lib/hooks.js';

const pick = (list) => list.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

// A take keeps recording when the panel closes (clicking the canvas, another node, the Video tab): the recorder lives here, per node, not in the panel.
// state: idle | starting | recording | saving. update is the latest panel's update(), so a take that ends after the panel closed still lands on its node.
const extOf = (mime, hadVideo) => (hadVideo ? (/mp4/.test(mime) ? 'mp4' : 'webm') : (/ogg/.test(mime) ? 'ogg' : /mp4/.test(mime) ? 'm4a' : 'opus')); // audio-only files get an audio extension so the rest of SceneFlow treats them as audio (ffmpeg detects the real container)
const sessions = new Map(); const subs = new Set();
const sessionOf = (id) => { if (!sessions.has(id)) sessions.set(id, { state: 'idle', err: '', rec: null, stream: null, chunks: [], startedAt: 0, update: null }); return sessions.get(id); };
const emit = () => subs.forEach((f) => f());
const stopTracks = (s) => { s.stream?.getTracks().forEach((t) => t.stop()); s.stream = null; };

// Recorder tool: records from the microphone and/or camera in the browser and saves the take to the project's Files → Videos,
// where Media nodes and Video nodes can use it. Audio is on by default, video off.
export default function RecorderSection({ project, node, update }) {
  const d = node.data; const audio = d.audio !== false; const video = !!d.video; const useName = !!d.useName;
  const s = sessionOf(node.id); s.update = update;
  const [, tick] = useState(0); const live = useRef(null);
  const { state, err } = s; const setErr = (e) => { s.err = e; emit(); };
  const secs = state === 'recording' ? Math.max(0, Math.floor((Date.now() - s.startedAt) / 1000)) : 0;
  useEffect(() => { const f = () => tick((x) => x + 1); subs.add(f); return () => subs.delete(f); }, []);
  useEffect(() => { if (state !== 'recording') return undefined; const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, [state]);
  useEffect(() => { if (live.current) live.current.srcObject = state === 'recording' && video ? s.stream : null; }, [state, video, s]);

  const start = async () => {
    if (s.state !== 'idle') return; // a double click must not open a second recorder (and leave the mic on)
    setErr('');
    if (!audio && !video) return setErr('Turn on Audio, Video, or both.');
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return setErr('This browser cannot record (needs getUserMedia and MediaRecorder, on localhost or HTTPS).');
    if (useName && !String(d.takeName || '').trim()) return setErr('Type a name for the recordings, or turn off “Name the files myself”.');
    s.name = useName ? String(d.takeName).trim() : ''; s.state = 'starting'; emit();
    try {
      s.stream = await navigator.mediaDevices.getUserMedia({ audio, video });
      const mime = video ? pick(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']) : pick(['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']);
      const r = new MediaRecorder(s.stream, mime ? { mimeType: mime } : undefined);
      s.chunks = []; r.ondataavailable = (e) => e.data.size && s.chunks.push(e.data);
      r.onstop = () => save(r.mimeType || mime, video);
      r.start(1000); s.rec = r; s.startedAt = Date.now(); s.state = 'recording'; emit();
    } catch (e) { stopTracks(s); s.state = 'idle'; setErr(e.name === 'NotAllowedError' ? 'Permission denied: allow the microphone/camera for this site in the browser.' : e.name === 'NotFoundError' ? 'No microphone/camera found.' : e.message); }
  };
  const stop = () => { s.state = 'saving'; emit(); s.rec?.stop(); stopTracks(s); };
  const save = async (mime, hadVideo) => {
    try {
      const blob = new Blob(s.chunks, { type: mime }); s.chunks = []; s.rec = null;
      const ext = extOf(mime, hadVideo);
      const r = await api.recorderSave(project.id, node.id, blob, ext, s.name); const name = r.file; // saved (and numbered) by the server; a wired Media node already has it
      s.update({ file: name }); bumpFiles(); s.state = 'idle'; emit();
    } catch (e) { s.state = 'idle'; setErr(`Could not save: ${e.message}`); }
  };
  const busy = state !== 'idle'; const ext = extOf(pick(video ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] : ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']), video);
  const [next, setNext] = useState(null);
  useEffect(() => { if (!useName || !String(d.takeName || '').trim()) { setNext(null); return undefined; } let live2 = true; const t = setTimeout(() => api.recorderNext(project.id, d.takeName, ext).then((r) => live2 && setNext(r)).catch(() => live2 && setNext(null)), 250); return () => { live2 = false; clearTimeout(t); }; }, [useName, d.takeName, ext, project.id, d.file, state]);
  return (<>
    <div className="row">
      <label className="check"><input type="checkbox" checked={audio} disabled={busy} onChange={(e) => update({ audio: e.target.checked })} /> <Icon name="mic" /> Audio</label>
      <label className="check"><input type="checkbox" checked={video} disabled={busy} onChange={(e) => update({ video: e.target.checked })} /> <Icon name="camera" /> Video</label>
    </div>
    <label className="check" title="Instead of a date-and-time name, save the takes as name_1, name_2, name_3…"><input type="checkbox" checked={useName} disabled={busy} onChange={(e) => update({ useName: e.target.checked })} /> Name the files myself</label>
    {useName && <div className="field"><input value={d.takeName || ''} placeholder="e.g. test" disabled={busy} onChange={(e) => update({ takeName: e.target.value })} />
      <span className="fhelp">{next ? <>The next take is saved as <b>{next.name}</b>; the number goes up with every recording.</> : <>Takes are saved as <b>name_1</b>, <b>name_2</b>, <b>name_3</b>… (the extension comes from the recording).</>}</span></div>}
    <div className="muted small">{audio && video ? 'Records video with sound.' : video ? 'Records the camera only (no sound).' : audio ? 'Records audio only.' : 'Pick at least one.'}</div>
    {video && <video ref={live} className="video" muted autoPlay playsInline style={{ display: state === 'recording' ? 'block' : 'none' }} />}
    {state === 'recording' ? <button className="danger wide" onClick={stop}><Icon name="stop" /> Stop · {fmt(secs)}</button>
      : <button className="primary wide" disabled={busy || (!audio && !video)} onClick={start}>{state === 'saving' ? 'Saving…' : state === 'starting' ? 'Starting…' : <><Icon name="record" /> Start recording</>}</button>}
    {err && <div className="err">{err}</div>}
    {d.file && state === 'idle' && <>
      <h4>Last recording</h4>
      {/\.(opus|ogg|m4a|mp3|wav)$/i.test(d.file) ? <audio controls src={mediaUrl(project.id, `videos/${d.file}`)} style={{ width: '100%' }} /> : <video className="video" controls src={mediaUrl(project.id, `videos/${d.file}`)} />}
      <div className="muted small">Saved as <b>videos/{d.file}</b>. Wire the Recorder's <b>output</b> to a Media node to put every take into it, or pick the file in a Video node.</div>
    </>}
  </>);
}
