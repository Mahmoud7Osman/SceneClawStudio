import React, { useEffect } from 'react';
import Icon from './Icon.jsx';
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';

// MCP Tool: name + description + parameters. Every parameter is an output port (wire it to a Prompt / Context / Template input);
// "On Finish" fires after a valid call. A refused call only answers the AI with the error (no On Fail port: the caller reacts).
export default function McpToolNode({ id, data, selected }) {
  const params = (data.params || []).filter((p) => p.name); const upd = useUpdateNodeInternals();
  useEffect(() => { upd(id); }, [id, params.map((p) => p.id).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`node attach-node a-mcptool mcp-tool ${selected ? 'sel' : ''} ${data._orphan ? 'orphan' : ''}`}>
      <Handle type="source" position={Position.Top} title="Drag to the “attach” dot of an MCP Server node" />
      <div className="node-kind"><span className="att-icon"><Icon name="plug" /></span> MCP Tool</div>
      <div className="mcp-name">{data.name || 'unnamed_tool'}</div>
      {data.description && <div className="node-prompt">{data.description.slice(0, 80)}{data.description.length > 80 ? '…' : ''}</div>}
      <div className="whn-ports">
        <div className="whn-row ok"><span className="whn-path">valid call</span><span className="whn-name ok">On Finish</span>
          <Handle type="source" position={Position.Right} id="finish" className="port-handle trig-ok" style={{ top: '50%', right: -19 }} title="On Finish: fires after a valid call, once its parameters are delivered. Wire it to a tool's Trigger or to Start's Preview / Render" /></div>
        {params.map((p) => (<div className="whn-row" key={p.id} title={`${p.name} (${p.type || 'string'})${p.description ? `\n${p.description}` : ''}`}>
          <span className="whn-path">{p.fileMode === 'new' ? 'new file' : data._ptype?.[p.id] || p.type || 'string'}{p.required === false ? ' · optional' : ''}</span><span className="whn-name">{p.name}</span>
          <Handle type="source" position={Position.Right} id={`out:${p.id}`} className="port-handle out" style={{ top: '50%', right: -19 }} title={`Parameter “${p.name}”: wire it to a Prompt / Context / Template input (text), a Media / Assets / Examples / Background Track input (an existing file, or a new image / audio / video the AI sends) or a ToolBox option dot (e.g. VoiceBox → Voice)`} />
        </div>))}
      </div>
      {data._orphan && <div className="node-meta warn">Attach me to an MCP Server</div>}
    </div>
  );
}
