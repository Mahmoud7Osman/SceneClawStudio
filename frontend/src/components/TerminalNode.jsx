import React from 'react';
import Icon from './Icon.jsx';
import { Handle, Position } from '@xyflow/react';
import AttachDot from './AttachDot.jsx';

// Start has only an output, Finish only an input: the timeline can't run past either end.
export default function TerminalNode({ id, type, selected, data }) {
  const start = type === 'start';
  return (
    <div className={`node terminal-node ${start ? 'start' : 'finish'} ${selected ? 'sel' : ''}`}>
      {!start && <Handle type="target" position={Position.Left} />}
      <span className="terminal-icon"><Icon name={start ? 'play' : 'stop'} /></span>{start ? 'Start' : 'Finish'}
      {!start && data?.webhook?.enabled && <span className="shared-badge" title={data.webhook.auto ? 'Sends the video to a webhook after every render' : 'Webhook set up: send from this node'}>webhook{data.webhook.auto ? ' · auto' : ''}</span>}
      {start && data?.ratio && <span className="shared-badge" title="Video format set on this node">{data.ratio}</span>}
      {start && data?._shared > 0 && <span className="shared-badge" title="Attached to Start: shared with every node">{data._shared} shared</span>}
      {start && <Handle type="source" position={Position.Right} />}
      {start && <><Handle type="target" position={Position.Left} id="trigger-preview" style={{ top: '24%' }} className="port-handle start-trig" title="Preview trigger: when a wire arrives here, Generate Preview runs" /><span className="port-label start-trig" style={{ top: '24%' }}>preview</span>
        <Handle type="target" position={Position.Left} id="trigger-render" style={{ top: '76%' }} className="port-handle start-trig" title="Render trigger: when a wire arrives here, Render video runs with the last settings" /><span className="port-label start-trig" style={{ top: '76%' }}>render</span></>}
      {!start && <><Handle type="source" position={Position.Right} id="preview" style={{ top: '24%' }} className="port-handle finish-trig" title="Preview: fires when a preview generation (all nodes) has finished. Wire it to a tool's Trigger, e.g. an Outgoing Webhook" /><span className="port-label finish-trig" style={{ top: '24%' }}>preview</span>
        <Handle type="source" position={Position.Right} id="render" style={{ top: '76%' }} className="port-handle finish-trig" title="Render: fires when a full render has finished. Wire it to a tool's Trigger, e.g. an Outgoing Webhook" /><span className="port-label finish-trig" style={{ top: '76%' }}>render</span></>}
      {start && <AttachDot id={id} node={{ type: 'start', data }} title="Hover for suggestions: what you attach to Start is shared with EVERY node" />}
    </div>
  );
}
