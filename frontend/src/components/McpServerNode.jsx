import React from 'react';
import Icon from './Icon.jsx';
import AttachDot from './AttachDot.jsx';

// MCP Server: the project serves MCP as soon as this node exists. Its tools are the MCP Tool nodes attached to the dot below.
export default function McpServerNode({ id, data, selected }) {
  const on = data.enabled !== false; const n = data._att?.tools || 0;
  return (
    <div className={`node video-node tool-node mcp-node ${selected ? 'sel' : ''}`}>
      <div className="node-top"><span className="node-kind"><Icon name="plug" /> ToolBox</span><span className={`mcp-live ${on ? 'on' : ''}`}><i />{on ? 'serving' : 'off'}</span></div>
      <div className="node-title">{data.title || 'MCP Server'}</div>
      <div className="node-time">{n ? `${n} tool${n > 1 ? 's' : ''}` : 'attach an MCP Tool below'} · MCP over HTTP</div>
      <AttachDot id={id} node={{ type: 'mcpserver', data }} title="Hover to add an MCP Tool (the only thing this node takes), or drag one here" />
    </div>
  );
}
