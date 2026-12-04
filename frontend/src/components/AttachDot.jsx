import React, { createContext, useContext, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { Handle, Position } from '@xyflow/react';
import { ATTACH_ICON, ATTACH_LABEL, ATTACH_HINT, attachSuggestions } from '../lib/graph.js';

// App provides { addAttachment(type, parentId) }; nodes use it to offer one-click attachments.
export const NodeActions = createContext({ addAttachment: () => {} });

// The "attach" dot at the bottom of a node. Hovering it opens a searchable menu of attachments to add (instead of dragging).
// Dragging from an attachment node to the dot still works; the menu hides while a connection is being dragged.
export default function AttachDot({ id, node, title }) {
  const { addAttachment } = useContext(NodeActions);
  const [q, setQ] = useState(''); const [active, setActive] = useState(0); const input = useRef();
  const all = attachSuggestions(node);
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const items = all.filter(({ type }) => { const hay = `${ATTACH_LABEL[type]} ${ATTACH_HINT[type]} ${type}`.toLowerCase(); return terms.every((t) => hay.includes(t)); });
  const choose = (type) => { if (!type) return; setQ(''); setActive(0); input.current?.blur(); addAttachment(type, id); };
  const onKey = (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(items[active]?.type); }
    else if (e.key === 'Escape') { setQ(''); input.current?.blur(); }
  };
  return (<>
    <Handle type="target" position={Position.Bottom} id="attach" className="attach-handle" title={title} onMouseEnter={() => setTimeout(() => { const a = document.activeElement; if (a && a !== input.current && a.closest?.('input, textarea, select, [contenteditable]')) return; input.current?.focus({ preventScroll: true }); }, 60)} />
    <div className="attach-pop nodrag nopan nowheel" role="menu" onClick={(e) => e.stopPropagation()}>
      <input ref={input} className="attach-search" value={q} placeholder="Search attachments…" aria-label="Search attachments"
        onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKey} onKeyUp={(e) => e.stopPropagation()} />
      <div className="attach-pop-head">{q ? 'Results' : 'Attach to this node'}</div>
      {items.map(({ type, recommended }, i) => (
        <button key={type} className={`attach-opt ${i === active && q ? 'active' : ''}`} role="menuitem" onMouseEnter={() => setActive(i)} onClick={() => choose(type)}>
          <span className="ao-icon"><Icon name={ATTACH_ICON[type]} /></span>
          <span className="ao-text"><b>{ATTACH_LABEL[type]}</b>{recommended && !q && <em>suggested</em>}<small>{ATTACH_HINT[type]}</small></span>
        </button>))}
      {!items.length && <div className="muted small attach-empty">Nothing matches “{q}”.</div>}
    </div>
  </>);
}
