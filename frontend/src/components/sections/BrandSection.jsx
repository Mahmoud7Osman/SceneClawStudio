import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';

// Brand node: same fields as the project Brand kit. On Start it replaces the project kit for every node; on a Video or Transition node it overrides it there.
export default function BrandSection({ node, update }) {
  const d = node.data; const colors = d.colors || []; const fonts = d.fonts || { heading: '', body: '' };
  const [images, setImages] = useState([]); const fv = useFilesVersion();
  useEffect(() => { api.files('global').then((f) => setImages(f.filter((x) => /\.(png|jpe?g|svg|webp|gif)$/i.test(x.name)))).catch(() => {}); }, [fv]);
  const fromProject = async () => { const b = await api.brand(); update({ name: b.name, colors: b.colors, fonts: b.fonts, logo: b.logo, notes: b.notes }); };
  return (<div className="form">
    <div className="muted small">Attached to Start: replaces the project Brand kit for every node. Attached to a Video / Transition node: overrides it for that node only.</div>
    <button className="mini" onClick={fromProject}>Copy the project Brand kit here</button>
    <label>Brand name<input value={d.name || ''} onChange={(e) => update({ name: e.target.value })} /></label>
    <h4>Colors</h4>
    <div className="swatches">{colors.map((c, i) => (<div key={i} className="swatch">
      <input type="color" value={c.value} onChange={(e) => update({ colors: colors.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)) })} />
      <input value={c.name} placeholder="name" onChange={(e) => update({ colors: colors.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} />
      <button className="mini ghost" onClick={() => update({ colors: colors.filter((_, k) => k !== i) })}>✕</button></div>))}
      <button className="mini" onClick={() => update({ colors: [...colors, { name: '', value: '#7c5cff' }] })}>+ color</button></div>
    <div className="row">
      <label className="grow">Heading font<input value={fonts.heading || ''} placeholder="e.g. Montserrat" onChange={(e) => update({ fonts: { ...fonts, heading: e.target.value } })} /></label>
      <label className="grow">Body font<input value={fonts.body || ''} placeholder="e.g. Inter" onChange={(e) => update({ fonts: { ...fonts, body: e.target.value } })} /></label>
    </div>
    <h4>Logo (from Global files)</h4>
    <div className="thumbs">{images.map((f) => (<div key={f.name} className={`thumb ${d.logo === `global/${f.name}` ? 'on' : ''}`} title={f.name} onClick={() => update({ logo: d.logo === `global/${f.name}` ? '' : `global/${f.name}` })}><img src={`/media/global/${f.name}`} /></div>))}
      {!images.length && <span className="muted small">Upload a logo in Files → Global.</span>}</div>
    <label>Guidelines<textarea rows={4} value={d.notes || ''} placeholder="Tone, do's and don'ts, logo placement, motion style…" onChange={(e) => update({ notes: e.target.value })} /></label>
  </div>);
}
