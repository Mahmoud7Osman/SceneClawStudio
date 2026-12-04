import React, { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { api } from '../lib/api.js';
import { toast } from '../lib/notify.jsx';
import Modal from './Modal.jsx';
import LivePreview from './LivePreview.jsx';

// SceneClaw clips saved in Global. onPick(clip) adds one to the timeline.
// kind: 'clips' = timeline clips (default), 'templates' = saved Template nodes (they never show up as timeline clips)
// items / onChanged: the parent already loaded (and folder-filtered) them; onMove(e, item): drag or move one into a Global folder
export default function ClipsList({ onPick, version = 0, kind = 'clips', projectId, items, onChanged, onMove }) {
  const tpl = kind === 'templates';
  const [own, setClips] = useState(null); const [pv, setPv] = useState(null); const clips = items ? items.filter((c) => !!c.template === tpl) : own;
  const load = () => (items ? onChanged?.() : api.clips().then((l) => setClips(l.filter((c) => !!c.template === tpl))).catch(() => setClips([])));
  useEffect(() => { if (!items) load(); }, [version]);
  const rename = async (c) => { const n = prompt('Rename clip', c.name); if (n && n.trim()) { try { await api.renameClip(c.id, n.trim()); load(); } catch (e) { toast('Could not rename', e.message, 'error'); } } };
  const del = async (c) => { if (!confirm(`Delete the clip “${c.name}”? Projects that already added it keep their copy.`)) return; try { await api.deleteClip(c.id); toast('Clip deleted', c.name); load(); } catch (e) { toast('Could not delete', e.message, 'error'); } };
  if (!clips) return <div className="muted small">Loading…</div>;
  if (!clips.length) return <div className="muted small">{tpl ? 'No saved templates yet. Open a Template node and use “Save to Global”.' : 'No SceneClaw clips yet. Open a node that has a scene and use “Save as SceneClaw clip”.'}</div>;
  return (<><div className="col" style={{ display: 'grid', gap: 6 }}>{clips.map((c) => (
    <div key={c.id} className="clip-row" onClick={() => onPick?.(c)} style={{ cursor: onPick ? 'pointer' : 'default' }} title={onPick ? (tpl ? 'Add as a Template node' : 'Add to the timeline') : ''}
      draggable={!!onMove} onDragStart={(e) => { e.dataTransfer.setData('application/x-sf-saved', JSON.stringify({ kind: 'clip', id: c.id })); e.dataTransfer.effectAllowed = 'move'; }}>
      <span style={{ fontSize: 18 }}><Icon name={c.template ? 'puzzle' : c.type === 'transition' ? 'swap' : 'film'} size={18} style={{ margin: 0 }} /></span>
      <span className="grow"><b>{c.name}</b><br /><span className="muted small">{c.static ? 'static template' : `${c.type} · ${c.durationSec}s`}{c.assets?.length ? ` · ${c.assets.length} file${c.assets.length > 1 ? 's' : ''}` : ''}</span></span>
      {projectId && c.type !== 'transition' && <button className="mini" title="Preview" onClick={(e) => { e.stopPropagation(); setPv(c); }}><Icon name="play" size={13} /> Preview</button>}
      {onMove && <button className="mini ghost" title="Move into a folder" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onMove(e, { kind: 'clip', id: c.id, name: c.name, folder: c.folder || '' }); }}><Icon name="folder" size={13} /></button>}
      <button className="mini ghost" title="Rename" onClick={(e) => { e.stopPropagation(); rename(c); }}><Icon name="edit" /></button>
      <button className="mini ghost" title="Delete" onClick={(e) => { e.stopPropagation(); del(c); }}><Icon name="x" /></button>
    </div>))}</div>
    {pv && <Modal wide title={`${pv.name} · ${pv.static ? 'static' : `${pv.durationSec}s`}`} onClose={() => setPv(null)}><div className="clip-prev"><LivePreview projectId={projectId} templateId={`clip:${pv.id}`} refreshKey={pv.id} /></div></Modal>}</>);
}
