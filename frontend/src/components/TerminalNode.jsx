import React from 'react';
import { Handle, Position } from '@xyflow/react';
import AttachDot from './AttachDot.jsx';

// Start has only an output, Finish only an input: the timeline can't run past either end.
export default function TerminalNode({ id, type, selected, data }) {
  const start = type === 'start';
  return (
    <div className={`node terminal-node ${start ? 'start' : 'finish'} ${selected ? 'sel' : ''}`}>
      {!start && <Handle type="target" position={Position.Left} />}
      <span className="terminal-icon">{start ? '⏵' : '⏹'}</span>{start ? 'Start' : 'Finish'}
      {start && data?.ratio && <span className="shared-badge" title="Video format set on this node">{data.ratio}</span>}
      {start && data?._shared > 0 && <span className="shared-badge" title="Attached to Start: shared with every node">{data._shared} shared</span>}
      {start && <Handle type="source" position={Position.Right} />}
      {start && <AttachDot id={id} node={{ type: 'start', data }} title="Hover for suggestions: what you attach to Start is shared with EVERY node" />}
    </div>
  );
}
