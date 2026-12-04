import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import './node-context-menu.css';

// Right-click menu of a node. items: { icon, label, hint?, danger?, disabled?, onClick } | { sep: true }
export default function NodeContextMenu({ x, y, title, items, onClose }) {
  const ref = useRef(); const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => { // keep it inside the window
    const r = ref.current?.getBoundingClientRect(); if (!r) return;
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
  }, [x, y]);
  useEffect(() => {
    const key = (e) => e.key === 'Escape' && onClose();
    const away = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    window.addEventListener('keydown', key); window.addEventListener('mousedown', away, true); window.addEventListener('wheel', onClose, { passive: true }); window.addEventListener('blur', onClose);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('mousedown', away, true); window.removeEventListener('wheel', onClose); window.removeEventListener('blur', onClose); };
  }, [onClose]);
  return createPortal(<div ref={ref} className="ncm" style={pos} role="menu" onContextMenu={(e) => e.preventDefault()}>
    <div className="ncm-title" title={title}>{title}</div>
    {items.map((it, i) => it.sep ? <div key={i} className="ncm-sep" /> : (
      <button key={i} role="menuitem" className={`ncm-item${it.danger ? ' danger' : ''}`} disabled={it.disabled} onClick={() => { onClose(); it.onClick?.(); }}>
        <span className="ncm-ico"><Icon name={it.icon} size={18} /></span>
        <span className="ncm-txt"><span className="ncm-label">{it.label}</span>{it.hint && <span className="ncm-hint">{it.hint}</span>}</span>
      </button>))}
  </div>, document.body);
}
