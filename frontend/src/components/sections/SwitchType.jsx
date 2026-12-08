import React from 'react';
// Variable / Context / Prompt nodes all hold text, so any of them can become either of the other two (same place, same text).
const KINDS = [['variable', 'variable'], ['context', 'context'], ['prompt', 'prompt']];
export default function SwitchType({ node, switchNode }) {
  if (!switchNode) return null; const file = node.type === 'variable' && node.data?.type === 'file';
  return (<>
    <div className="seg">{KINDS.filter(([t]) => t !== node.type).map(([t, l]) => <button key={t} disabled={file} title={`Turn this node into a ${l} node holding the same text`} onClick={() => switchNode(node.id, t)}>Switch to {l} node</button>)}</div>
    <div className="muted small">Same text, same place. {node.type === 'context' ? 'Context images and links are dropped. ' : ''}Wires that don't fit the new node type are removed; a node that was attached to a video node stays attached when the new type can be, and a Variable made from an attached node re-attaches to it when you switch back.</div>
  </>);
}
