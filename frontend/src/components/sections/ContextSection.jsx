import React, { useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { api, mediaUrl } from '../../lib/api.js';
import { bumpFiles } from '../../lib/hooks.js';
import { toast } from '../../lib/notify.jsx';

// Context node: background information for the agents (what the video is about), not instructions.
// Raw text, links, and images (paste with Ctrl+V anywhere in this section, drop, or choose files).
export default function ContextSection({ project, node, update }) {
  const d = node.data; const images = d.images || []; const [busy, setBusy] = useState(false); const [over, setOver] = useState(false); const pick = useRef();
  const imgRef = useRef(images); imgRef.current = images; // the list as it is when an upload ends: two overlapping pastes must both stay
  const links = String(d.urls || '').split(/\s+/).filter((u) => /^https?:\/\//i.test(u));
  const addImages = async (files) => {
    const imgs = [...files].filter((f) => f.type.startsWith('image/')); if (!imgs.length) return false;
    setBusy(true);
    try {
      const refs = [];
      for (const [i, f] of imgs.entries()) {
        const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '');
        const name = `context-${Date.now().toString(36)}${i}.${ext}`;
        await api.upload(project.id, 'examples', new File([f], name, { type: f.type })); refs.push(`examples/${name}`);
      }
      update({ images: [...imgRef.current, ...refs] }); bumpFiles();
    } catch (e) { toast('Could not add image', e.message, 'error'); } finally { setBusy(false); }
    return true;
  };
  const onPaste = (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.some((x) => x.type.startsWith('image/'))) { e.preventDefault(); addImages(f); } }; // plain text pastes normally
  return (<div onPaste={onPaste}>
    <div className="hint info small"><Icon name="clipboard" /> <b>Context, not commands.</b> Tell the agents what the video is about — facts, background, notes, screenshots. Use a Prompt node for instructions.</div>
    <label>Text
      <textarea rows={7} value={d.text || ''} placeholder="Paste raw text: an article, notes, a product description, a transcript excerpt…" onChange={(e) => update({ text: e.target.value })} />
    </label>
    <label>Links (one per line)
      <textarea rows={3} value={d.urls || ''} placeholder="https://…" onChange={(e) => update({ urls: e.target.value })} />
    </label>
    <div className="muted small">{links.length} link{links.length === 1 ? '' : 's'} — a Research node reads them.</div>
    <h4>Images</h4>
    <label className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); addImages(e.dataTransfer.files); }}>
      {busy ? 'Adding…' : 'Paste an image (Ctrl+V), drop files, or click to choose'}
      <input ref={pick} type="file" accept="image/*" multiple onChange={(e) => { addImages(e.target.files); e.target.value = ''; }} />
    </label>
    <div className="thumbs">{images.map((r) => (<div key={r} className="thumb on ctx-thumb" title={r}><img src={mediaUrl(project.id, r)} />
      <button className="mini ctx-x" onClick={() => update({ images: images.filter((x) => x !== r) })} title="Remove"><Icon name="x" /></button></div>))}</div>
  </div>);
}
