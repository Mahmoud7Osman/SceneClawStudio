import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { createPortal } from 'react-dom';
import { Handle, Position } from '@xyflow/react';
import { ATTACH_ICON, ATTACH_LABEL, ATTACH_HINT, attachSuggestions } from '../lib/graph.js';

// App provides { addAttachment(type, parentId) }; nodes use it to offer one-click attachments.
export const NodeActions = createContext({ addAttachment: () => {} });

// The "attach" dot (+) at the bottom of a node. Hovering shows a hint; DOUBLE-clicking opens a searchable menu of the sub-nodes it supports. A single press-and-drag
// is free for connecting: pull from the + to an existing sub-node, or from a sub-node to the +. The menu closes on Escape, on a click elsewhere and while connecting.
export default function AttachDot({ id, node, title }) {
  const { addAttachment } = useContext(NodeActions);
  const [q, setQ] = useState(''); const [active, setActive] = useState(0); const [open, setOpen] = useState(false); const [sel, setSel] = useState([]); const [tipOn, setTipOn] = useState(false); const input = useRef();
  const extra = { start: 'What you attach to Start is shared with EVERY node.', filter: 'It takes the Media (video) node to filter.', mcpserver: 'It takes only MCP Tool nodes.' }[node.type];
  const tip = `Double-click to list supported sub-nodes\nor drag from here to an existing sub-node to connect it${extra ? `\n${extra}` : ''}`;
  const close = () => { setOpen(false); setQ(''); setActive(0); setSel([]); };
  const toggle = (type) => setSel((s) => (s.includes(type) ? s.filter((t) => t !== type) : [...s, type]));
  useEffect(() => { if (open) input.current?.focus({ preventScroll: true }); }, [open]);
  const all = attachSuggestions(node);
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const items = all.filter(({ type }) => { const hay = `${ATTACH_LABEL[type]} ${ATTACH_HINT[type]} ${type}`.toLowerCase(); return terms.every((t) => hay.includes(t)); });
  const addSelected = (list) => { const types = list.filter((t) => all.some((a) => a.type === t)); if (!types.length) return; close(); input.current?.blur(); types.forEach((t) => addAttachment(t, id)); }; // every ticked sub-node, in the order they were ticked
  const onKey = (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); addSelected(sel.length ? sel : items[active] ? [items[active].type] : []); }
    else if (e.key === 'Escape') { close(); input.current?.blur(); }
  };
  return (<>
    <Handle type="target" position={Position.Bottom} id="attach" className={`attach-handle${open ? ' open' : ''}`} onMouseEnter={() => setTipOn(true)} onMouseLeave={() => setTipOn(false)} onMouseDown={() => setTipOn(false)} onDoubleClick={(e) => { e.stopPropagation(); setTipOn(false); setOpen(true); }} />
    {tipOn && !open && <div className="attach-tip nodrag nopan" role="tooltip">{tip}</div>}
    {open && createPortal( // a popup over the whole page (not under the node), so nothing needs scrolling on the canvas
      <div className="attach-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} onWheel={(e) => e.stopPropagation()}>
        <div className="attach-pop" role="dialog" onKeyDown={(e) => e.stopPropagation()}>
          <input ref={input} className="attach-search" value={q} placeholder="Search sub-nodes…" aria-label="Search attachments"
            onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKey} onKeyUp={(e) => e.stopPropagation()} />
          <div className="attach-pop-head">{q ? 'Results' : `Tick the sub-nodes to add to ${node.data?.title || node.type}`}</div>
          <div className="attach-list">
            {items.map(({ type, recommended }, i) => (
              <label key={type} className={`attach-opt ${i === active && q ? 'active' : ''} ${sel.includes(type) ? 'picked' : ''}`} onMouseEnter={() => setActive(i)}>
                <input type="checkbox" checked={sel.includes(type)} onChange={() => toggle(type)} />
                <span className="ao-icon"><Icon name={ATTACH_ICON[type]} /></span>
                <span className="ao-text"><b>{ATTACH_LABEL[type]}</b>{recommended && !q && <em>suggested</em>}<small>{ATTACH_HINT[type]}</small></span>
              </label>))}
            {!items.length && <div className="muted small attach-empty">Nothing matches “{q}”.</div>}
          </div>
          <div className="attach-pop-foot">
            <span className="muted">{sel.length ? `${sel.length} ticked` : 'Enter adds the ticked ones'} · Esc closes</span>
            <button className="primary" disabled={!sel.length} onClick={() => addSelected(sel)}>Add {sel.length || ''} sub-node{sel.length === 1 ? '' : 's'}</button>
          </div>
        </div>
      </div>, document.body)}
  </>);
}
