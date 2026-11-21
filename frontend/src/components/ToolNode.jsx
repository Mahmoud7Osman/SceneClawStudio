import React from 'react';
import AttachDot from './AttachDot.jsx';
import { TOOL_ICON, TOOL_LABEL } from '../lib/graph.js';

// ToolBox node (VoiceBox, Transcribe, Research): independent of the timeline (no Start/Finish handles).
// Inputs hang off the dot below; the tool's outputs appear as new attachable nodes next to it.
export default function ToolNode({ id, type, data, selected }) {
  const att = data._att || {};
  const chips = [att.media && '🎞 media', att.prompt && '✎ prompt', att.context && `📋 ${att.context}`, att.transcript && '📝 transcript', att.skill && '🧠 skill'].filter(Boolean);
  const run = { running: ['run', '● running'], done: ['ok', '✓ done'], failed: ['bad', '✕ failed'] }[data._run];
  const line = type === 'voicebox' ? `${data.own ? 'own narration' : 'script by Claude'}${data.audio ? ` · ${data.audio.split('/').pop()}` : ''}`
    : type === 'transcribe' ? (att.media ? 'input: attached Media node' : data.file ? data.file : 'no media chosen')
    : type === 'webcontext' ? (data.url ? data.url.replace(/^https?:\/\//, '').slice(0, 40) : att.context ? 'link from a Context node' : 'needs a link')
    : type === 'pptx' ? (data.file ? data.file : 'no .pptx chosen')
    : type === 'autocut' ? (att.media && att.transcript ? 'media + transcript attached' : 'needs Media + word-level Transcript')
    : 'web research → Context node';
  const hint = { voicebox: 'Prompt, Context, Transcript or Skill', transcribe: 'a Media node', research: 'a Prompt (topic), Context or links', autocut: 'a Media and a Transcript node', webcontext: 'a link, and a Prompt (what to find)', pptx: '' }[type];
  return (
    <div className={`node video-node tool-node ${selected ? 'sel' : ''}`}>
      <div className="node-top"><span className="node-kind">{TOOL_ICON[type]} ToolBox</span>{run && <span className={`node-status ${run[0]}`}>{run[1]}</span>}</div>
      <div className="node-title">{data.title || TOOL_LABEL[type]}</div>
      <div className="node-time">{line}</div>
      {type === 'voicebox' && data.script?.trim() && <div className="node-prompt">{data.script.trim().slice(0, 90)}{data.script.trim().length > 90 ? '…' : ''}</div>}
      <div className="node-chips">{type === 'pptx' ? <span className="node-meta">{data.slides ? `${data.slides} slides → video nodes` : 'Pick a .pptx in the side panel'}</span> : chips.length ? chips.map((c) => <span key={c} className="pill">{c}</span>) : <span className="node-meta">Hover the dot below to attach {hint}</span>}</div>
      {type !== 'pptx' && <AttachDot id={id} node={{ type, data }} title={`Hover for suggestions, or drag ${hint} here`} />}
    </div>
  );
}
