import React, { useEffect, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';

// Look through a presentation from the Files tab: big slide, thumbnails, title and speaker notes. ← / → (or click) to move.
// The backend renders the slides once per file version (backend/src/lib/presentation.js); later opens are instant.
export const isDeck = (n) => /\.(pptx|ppt|pps|ppsx|pot|potx|pptm|odp|otp|key)$/i.test(n);
export default function PresentationViewer({ scope, file, name, onClose }) {
  const [deck, setDeck] = useState(null); const [err, setErr] = useState(''); const [i, setI] = useState(0); const strip = useRef(null);
  useEffect(() => {
    let live = true; setDeck(null); setErr(''); setI(0);
    fetch(`/api/presentation/${encodeURIComponent(scope)}/view?file=${encodeURIComponent(file)}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); return j; })
      .then((d) => live && setDeck(d)).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [scope, file]);
  const n = deck?.slides?.length || 0;
  useEffect(() => {
    const k = (e) => { if (e.target.closest?.('input,textarea,select')) return; if (e.key === 'ArrowRight' || e.key === 'PageDown') setI((x) => Math.min(n - 1, x + 1)); if (e.key === 'ArrowLeft' || e.key === 'PageUp') setI((x) => Math.max(0, x - 1)); if (e.key === 'Home') setI(0); if (e.key === 'End') setI(n - 1); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [n]);
  useEffect(() => { strip.current?.querySelector('.pv-thumb.on')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [i]);
  const s = deck?.slides?.[Math.min(i, Math.max(0, n - 1))];
  return (<Modal wide className="pv-modal" title={name} onClose={onClose}>
    {!deck && !err && <div className="pv-wait">Rendering the slides… the first time takes a few seconds.</div>}
    {err && <div className="err">{err}</div>}
    {deck && !n && !err && <div className="muted">No slides to show{deck.hidden?.length ? ` (every slide is hidden: ${deck.hidden.map((h) => h.index).join(', ')})` : ''}.</div>}
    {s && <div className="pv">
      <div className="pv-stage">
        <button className="pv-nav l ghost" disabled={i === 0} onClick={() => setI(i - 1)} title="Previous (←)"><Icon name="chevron" /></button>
        <img src={`${deck.base}/${s.image}`} alt={`Slide ${s.index}`} onClick={() => setI(Math.min(n - 1, i + 1))} />
        <button className="pv-nav r ghost" disabled={i === n - 1} onClick={() => setI(i + 1)} title="Next (→)"><Icon name="chevron" /></button>
      </div>
      <div className="pv-info">
        <b>Slide {s.index}{deck.total ? ` of ${deck.total}` : ''}{s.title ? ` · ${s.title}` : ''}</b>
        {deck.hidden?.length > 0 && <span className="muted small">Hidden slides (not shown): {deck.hidden.map((h) => h.index).join(', ')}</span>}
        {s.notes ? <div className="pv-notes"><span className="muted small">Speaker notes</span><div>{s.notes}</div></div> : <div className="muted small">No speaker notes.</div>}
      </div>
      <div className="pv-strip" ref={strip}>{deck.slides.map((x, k) => (
        <button key={x.image} className={`pv-thumb ${k === i ? 'on' : ''}`} onClick={() => setI(k)} title={`${x.index}. ${x.title || ''}`}><img src={`${deck.base}/${x.image}`} alt="" loading="lazy" /><span>{x.index}</span></button>))}</div>
    </div>}
  </Modal>);
}
