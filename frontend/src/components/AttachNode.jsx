import React from 'react';
import Icon from './Icon.jsx';
import { Handle, Position } from '@xyflow/react';
import { useAgents } from '../lib/hooks.js';
import { fmt } from '../lib/api.js';
import { ATTACH_ICON, ATTACH_LABEL, INPUT_TYPES, webhookFormats, attachSummary } from '../lib/graph.js';

const GIVES = ['prompt', 'context', 'media', 'transcript', 'assets', 'examples', 'skill', 'music']; // can feed an Outgoing Webhook input (the first five) or a Web Interface output (all of them)
// Prompt / Examples / Assets / Background Track / Sound Effect. Fixed title, hangs off a video or transition
// node: drag from the handle on top to the "attach" dot at the bottom of the node it belongs to.
export default function AttachNode({ type, data, selected }) {
  const agents = useAgents(); const routed = data.agents?.length ? agents.filter((a) => data.agents.includes(a.id)).map((a) => a.name) : null;
  return (
    <div className={`node attach-node a-${type} ${selected ? 'sel' : ''} ${data._orphan ? 'orphan' : ''}`}>
      <Handle type="source" position={Position.Top} title="Drag to the “attach” dot of a node" />
      {(INPUT_TYPES.includes(type) || !!webhookFormats[type]) && <><Handle type="target" position={Position.Left} id="input" className="port-handle in" title="Input: connect a ToolBox output or an Incoming Webhook output here; it replaces this node's content when new data arrives" /><span className="port-label in">input</span></>}
      {GIVES.includes(type) && <><Handle type="source" position={Position.Right} id="give" className="port-handle out" title="Give: wire this to an input port of an Outgoing Webhook (it sends this node's current content) or to an Output of a Web Interface (its page shows it)" /><span className="port-label out">give</span></>}
      <div className="node-kind"><span className="att-icon"><Icon name={ATTACH_ICON[type]} /></span> {ATTACH_LABEL[type]}{data._shared && <span className="shared-badge" title="Attached to Start: shared with every node">shared</span>}</div>
      <div className="node-prompt">{attachSummary({ type, data })}</div>
      {(type === 'media' || type === 'transcript') && Number.isFinite(data.in) && Number.isFinite(data.out) && <div className="node-meta" title="IN / OUT markers on the same file: nothing was copied">▶ IN {fmt(data.in)} → OUT {fmt(data.out)}{data.label ? ` · ${data.label}` : ''}</div>}
      {data.isolated && <div className="node-meta warn" title="Hidden from every agent: it has no effect until you turn an agent back on (Send to agents)">⚠ Out of agentic context</div>}
      {!data.isolated && data.agents?.length > 0 && <div className="node-route" title={routed?.join(', ') || 'No enabled agent selected'}>→ {routed?.length ? routed.join(', ') : 'no agent'}</div>}
      {data._orphan && <div className="node-meta warn">Not connected</div>}
    </div>
  );
}
