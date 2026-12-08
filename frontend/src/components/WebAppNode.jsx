import React, { useEffect } from 'react';
import Icon from './Icon.jsx';
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';

// Web Interface: one output port per input on the right. Wire it to a TRIGGER (Start's Preview / Render, a tool's Trigger) and it is a button on the
// page; wire it to a text sub-node, a tool option or a file sub-node and it is a field. The page sends its fields when one of its buttons is pressed.
export default function WebAppNode({ id, data, selected }) {
  const inputs = data.inputs || []; const upd = useUpdateNodeInternals(); const on = data.enabled !== false;
  useEffect(() => { upd(id); }, [id, inputs.map((i) => i.id).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`node video-node tool-node wh-node webapp-node ${selected ? 'sel' : ''}`}>
      <div className="node-top"><span className="node-kind"><Icon name="globe" /> ToolBox</span><span className={`mcp-live ${on ? 'on' : ''}`}><i />{on ? 'serving' : 'off'}</span></div>
      <div className="node-title">{data.title === 'Web Application' ? 'Web Interface' : (data.title || 'Web Interface')}</div>
      {!inputs.length && <div className="node-time">add inputs in the side panel</div>}
      <div className="whn-ports">
        {inputs.map((i) => { const kind = data._ptype?.[i.id]; return (
          <div className="whn-row" key={i.id} title={`${i.name || 'input'}${kind ? ` · ${kind}` : ' · not connected yet'}${i.description ? `\n${i.description}` : ''}`}>
            <span className={`whn-path ${kind === 'button' ? 'btn' : ''}`}>{kind || 'not wired'}</span><span className="whn-name">{i.name || 'input'}</span>
            <Handle type="source" position={Position.Right} id={`out:${i.id}`} className={`port-handle ${kind === 'button' ? 'trig-rcv' : 'out'}`} style={{ top: '50%', right: -19 }}
              title={`Input “${i.name || ''}”: wire it to a trigger (Start → Preview / Bulk Preview / Render, a tool's Trigger) to make a BUTTON, or to a Prompt / Context input, a tool option or a Media / Assets input to make a FIELD.`} />
          </div>); })}
      </div>
    </div>
  );
}
