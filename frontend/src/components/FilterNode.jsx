import React from 'react';
import Icon from './Icon.jsx';
import { Handle, Position } from '@xyflow/react';
import AttachDot from './AttachDot.jsx';
import { ATTACH_ICON, ATTACH_LABEL, attachSummary } from '../lib/graph.js';

// Filter node (chroma key). Top handle → the "attach" dot of a Video node; its own "attach" dot (bottom) takes the Media node it filters:
// Media → Filter → Video.
export default function FilterNode({ id, data, selected }) {
  const k = data.keyColor || '#00ff00';
  return (
    <div className={`node attach-node filter-node a-filter ${selected ? 'sel' : ''} ${data._orphan ? 'orphan' : ''} ${data.enabled === false ? 'off' : ''}`}>
      <Handle type="source" position={Position.Top} title="Drag to the “attach” dot of a Video node" />
      <div className="node-kind"><span className="att-icon"><Icon name={ATTACH_ICON.filter} /></span> {ATTACH_LABEL.filter}<span className="key-swatch" style={{ background: k }} title={`Key colour ${k}`} /></div>
      <div className="node-prompt">{attachSummary({ type: 'filter', data })}</div>
      {data._att && !data._att.media && <div className="node-meta warn">No input — attach a Media or Assets node below</div>}
      {data._orphan && <div className="node-meta warn">Not connected to a Video node</div>}
      <AttachDot id={id} node={{ type: 'filter', data }} title="Attach the Media (video) node to filter" />
    </div>
  );
}
