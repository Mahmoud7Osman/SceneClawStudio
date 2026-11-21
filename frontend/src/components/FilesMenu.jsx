import React, { useEffect, useRef, useState } from 'react';
import FilesPanel from './FilesPanel.jsx';

const Plus = () => (<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>);

// "+ Files" (bottom-left, next to "+ Nodes"): opens the project's files in a floating panel. Dropping files on the button opens it and uploads them, sorted by type.
export default function FilesMenu({ open, setOpen, ...panel }) {
  const ref = useRef(); const [over, setOver] = useState(false); const [incoming, setIncoming] = useState(null);
  useEffect(() => {
    const h = (e) => { if (!ref.current?.contains(e.target) && !e.target.closest?.('.modal-bg')) setOpen(false); };
    const k = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-bg')) setOpen(false); };
    window.addEventListener('mousedown', h); window.addEventListener('keydown', k);
    return () => { window.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [setOpen]);
  const hasFiles = (e) => e.dataTransfer?.types?.includes('Files');
  return (<div className="am fm" ref={ref}>
    <button className={`am-btn files-btn ${open ? 'open' : ''} ${over ? 'over' : ''}`} onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open} title="Project files — or drop files on this button"
      onDragEnter={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }} onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setOver(false); setIncoming({ files: [...e.dataTransfer.files], n: Date.now() }); setOpen(true); }}><Plus /> Files</button>
    {open && <div className="am-pop fm-pop" role="dialog" aria-label="Project files"><FilesPanel {...panel} incoming={incoming} /></div>}
  </div>);
}
