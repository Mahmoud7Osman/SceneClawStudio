import React, { useEffect } from 'react';
import Icon from './Icon.jsx';
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';
import AttachDot from './AttachDot.jsx';

// Start has only an output, Finish only an input: the timeline can't run past either end.
export default function TerminalNode({ id, type, selected, data }) {
  const start = type === 'start';
  const opts = (start && data?._agentOpts) || []; const upd = useUpdateNodeInternals(); const optKey = opts.map((o) => o.key).join(',');
  useEffect(() => { if (start) upd(id); }, [optKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`node terminal-node ${start ? 'start' : 'finish'} ${opts.length ? 'has-opts' : ''} ${selected ? 'sel' : ''}`}>
      {!start && <Handle type="target" position={Position.Left} />}
      <span className="start-top"><span className="terminal-icon"><Icon name={start ? 'play' : 'stop'} /></span>{start ? 'Start' : 'Finish'}</span>
      {!start && data?.webhook?.enabled && <span className="shared-badge" title={data.webhook.auto ? 'Sends the video to a webhook after every render' : 'Webhook set up: send from this node'}>webhook{data.webhook.auto ? ' · auto' : ''}</span>}
      {start && data?.ratio && <span className="shared-badge" title="Video format set on this node">{data.ratio}</span>}
      {start && data?._shared > 0 && <span className="shared-badge" title="Attached to Start: shared with every node">{data._shared} shared</span>}
      {start && <Handle type="source" position={Position.Right} style={{ top: 34 }} />}
      {start && <><Handle type="target" position={Position.Left} id="trigger-preview" style={{ top: 14 }} className="port-handle start-trig" title="Preview trigger: when a wire arrives here, Generate Preview runs (only the nodes that changed)" /><span className="port-label start-trig" style={{ top: 14 }}>preview</span>
        <Handle type="target" position={Position.Left} id="trigger-bulk" style={{ top: 34 }} className="port-handle start-trig" title="Bulk Preview trigger: when a wire arrives here, every preview is regenerated, changed or not (like “Regenerate all previews”)" /><span className="port-label start-trig" style={{ top: 34 }}>bulk preview</span>
        <Handle type="target" position={Position.Left} id="trigger-render" style={{ top: 54 }} className="port-handle start-trig" title="Render trigger: when a wire arrives here, Render video runs with the last settings" /><span className="port-label start-trig" style={{ top: 54 }}>render</span></>}
      {!start && <><Handle type="source" position={Position.Right} id="preview" style={{ top: '24%' }} className="port-handle finish-trig" title="Preview: fires when a preview generation (all nodes) has finished. Wire it to a tool's Trigger, e.g. an Outgoing Webhook" /><span className="port-label finish-trig" style={{ top: '24%' }}>preview</span>
        <Handle type="source" position={Position.Right} id="render" style={{ top: '76%' }} className="port-handle finish-trig" title="Render: fires when a full render has finished. Wire it to a tool's Trigger, e.g. an Outgoing Webhook" /><span className="port-label finish-trig" style={{ top: '76%' }}>render</span></>}
      {opts.length > 0 && <div className="opt-ports start-opts nodrag" title="The video's aspect ratio, and the models and efforts a trigger-started preview uses per agent. Wire a Variable's “give” port, an Incoming Webhook field, an MCP Tool parameter or a Web Interface input to a dot. Not sent = the Start node's current choice (empty = the agent's default). Manim / ThreeD agents show up only while such a node exists.">
        {opts.map((o) => { const val = o.what === 'ratio' ? (data?.ratio || 'source') : data?.[o.what === 'model' ? `agentModel_${o.agent}` : `agentEffort_${o.agent}`]; return (<div className="opt-row" key={o.key} title={`${o.label} (choice)${val ? `\nNow: ${val}` : '\nNow: the default'}`}>
          <Handle type="target" position={Position.Left} id={`opt:${o.key}`} className="port-handle opt" style={{ top: '50%' }} />
          <span className="opt-name">{o.label}</span><span className="opt-kind">{val || 'choice'}</span></div>); })}</div>}
      {start && <AttachDot id={id} node={{ type: 'start', data }}  />}
    </div>
  );
}
