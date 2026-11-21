import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { useAgents } from '../lib/hooks.js';
import { ATTACH_ICON, ATTACH_LABEL, attachSummary } from '../lib/graph.js';

// Prompt / Examples / Assets / Background Music / Sound Effect. Fixed title, hangs off a video or transition
// node: drag from the handle on top to the "attach" dot at the bottom of the node it belongs to.
export default function AttachNode({ type, data, selected }) {
  const agents = useAgents(); const routed = data.agents?.length ? agents.filter((a) => data.agents.includes(a.id)).map((a) => a.name) : null;
  return (
    <div className={`node attach-node a-${type} ${selected ? 'sel' : ''} ${data._orphan ? 'orphan' : ''}`}>
      <Handle type="source" position={Position.Top} title="Drag to the “attach” dot of a node" />
      <div className="node-kind"><span className="att-icon">{ATTACH_ICON[type]}</span> {ATTACH_LABEL[type]}{data._shared && <span className="shared-badge" title="Attached to Start: shared with every node">shared</span>}</div>
      <div className="node-prompt">{attachSummary({ type, data })}</div>
      {data.agents?.length > 0 && <div className="node-route" title={routed?.join(', ') || 'No enabled agent selected'}>→ {routed?.length ? routed.join(', ') : 'no agent'}</div>}
      {data._orphan && <div className="node-meta warn">Not connected</div>}
    </div>
  );
}
