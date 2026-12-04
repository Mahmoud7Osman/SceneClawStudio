import React, { useEffect } from 'react';
import Icon from './Icon.jsx';
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';

// Incoming Webhook: one data port per output row on the right (wire it to a sub-node's input), plus "On Finish" (a trigger).
export default function WebhookInNode({ id, data, selected }) {
  const outs = data.outputs || []; const upd = useUpdateNodeInternals();
  useEffect(() => { upd(id); }, [id, outs.map((o) => o.id).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = { done: 'ok' }[data._run];
  const wired = (id) => !!data._wired?.[id];
  return (
    <div className={`node video-node tool-node wh-node ${selected ? 'sel' : ''}`}>
      <div className="node-top"><span className="node-kind"><Icon name="inbox" /> ToolBox</span><span className="whn-post">POST</span></div>
      <div className="node-title">{data.title || 'Incoming Webhook'}</div>
      {!outs.length && <div className="node-time">add fields in the side panel</div>}
      <div className="whn-ports">
        {outs.map((o) => (<div className="whn-row" key={o.id} title={`${o.name || 'field'} ← ${o.path || 'no JSON path yet'}${o.description ? `\n${o.description}` : ''}`}>
          <code className="whn-path">{o.path || '—'}</code><span className="whn-name">{o.name || 'field'}</span>
          <Handle type="source" position={Position.Right} id={`out:${o.id}`} className="port-handle out" style={{ top: '50%', right: -19 }} title={`Field “${o.name}”: wire it to the input of a sub-node. The value at ${o.path || 'its JSON path'} is delivered there.`} />
        </div>))}
        <div className="whn-row fin"><span className="whn-path">after delivery</span><span className="whn-name fin">On Finish</span>
          <Handle type="source" position={Position.Right} id="receive" className="port-handle trig-rcv" style={{ top: '50%', right: -19 }} title="On Finish: fires after a request was accepted and every field was delivered. Wire it to a tool's Trigger" /></div>
      </div>
    </div>
  );
}
