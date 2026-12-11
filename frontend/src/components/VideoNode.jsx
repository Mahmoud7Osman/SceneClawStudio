import React from 'react';
import Icon from './Icon.jsx';
import { Handle, Position } from '@xyflow/react';
import { fmt } from '../lib/api.js';
import AttachDot from './AttachDot.jsx';
import AgentsButton from './AgentsButton.jsx';

export default function VideoNode({ id, data, selected }) {
  const hasTl = data.in != null && data.out != null;
  const att = data._att || {};
  const chips = [att.prompt && ['edit', 'prompt'], att.context && ['clipboard', att.context], att.examples && ['image', att.examples], att.assets && ['box', att.assets], att.skills && ['spark', att.skills], att.music && ['music', att.music], att.sfx && ['volume', att.sfx]].filter(Boolean);
  const run = { running: ['run', '● running'], done: ['ok', <><Icon name="check" /> generated</>], failed: ['bad', <><Icon name="x" /> failed</>] }[data._run];
  return (
    <div className={`node video-node ${data.engine === 'manim' ? 'manim' : data.engine === 'three' ? 'three' : data.engine === 'hyperframes' ? 'hyperframes' : ''} ${selected ? 'sel' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="node-top"><span className="node-kind">{data.engine === 'manim' ? 'Manim' : data.engine === 'three' ? 'ThreeD' : data.engine === 'hyperframes' ? 'Hyperframe' : <><Icon name="play" /> Video</>}</span>{data.clipId && <span className="clip-badge" title="SceneClaw clip: no agents, rendered only by Render video"><Icon name="film" /> clip</span>}{run && <span className={`node-status ${run[0]}`}>{run[1]}</span>}<AgentsButton id={id} type="video" data={data} /></div>
      <div className="node-title">{data.title || (data.engine === 'manim' ? 'Manim Node' : data.engine === 'three' ? 'ThreeD Video Node' : data.engine === 'hyperframes' ? 'Hyperframe Video Node' : 'Video Node')}</div>
      <div className={`node-time ${hasTl ? '' : 'warn'}`}>{hasTl ? `${fmt(data.in)} → ${fmt(data.out)}` : 'No timeline'}</div>
      {att.promptText && <div className="node-prompt">{att.promptText}</div>}
      <div className="node-chips">{chips.length ? chips.map((c) => <span key={c[0] + c[1]} className="pill"><Icon name={c[0]} /> {c[1]}</span>) : <span className="node-meta">Hover the dot below to attach</span>}</div>
      <Handle type="source" position={Position.Right} />
      <AttachDot id={id} node={{ type: 'video', data }} title="Hover for suggestions, or drag an attachment node here" />
    </div>
  );
}
