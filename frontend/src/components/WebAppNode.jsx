import React, { useEffect } from 'react';
import Icon from './Icon.jsx';
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';

// Web Interface, named from the NODE's side: its OUTPUT ports are on the right (what the page sends into the workflow: wire one to a trigger to make a button, or to a field it fills),
// its INPUT ports are on the left (what the page shows: wire a Variable or a sub-node's give port to one). The web page itself calls them the other way round
// (the page's Inputs are what its visitors fill in, its Outputs what it displays): the page is unchanged.
export default function WebAppNode({ id, data, selected }) {
  const inputs = data.inputs || []; const outputs = data.outputs || []; const upd = useUpdateNodeInternals(); const on = data.enabled !== false;
  useEffect(() => { upd(id); }, [id, inputs.map((i) => i.id).join(','), outputs.map((o) => o.id).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`node video-node tool-node wh-node webapp-node ${selected ? 'sel' : ''}`}>
      <div className="node-top"><span className="node-kind"><Icon name="globe" /> ToolBox</span><span className={`mcp-live ${on ? 'on' : ''}`}><i />{on ? 'serving' : 'off'}</span></div>
      <div className="node-title">{data.title === 'Web Application' ? 'Web Interface' : (data.title || 'Web Interface')}</div>
      {!inputs.length && !outputs.length && <div className="node-time">add inputs and outputs in the side panel</div>}
      <div className="whn-ports">
        {inputs.map((i) => { const kind = data._ptype?.[i.id]; return (
          <div className="whn-row" key={i.id} title={`${i.name || 'output'}${kind ? ` · ${kind}` : ' · not connected yet'}${i.description ? `\n${i.description}` : ''}`}>
            <span className={`whn-path ${kind === 'button' ? 'btn' : ''}`}>{kind || 'not wired'}</span><span className="whn-name">{i.name || 'output'}</span>
            <Handle type="source" position={Position.Right} id={`out:${i.id}`} className={`port-handle ${kind === 'button' ? 'trig-rcv' : 'out'}`} style={{ top: '50%', right: -19 }}
              title={`Output “${i.name || ''}”: wire it to a trigger (Start → Preview / Bulk Preview / Render, a tool's Trigger) to make a BUTTON on the page, or to a Prompt / Context input, a tool option or a Media / Assets input to make a FIELD.`} />
          </div>); })}
      </div>
      {outputs.length > 0 && <div className="whn-ports whn-shows">
        {outputs.map((o) => { const kind = data._otype?.[o.id]; return (
          <div className="whn-row show" key={o.id} title={`${o.name || 'input'}${kind ? ` · shows ${kind}` : ' · not connected yet'}${o.description ? `\n${o.description}` : ''}`}>
            <Handle type="target" position={Position.Left} id={`show:${o.id}`} className="port-handle in" style={{ top: '50%', left: -19 }}
              title={`Input “${o.name || ''}”: wire a Variable (its value port), or a Prompt / Context / Transcript / Media / Assets / Examples / Skill / Background Track node (its give port) to it. The page shows what it holds.`} />
            <span className="whn-name show">{o.name || 'input'}</span><span className="whn-path">{kind || 'not wired'}</span>
          </div>); })}
      </div>}
    </div>
  );
}
