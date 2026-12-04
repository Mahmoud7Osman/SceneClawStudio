import React from 'react';
import Icon from './Icon.jsx';
import { Handle, Position } from '@xyflow/react';
import { nodeTitle } from '../lib/graph.js';
import AttachDot from './AttachDot.jsx';
import AgentsButton from './AgentsButton.jsx';

export default function TransitionNode({ id, data, selected }) {
  const att = data._att || {};
  return (
    <div className={`node transition-node ${selected ? 'sel' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="node-kind"><Icon name="swap" /> Transition{data.clipId ? <> · <Icon name="film" /> clip</> : ''}</div>
      <AgentsButton id={id} type="transition" data={data} />
      <div className="node-title">{nodeTitle({ type: 'transition', data })}</div>
      <div className="node-time">{data.style !== 'cut' ? `${data.durationSec ?? 1}s` : 'instant'}{att.prompt ? <> · <Icon name="edit" /> prompt</> : ''}{att.examples ? <> · <Icon name="image" /> {att.examples}</> : ''}{att.assets ? <> · <Icon name="box" /> {att.assets}</> : ''}</div>
      {data._run && <div className={`node-status ${{ running: 'run', done: 'ok', failed: 'bad' }[data._run]}`}>{data._run === 'running' ? '● running' : data._run === 'done' ? <><Icon name="check" /> generated</> : <><Icon name="x" /> failed</>}</div>}
      <Handle type="source" position={Position.Right} />
      <AttachDot id={id} node={{ type: 'transition', data }} title="Hover for suggestions, or drag an attachment node here" />
    </div>
  );
}
