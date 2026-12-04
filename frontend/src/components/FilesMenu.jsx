import React, { useEffect, useState } from 'react';
import { useEscLayer } from './Modal.jsx';
import { createPortal } from 'react-dom';
import FilesPanel from './FilesPanel.jsx';
import Icon from './Icon.jsx';
import './files-explorer.css';

// "Files" (bottom-left, next to "+ Nodes"): opens the project's files in a large centred window, laid out like a file explorer.
// Dropping files on the button opens it and uploads them, sorted by type.
export default function FilesMenu({ open, setOpen, ...panel }) {
  const [over, setOver] = useState(false); const [incoming, setIncoming] = useState(null);
  useEscLayer(() => { if (!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) setOpen(false); }, open);
  // dropped files are uploaded once: the panel mounts again on every open and must not upload them again
  useEffect(() => { if (!open) setIncoming(null); }, [open]);
  const hasFiles = (e) => e.dataTransfer?.types?.includes('Files');
  return (<div className="am fm">
    <button className={`am-btn files-btn ${open ? 'open' : ''} ${over ? 'over' : ''}`} onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open} title="Project files, or drop files on this button"
      onDragEnter={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }} onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setOver(false); setIncoming({ files: [...e.dataTransfer.files], n: Date.now() }); setOpen(true); }}><Icon name="folder" size={16} /> Files</button>
    {open && createPortal(<div className="fe-overlay" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="fe-window" role="dialog" aria-label="Project files">
        <div className="fe-titlebar"><Icon name="folder" size={16} /><b>Files</b><span className="grow" /><button className="ghost fe-close" title="Close (Esc)" onClick={() => setOpen(false)}><Icon name="x" size={14} /></button></div>
        <FilesPanel {...panel} incoming={incoming} />
      </div>
    </div>, document.body)}
  </div>);
}
