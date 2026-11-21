import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { toast } from '../lib/notify.jsx';

// SceneFlow clips saved in Global. onPick(clip) adds one to the timeline.
export default function ClipsList({ onPick, version = 0 }) {
  const [clips, setClips] = useState(null); const load = () => api.clips().then(setClips).catch(() => setClips([]));
  useEffect(() => { load(); }, [version]);
  const rename = async (c) => { const n = prompt('Rename clip', c.name); if (n && n.trim()) { await api.renameClip(c.id, n.trim()); load(); } };
  const del = async (c) => { if (!confirm(`Delete the clip “${c.name}”? Projects that already added it keep their copy.`)) return; await api.deleteClip(c.id); toast('Clip deleted', c.name); load(); };
  if (!clips) return <div className="muted small">Loading…</div>;
  if (!clips.length) return <div className="muted small">No SceneFlow clips yet. Open a node that has a scene and use “Save as SceneFlow clip”.</div>;
  return (<div className="col" style={{ display: 'grid', gap: 6 }}>{clips.map((c) => (
    <div key={c.id} className="clip-row" onClick={() => onPick?.(c)} style={{ cursor: onPick ? 'pointer' : 'default' }} title={onPick ? 'Add to the timeline' : ''}>
      <span style={{ fontSize: 18 }}>{c.type === 'transition' ? '↔' : '🎬'}</span>
      <span className="grow"><b>{c.name}</b><br /><span className="muted small">{c.type} · {c.durationSec}s{c.assets?.length ? ` · ${c.assets.length} file${c.assets.length > 1 ? 's' : ''}` : ''}</span></span>
      <button className="mini ghost" title="Rename" onClick={(e) => { e.stopPropagation(); rename(c); }}>✎</button>
      <button className="mini ghost" title="Delete" onClick={(e) => { e.stopPropagation(); del(c); }}>✕</button>
    </div>))}</div>);
}
