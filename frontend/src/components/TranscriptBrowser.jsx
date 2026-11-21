import React, { useEffect, useState } from 'react';
import { api, fmt } from '../lib/api.js';
import Modal from './Modal.jsx';

// Browse a transcript; select one or more cues (shift-click for a range) and turn them into video nodes.
export default function TranscriptBrowser({ projectId, file, onClose, appendNodes }) {
  const [cues, setCues] = useState(null); const [exact, setExact] = useState(true); const [videos, setVideos] = useState([]);
  const [sel, setSel] = useState([]); const [anchor, setAnchor] = useState(null); const [video, setVideo] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    api.slice(projectId, { file, in: 0, out: 1e9, duration: 0 }).then((r) => { setCues(r.segments); setExact(r.exact); }).catch(() => setCues([]));
    api.files(projectId, 'videos').then((v) => { setVideos(v); const b = file.replace(/\.[^.]+$/, ''); setVideo(v.find((x) => x.name.replace(/\.[^.]+$/, '') === b)?.name || v[0]?.name || ''); });
  }, [projectId, file]);
  const click = (i, e) => {
    if (e.shiftKey && anchor != null) { const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)]; setSel(Array.from({ length: b - a + 1 }, (_, k) => a + k)); }
    else { setSel(sel.includes(i) ? sel.filter((x) => x !== i) : [...sel, i].sort((x, y) => x - y)); setAnchor(i); }
  };
  const groups = () => { // contiguous selections become one node each
    const out = []; for (const i of sel) { const g = out[out.length - 1]; if (g && g.at(-1) === i - 1) g.push(i); else out.push([i]); }
    return out.map((g) => ({ in: cues[g[0]].start, out: cues[g.at(-1)].end, title: cues[g[0]].text.split(/\s+/).slice(0, 6).join(' ') }));
  };
  const create = (each) => {
    const segs = each ? sel.map((i) => ({ in: cues[i].start, out: cues[i].end, title: cues[i].text.split(/\s+/).slice(0, 6).join(' ') })) : groups();
    appendNodes(segs, { videoFile: video, transcriptFile: file }); onClose();
  };
  return (<Modal wide title={`Transcript — ${file}`} onClose={onClose}>
    {!exact && <div className="hint small">Plain-text transcript: timing is approximate. Use .srt/.vtt/.json for exact windows.</div>}
    <div className="row"><input className="grow" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
      <label className="inline">Media<select value={video} onChange={(e) => setVideo(e.target.value)}>{videos.map((v) => <option key={v.name}>{v.name}</option>)}</select></label></div>
    <div className="muted small">Click cues to select, shift-click for a range. Contiguous selections become one node.</div>
    <div className="cue-list">{cues === null ? <div className="spinner" /> : cues.map((c, i) => (!q || c.text.toLowerCase().includes(q.toLowerCase())) && (
      <div key={i} className={`cue ${sel.includes(i) ? 'sel' : ''}`} onClick={(e) => click(i, e)}><code>{fmt(c.start)}</code> {c.text}</div>))}</div>
    <div className="row">
      <span className="muted small grow">{sel.length} cue(s) selected</span>
      <button disabled={!sel.length || !video} onClick={() => create(false)}>Create {sel.length ? groups().length : ''} node(s) from selection</button>
      <button disabled={sel.length < 2 || !video} onClick={() => create(true)}>One node per cue</button>
    </div>
  </Modal>);
}
