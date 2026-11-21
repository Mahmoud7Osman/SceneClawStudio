import React, { useEffect } from 'react';
export default function Modal({ title, onClose, children, wide }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (<div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className={`modal ${wide ? 'wide' : ''}`}><div className="modal-head"><b>{title}</b><button className="ghost" onClick={onClose}>✕</button></div>{children}</div>
  </div>);
}
