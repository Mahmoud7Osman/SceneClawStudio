import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, fmt, mediaUrl } from '../lib/api.js';
import { toast } from '../lib/notify.jsx';
import './transcript-editor.css';

const stem = (n) => n.replace(/\.words\.(json|srt)$/i, '').replace(/\.[^.]+$/, '');
const isAudio = (n) => /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i.test(n || '');
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
// Media Injector pauses (<delay N>, N seconds) are shown as chips; they are saved in the text like any correction.
const withTags = (s) => String(s).split(/(<\s*delay\b[^>]*>)/i).map((p, k) => (k % 2 ? <span key={k} className="te-delay" title="A pause the Media Injector inserts here">{p.replace(/^<\s*delay\s*[:=]?\s*/i, '⏸ ').replace(/\s*s?\s*>$/, 's')}</span> : p));

// Play the media and read the transcript live: the current word / cue is highlighted and followed. Click a word (or a cue's time) to jump
// there, double-click a word (click a cue) to correct it. Timing never changes; only the text does. Save writes the file in place.
export default function TranscriptEditor({ projectId, file, onClose, onSaved }) {
  const [data, setData] = useState(null); const [err, setErr] = useState('');
  const [texts, setTexts] = useState([]); const [orig, setOrig] = useState([]);
  const [videos, setVideos] = useState([]); const [media, setMedia] = useState('');
  const [t, setT] = useState(0); const [editing, setEditing] = useState(null); const [follow, setFollow] = useState(true);
  const [rate, setRate] = useState(1); const [busy, setBusy] = useState(false);
  const player = useRef(null); const body = useRef(null); const raf = useRef(0);

  const load = () => api.transcriptItems(projectId, file).then((r) => { setData(r); setTexts(r.items.map((x) => x.text)); setOrig(r.items.map((x) => x.text)); }).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
    api.files(projectId, 'videos').then((v) => { setVideos(v); setMedia(v.find((x) => stem(x.name) === stem(file))?.name || v[0]?.name || ''); }).catch(() => {});
  }, [projectId, file]);

  const items = data?.items || []; const words = data?.format === 'words';
  const dirty = useMemo(() => texts.some((x, i) => x !== orig[i]), [texts, orig]);
  const changed = (i) => texts[i] !== orig[i];

  // Index of the item being spoken at time t: the last one that started, as long as it has not been over for long (words) or has not ended (cues).
  const active = useMemo(() => {
    let lo = 0, hi = items.length - 1, k = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (items[m].start <= t) { k = m; lo = m + 1; } else hi = m - 1; }
    if (k < 0) return -1;
    return t <= items[k].end + (words ? 0.5 : 0) ? k : -1;
  }, [items, t, words]);

  // Smooth clock while playing (timeupdate alone is ~4 Hz, too coarse for words).
  useEffect(() => {
    const v = player.current; if (!v) return;
    const tick = () => { setT(v.currentTime); raf.current = requestAnimationFrame(tick); };
    const on = () => { cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(tick); };
    const off = () => { cancelAnimationFrame(raf.current); setT(v.currentTime); };
    v.addEventListener('play', on); v.addEventListener('pause', off); v.addEventListener('ended', off); v.addEventListener('seeked', off);
    return () => { cancelAnimationFrame(raf.current); ['play', 'pause', 'ended', 'seeked'].forEach((e, i) => v.removeEventListener(e, [on, off, off, off][i])); };
  }, [media]);
  useEffect(() => { if (player.current) player.current.playbackRate = rate; }, [rate, media]);
  useEffect(() => { if (follow && editing == null && active >= 0) body.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active, follow, editing]);

  const seek = (i, play = true) => { const v = player.current; if (!v) return; v.currentTime = Math.max(0, items[i].start - 0.05); setT(v.currentTime); if (play) v.play().catch(() => {}); };
  const set = (i, v) => setTexts((a) => a.map((x, k) => (k === i ? v : x)));
  const stop = (e) => e.stopPropagation();
  const key = (i, e) => {
    if (e.key === 'Escape') { stop(e); setEditing(null); }
    else if (e.key === 'Enter' && !e.shiftKey) { stop(e); e.preventDefault(); setEditing(null); }
    else if (e.key === 'Tab') { e.preventDefault(); const n = i + (e.shiftKey ? -1 : 1); if (n >= 0 && n < items.length) { setEditing(n); seek(n, false); } else setEditing(null); }
  };
  const revert = () => { setTexts(orig); setEditing(null); };
  const save = async () => {
    setBusy(true);
    try { const r = await api.saveTranscriptItems(projectId, file, texts); setOrig(texts); setEditing(null); onSaved?.(r); toast('Transcript saved', r.updated.join(', ')); }
    catch (e) { toast('Could not save the transcript', e.message, 'error'); } finally { setBusy(false); }
  };
  const close = () => { if (!dirty || window.confirm('Discard your unsaved corrections?')) onClose(); };
  useEffect(() => { const k = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (dirty && !busy) save(); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); });

  // word view: group words into readable lines
  const lines = useMemo(() => {
    if (!words) return [];
    const out = []; let cur = [];
    items.forEach((w, i) => { cur.push(i); const nx = items[i + 1]; if (!nx || nx.start - w.end > 0.7 || (/[.!?]$/.test(texts[i]) && cur.length >= 6) || cur.length >= 16) { out.push(cur); cur = []; } });
    return out;
  }, [items, words]); // eslint-disable-line react-hooks/exhaustive-deps

  const word = (i) => editing === i
    ? <input key={i} data-i={i} className="tw-input" autoFocus size={Math.max(2, texts[i].length + 1)} value={texts[i]} onChange={(e) => set(i, e.target.value)} onBlur={() => setEditing(null)} onKeyDown={(e) => key(i, e)} onFocus={(e) => e.target.select()} />
    : <span key={i} data-i={i} className={`tw ${active === i ? 'active' : ''} ${i < active ? 'past' : ''} ${changed(i) ? 'edited' : ''}`} title={`${fmt(items[i].start)}${changed(i) ? ` · was “${orig[i]}”` : ''}`}
        onClick={() => seek(i)} onDoubleClick={() => { player.current?.pause(); setEditing(i); }}>{withTags(texts[i])}</span>;

  const cue = (c, i) => (<div key={i} data-i={i} className={`te-cue ${active === i ? 'active' : ''} ${changed(i) ? 'edited' : ''}`}>
    <span className="te-time" title="Play from here" onClick={() => seek(i)}>{fmt(c.start)}</span>
    {editing === i
      ? <textarea autoFocus rows={Math.max(1, Math.ceil(texts[i].length / 70))} value={texts[i]} onChange={(e) => set(i, e.target.value)} onBlur={() => setEditing(null)} onKeyDown={(e) => key(i, e)} onFocus={(e) => e.target.setSelectionRange(texts[i].length, texts[i].length)} />
      : <span className="te-text" onClick={() => { player.current?.pause(); setEditing(i); }}>{texts[i] ? withTags(texts[i]) : <i className="muted">(empty)</i>}</span>}
  </div>);

  return (<div className="te">
    {err && <div className="err">{err}</div>}
    <div className="te-player">
      {media ? <video ref={player} key={media} src={mediaUrl(projectId, `videos/${media}`)} controls playsInline preload="metadata" className={isAudio(media) ? 'audio-only' : ''} />
        : <div className="hint small">No media file in this project matches this transcript. Upload the audio or video under Files → Media to play along.</div>}
      <div className="te-bar">
        {videos.length > 0 && <label className="inline">Media<select value={media} onChange={(e) => setMedia(e.target.value)}>{videos.map((v) => <option key={v.name}>{v.name}</option>)}</select></label>}
        <label className="inline">Speed<select value={rate} onChange={(e) => setRate(+e.target.value)}>{RATES.map((r) => <option key={r} value={r}>{r}×</option>)}</select></label>
        <label className="check"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />Follow playback</label>
        <span className="grow" />
        <span className="muted small">{fmt(t)}</span>
      </div>
    </div>
    <div className="te-hint">{words ? 'Click a word to play from it. Double-click to correct it; Tab moves to the next word, Enter or Esc finishes.' : 'Click a time to play from that cue. Click the text to correct it; Tab moves to the next cue, Enter or Esc finishes.'} Timing is never changed. To mark a pause for the Media Injector, type <code>&lt;delay 0.5&gt;</code> (seconds) after or before a word. Ctrl+S saves.</div>
    <div className="te-body" ref={body}>
      {!data && !err && <div className="spinner" />}
      {words ? lines.map((ln, k) => <div className="te-line" key={k}><span className="te-time" onClick={() => seek(ln[0])}>{fmt(items[ln[0]].start)}</span>{ln.map(word)}</div>) : items.map(cue)}
    </div>
    <div className="row">
      <span className="muted small grow">{dirty ? `${texts.filter((x, i) => x !== orig[i]).length} correction(s) not saved` : 'No changes'}</span>
      <button disabled={!dirty || busy} onClick={revert}>Revert</button>
      <button className="primary" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save transcript'}</button>
      <button className="te-close" onClick={close}>Close</button>
    </div>
  </div>);
}
