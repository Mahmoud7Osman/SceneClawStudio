import React from 'react';
export default function PromptSection({ node, update }) {
  return (<>
    <label>What should happen?
      <textarea rows={8} value={node.data.text || ''} placeholder="e.g. When the speaker mentions prompt injection, show a terminal typing animation with the logo bottom-right…" onChange={(e) => update({ text: e.target.value })} />
    </label>
    <div className="muted small">This is what the agents read for the node it is attached to. It can be written once and left; it is saved automatically.</div>
  </>);
}
