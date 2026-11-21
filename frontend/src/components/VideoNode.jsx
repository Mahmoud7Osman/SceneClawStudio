import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { fmt } from '../lib/api.js';
import AttachDot from './AttachDot.jsx';
import AgentsButton from './AgentsButton.jsx';

export default function VideoNode({ id, data, selected }) {
  const hasTl = data.in != null && data.out != null;
  const att = data._att || {};
  const chips = [att.prompt && '✎ prompt', att.context && `📋 ${att.context}`, att.examples && `🖼 ${att.examples}`, att.assets && `📦 ${att.assets}`, att.skills && `🧠 ${att.skills}`, att.music && `♪ ${att.music}`, att.sfx && `🔊 ${att.sfx}`].filter(Boolean);
  const run = { running: ['run', '● running'], done: ['ok', '✓ generated'], failed: ['bad', '✕ failed'] }[data._run];
  return (
    <div className={`node video-node ${selected ? 'sel' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="node-top"><span className="node-kind">▶ Video</span>{data.clipId && <span className="clip-badge" title="SceneFlow clip: no agents, rendered only by Render video">🎬 clip</span>}{run && <span className={`node-status ${run[0]}`}>{run[1]}</span>}<AgentsButton id={id} type="video" data={data} /></div>
      <div className="node-title">{data.title || 'Video Node'}</div>
      <div className={`node-time ${hasTl ? '' : 'warn'}`}>{hasTl ? `${fmt(data.in)} → ${fmt(data.out)}` : 'No timeline'}</div>
      {att.promptText && <div className="node-prompt">{att.promptText}</div>}
      <div className="node-chips">{chips.length ? chips.map((c) => <span key={c} className="pill">{c}</span>) : <span className="node-meta">Hover the dot below to attach</span>}</div>
      <Handle type="source" position={Position.Right} />
      <AttachDot id={id} node={{ type: 'video', data }} title="Hover for suggestions, or drag an attachment node here" />
    </div>
  );
}
