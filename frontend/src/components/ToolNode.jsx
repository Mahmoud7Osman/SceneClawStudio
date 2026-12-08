import React, { useEffect } from 'react';
import Icon from './Icon.jsx';
import AttachDot from './AttachDot.jsx';
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';
import { isAgentTool, TOOL_ICON, TOOL_LABEL, TOOL_OUTPUTS, NO_TRIGGER_TOOLS, toolOptions, OPT_PREFIX } from '../lib/graph.js';
import { fmt } from '../lib/api.js';
import VarControl from './VarControl.jsx';

const stemOf = (f) => String(f || '').split('/').pop().replace(/\.(words\.)?(srt|vtt|json|txt)$/i, '');

const KIND = { enum: 'choice', boolean: 'true/false', text: 'text', number: 'number' };

// ToolBox node (VoiceBox, Transcribe, Research): independent of the timeline (no Start/Finish handles).
// Inputs hang off the dot below; the tool's outputs appear as new attachable nodes next to it.
export default function ToolNode({ id, type, data, selected }) {
  const att = data._att || {}; const opts = toolOptions[type] || []; const upd = useUpdateNodeInternals(); const cmpIns = type === 'compare' || type === 'arithmetic' ? (data.inputs || []).filter((i) => i?.id) : []; const ins = type === 'outwebhook' ? (data.inputs || []).filter((i) => i?.id && i?.name) : type === 'shellcmd' ? [{ id: 'cmd', name: 'command', type: 'text' }] : type === 'mediainject' ? [{ id: 'transcript', name: 'transcript', type: 'transcript' }] : type === 'base64enc' ? [{ id: 'src', name: 'source', type: 'file' }] : type === 'base64dec' ? [{ id: 'json', name: 'JSON', type: 'text' }] : type === 'framepuller' ? [{ id: 'video', handle: 'input', name: 'input', type: 'video' }, { id: 'percent', name: 'percent', type: 'number' }] : type === 'randomnumber' ? [{ id: 'min', name: 'min', type: 'number' }, { id: 'max', name: 'max', type: 'number' }] : type === 'mediamerge' ? (data.inputs || []).filter((i) => i?.id).map((i, k) => ({ id: i.id, name: `media ${k + 1}`, type: 'file' })) : [];
  const splits = type === 'mediasplit' ? (data.splits || []).filter((s) => s?.id) : [];
  const tsplits = type === 'transcriptsplit' ? (data.splits || []).filter((s) => s?.id) : []; // Transcript Splitter: no inputs, one Transcript output per split
  const cks = type === 'chromakey' ? (data._media || []).filter((m) => m?.id) : []; // Chroma Key: one Preview + one Render output per attached Media node
  const hasTr = type === 'mediasplit' && !!att.transcript; // a Transcript sub-node attached -> every split also gets a transcript output
  useEffect(() => { upd(id); }, [id, opts.length, ins.map((i) => i.id).join(), cmpIns.map((i) => i.id).join(), splits.map((s) => s.id).join(), cks.map((m) => m.id).join(), tsplits.map((s) => s.id).join(), hasTr]); // eslint-disable-line react-hooks/exhaustive-deps
  const trigTop = type === 'shellcmd' || type === 'setvalue' || type === 'randomnumber' || type === 'framepuller' || type === 'base64enc' || type === 'base64dec' || type === 'mediainject' || type === 'compare' || type === 'arithmetic' || type === 'mediamerge' ? '24%' : type === 'mediasplit' || type === 'transcriptsplit' || type === 'chromakey' ? '9%' : opts.length ? 40 : '50%'; // Media Splitter: up in the header, level with “on finish”, clear of the split rows
  const chips = [att.media && ['media', 'media'], att.prompt && ['edit', 'prompt'], att.context && ['clipboard', att.context], att.transcript && ['transcript', 'transcript'], att.skill && ['spark', 'skill']].filter(Boolean);
  const run = { running: ['run', '● running'], done: ['ok', <><Icon name="check" /> done</>], failed: ['bad', <><Icon name="x" /> failed</>] }[data._run];
  const words = data.script?.trim() ? data.script.trim().split(/\s+/).length : 0;
  const line = type === 'voicebox' ? `${words ? `${words}-word script` : 'no script yet: wire one to Script'}${data.audio ? ` · ${data.audio.split('/').pop()}` : ''}`
    : type === 'scriptwriter' ? `${att.prompt || att.context || att.transcript || data.target ? 'inputs attached' : 'attach a Prompt or Context'} · ${words ? `${words} words written` : 'not written yet'}`
    : type === 'transcribe' ? (att.media ? 'input: attached Media node' : data.file ? data.file : 'no media chosen')
    : type === 'webcontext' ? (data.url ? data.url.replace(/^https?:\/\//, '').slice(0, 40) : att.context ? 'link from a Context node' : 'needs a link')
    : type === 'templategen' ? `${data.static ? 'Static' : `${data.durationSec || 5}s`} example · ${att.prompt ? 'prompt attached' : 'attach a Prompt'}`
    : type === 'glbmaker' ? `${data.durationSec || 5}s animated .glb · ${att.prompt ? 'prompt attached' : 'attach a Prompt'}`
    : type === 'recorder' ? (data.file ? data.file : `${[data.audio && 'audio', data.video && 'video'].filter(Boolean).join(' + ') || 'nothing selected'} · not recorded yet`)
    : type === 'pptx' ? (data.file ? data.file : 'no .pptx chosen')
    : type === 'pptemplate' ? (data.file ? data.file : 'no presentation chosen')
    : type === 'transcriptsplit' ? (att.transcript ? 'input: attached Transcript node' : data.file ? data.file : 'attach a Transcript or pick one')
    : type === 'framepuller' ? `frame at ${data._pct !== undefined ? (String(data._pct).trim() === '' ? '? (percent input empty)' : `${Math.round(+data._pct)}`) : (Number.isFinite(+data.percent) ? +data.percent : 50)}% of the video`
    : type === 'base64enc' ? 'file → JSON {type, data} (base64)'
    : type === 'base64dec' ? 'JSON {type, data} → node'
    : type === 'chromakey' ? `${cks.length} media · key ${data.keyColor || '#00ff00'}${data.enabled === false ? ' · off' : ''}`
    : type === 'mediamerge' ? `${ins.length} inputs · ${Number(data.gap) > 0 ? `${data.gap}s between each` : 'no gap'}`
    : type === 'mediasplit' ? (att.media ? 'input: attached Media node' : data.file ? data.file : 'no media chosen')
    : type === 'outwebhook' ? (data.url ? `${data.method || 'POST'} ${data.url.replace(/^https?:\/\//, '').slice(0, 34)}` : 'set a URL in the side panel')
    : type === 'startup' ? 'fires when the project is opened'
    : type === 'variable' ? `${{ text: 'text', number: 'number', boolean: 'true / false', choice: 'choice', file: 'file' }[data.type || 'text']}${data._lock ? ' · locked by its input' : ''}${data._fed ? ' · set from outside' : ''}`
    : type === 'setvalue' ? `${{ text: 'text', number: 'number', boolean: 'true / false', choice: 'choice', file: 'file' }[data.type || 'text']} · fixed value`
    : type === 'randomnumber' ? `${data.min ?? 0} … ${data.max ?? 100}${data.result != null ? ` = ${data.result}` : ''}`
    : type === 'arithmetic' ? `${cmpIns.length} inputs · ${cmpIns.map((_, k) => String.fromCharCode(97 + (k % 26))).join(` ${data.op || '+'} `)}${data.result != null ? ` = ${data.result}` : ''}`
    : type === 'compare' ? `${cmpIns.length} input${cmpIns.length === 1 ? '' : 's'} · ${data.op || '=='}`
    : type === 'delay' ? `wait ${data.amount || 0} ${{ s: 'second', m: 'minute', h: 'hour' }[data.unit || 's']}${+data.amount === 1 ? '' : 's'}`
    : type === 'shellcmd' ? (data.command?.trim() ? `$ ${data.command.trim().split('\n')[0].slice(0, 40)}` : 'type a command in the side panel, or wire one in')
    : type === 'autocut' ? (att.media && att.transcript ? `media + transcript attached${att.prompt ? ' + prompt' : ''}` : 'needs Media + word-level Transcript')
    : type === 'mediainject' ? (data.auto ? 'pauses: <delay N> tags + the agent' : 'pauses: <delay N> tags in the transcript')
    : 'web research → Context node';
  const hint = { scriptwriter: 'Prompt, Context, Transcript or Skill', transcribe: 'a Media node', research: 'a Prompt (topic), Context or links', autocut: 'a Media and a Transcript node (+ a Prompt for extra instructions, optional)', mediasplit: 'a Media node (+ a Transcript, optional)', chromakey: 'Media nodes (as many as you like)', transcriptsplit: 'a Transcript node and a Prompt', webcontext: 'a link, and a Prompt (what to find)', pptx: '', pptemplate: '', recorder: '', glbmaker: 'a Prompt, Context, Examples, Skill or Transcript', templategen: 'a Prompt, Context, Examples, Assets, Brand, or Template nodes to derive from' }[type];
  return (
    <div className={`node video-node tool-node${isAgentTool(type) ? ' agent-node' : ''} ${selected ? 'sel' : ''}`}>
      <div className="node-top"><span className="node-kind"><Icon name={TOOL_ICON[type]} /> {isAgentTool(type) ? 'Agent' : 'ToolBox'}</span>{run && <span className={`node-status ${run[0]}`}>{run[1]}</span>}</div>
      <div className="node-title">{data.title || TOOL_LABEL[type]}</div>
      <div className="node-time">{line}</div>
      {(type === 'voicebox' || type === 'scriptwriter') && data.script?.trim() && <div className="node-prompt">{data.script.trim().slice(0, 90)}{data.script.trim().length > 90 ? '…' : ''}</div>}
      {opts.length > 0 && <div className="opt-ports" title="Options an Incoming Webhook field or an MCP Tool parameter can set: wire it to the option's dot on the left">
        {opts.map((o) => (<div className="opt-row" key={o.key} title={`${o.label} (${KIND[o.kind] || o.kind})${o.hint ? `\n${o.hint}` : ''}\nWire an Incoming Webhook field or an MCP Tool parameter here. Not sent = the current setting is kept.`}>
          <Handle type="target" position={Position.Left} id={`${OPT_PREFIX}${o.key}`} className="port-handle opt" style={{ top: '50%' }} />
          <span className="opt-name">{o.label}</span><span className="opt-kind">{KIND[o.kind] || o.kind}</span></div>))}</div>}
      {type === 'setvalue' && <div className="var-ctl" title="The value this node puts into the Variable on its output port"><VarControl data={{ ...data, _id: id }} set={(patch) => data._set?.(patch)} /></div>}
      {type === 'variable' && <div className="var-ctl" title={data._lock ? `Type locked by: ${data._lock.label}` : 'The value other nodes read'}><VarControl data={{ ...data, _id: id }} set={(patch) => data._set?.(patch)} /></div>}
      {ins.length > 0 && <div className="opt-ports" title={type === 'mediainject' ? 'Wire ONE Transcript node\'s “give” port here: an SRT (word-level or normal) with <delay N> tags where pauses go' : type === 'mediamerge' ? 'Wire a Media node\'s “give” port to each input, in the order to merge' : 'Inputs: wire a Prompt, Context, Media, Transcript or Assets node\'s “give” port to an input\'s dot'}>
        {ins.map((i) => (<div className="opt-row" key={i.id} title={`${i.name} (${i.type === 'file' ? 'file' : i.type})\n${i.type === 'video' ? 'Input: the Finish node\'s Preview port (waits for the full preview, then pulls from the whole video), or a Video node\'s right-hand connection (that node only, once its preview exists).' : i.type === 'number' ? 'Wire a Variable holding a whole number (0-100) here.' : `Wire a ${i.type === 'file' ? 'Media, Transcript or Assets' : 'Prompt, Context or Transcript'} node's “give” port here.`}`}>
          <Handle type="target" position={Position.Left} id={i.handle || `in:${i.id}`} className="port-handle opt" style={{ top: '50%' }} />
          <span className="opt-name">{i.name}</span><span className="opt-kind">{i.type === 'file' ? 'file' : i.type === 'transcript' ? 'srt' : i.type}</span></div>))}</div>}
      {cmpIns.length > 0 && <div className="opt-ports" title={type === 'arithmetic' ? 'Inputs: wire a Variable holding a whole number to each one (used in this order)' : "Inputs: wire a Variable's dot to each one. All must be the same type."}>
        {cmpIns.map((i, k) => (<div className="opt-row" key={i.id} title={`input ${k + 1}: wire a Variable here`}>
          <Handle type="target" position={Position.Left} id={`in:${i.id}`} className="port-handle opt" style={{ top: '50%' }} />
          <span className="opt-name">input {k + 1}</span><span className="opt-kind">{type === 'arithmetic' ? 'integer' : 'variable'}</span></div>))}</div>}
      {splits.length > 0 && <div className={`opt-ports split-ports${hasTr ? ' with-tr' : ''}`} title="Splits: each has an input dot on the left (wire a Prompt, Context or Transcript node's “give” to supply its timing) and an output dot on the right (wire it to ONE Media node)">
        {splits.map((s, i) => (<div className="opt-row" key={s.id} title={`${s.name || `split ${i + 1}`}\nLeft: optional text supplier. Right: the clip, goes into the Media node wired to it.`}>
          <Handle type="target" position={Position.Left} id={`in:${s.id}`} className="port-handle opt" style={{ top: '50%' }} />
          <span className="opt-name">{s.name || `split ${i + 1}`}</span><span className="opt-kind">{s.range ? String(s.range).slice(0, 14) : 'timing'}</span>
          <span className="split-outs"><span className="opt-kind">Media Output</span>{hasTr && <span className="opt-kind">Transcript Output</span>}</span>
          <Handle type="source" position={Position.Right} id={`split:${s.id}`} className="port-handle out" style={{ top: hasTr ? '24%' : '50%' }} title="The clip: wire it to ONE Media node" />
          {hasTr && <Handle type="source" position={Position.Right} id={`tsplit:${s.id}`} className="port-handle out" style={{ top: '76%' }} title="The same IN/OUT on the transcript: wire it to ONE Transcript node" />}</div>))}</div>}
      {type === 'chromakey' && (cks.length > 0
        ? <div className="opt-ports split-ports with-tr" title="Each attached Media node has a Preview output (keyed live, no rendering) and a Render output (the burned transparent video replaces the Media node wired to it)">
          {cks.map((m) => (<div className="opt-row" key={m.id} title={`${m.file || 'Media'}\nPreview: wire to a Media node: it plays this file keyed live.\nRender: wire to a Media node: the Render trigger replaces it with the keyed transparent video.`}>
            <span className="opt-name">{String(m.file || 'media').split('/').pop().slice(0, 22)}</span>
            <span className="split-outs"><span className="opt-kind">Preview</span><span className="opt-kind">Render</span></span>
            <Handle type="source" position={Position.Right} id={`ck-preview:${m.id}`} className="port-handle out" style={{ top: '24%' }} title="Preview: wire to a Media node (keyed live)" />
            <Handle type="source" position={Position.Right} id={`ck-render:${m.id}`} className="port-handle out" style={{ top: '76%' }} title="Render: wire to a Media node (replaced by the burned keyed video)" /></div>))}</div>
        : <div className="node-meta warn">Attach Media nodes (dot below): each gets a Preview and a Render output</div>)}
      {tsplits.length > 0 && <div className="opt-ports split-ports" title="Each split is IN/OUT on the SAME transcript: wire its output dot to ONE Transcript node">
        {tsplits.map((s, i) => (<div className="opt-row" key={s.id} title={`${stemOf(data.file)}_${s.suffix || `split_${i + 1}`}\nRight: wire to a Transcript node; it gets this IN/OUT on the same file.`}>
          <span className="opt-col"><span className="opt-name">{`${stemOf(data.file)}_${s.suffix || `split_${i + 1}`}`}</span><span className="opt-kind">{Number.isFinite(s.in) && Number.isFinite(s.out) ? `IN ${fmt(s.in)} → OUT ${fmt(s.out)}` : 'no IN/OUT'}</span></span>
          <span className="split-outs"><span className="opt-kind">Transcript Output</span></span>
          <Handle type="source" position={Position.Right} id={`split:${s.id}`} className="port-handle out" style={{ top: '50%' }} title="The marked part: wire it to ONE Transcript node" /></div>))}</div>}
      <div className="node-chips">{type === 'transcriptsplit' ? <span className="node-meta">{tsplits.length} split{tsplits.length === 1 ? '' : 's'} · IN/OUT on the same transcript</span> : type === 'mediasplit' ? <span className="node-meta">{splits.length} split{splits.length === 1 ? '' : 's'} → {splits.length} Media output{splits.length === 1 ? '' : 's'}</span> : type === 'recorder' ? <span className="node-meta">{data.file ? 'Saved in Files → Videos' : 'Record in the side panel'}</span> : type === 'variable' ? <span className="node-meta">{data._lock ? `feeds ${data._lock.label}` : 'wire give to an input to lock its type'}</span> : type === 'mediamerge' ? <span className="node-meta">gap only between media, not around them</span> : type === 'mediainject' ? <span className="node-meta">output: the media + its shifted transcript</span> : type === 'delay' ? <span className="node-meta">async · never blocks other nodes</span> : type === 'compare' ? <span className="node-meta">wire Variables to the inputs</span> : type === 'arithmetic' ? <span className="node-meta">whole numbers in · result to a Variable</span> : type === 'startup' ? <span className="node-meta">wire On Finish to a tool's Trigger</span> : type === 'shellcmd' ? <span className="node-meta">runs in the project folder · exit 0 = finish</span> : type === 'voicebox' ? <span className="node-meta">wire a Script Writer’s Variable to Script</span> : type === 'outwebhook' ? <span className="node-meta">{(data.fields || []).length} field{(data.fields || []).length === 1 ? '' : 's'} · {data.body || 'json'}</span> : type === 'pptx' ? <span className="node-meta">{data.slides ? `${data.slides} slides → video nodes` : 'Pick a .pptx in the side panel'}</span> : type === 'pptemplate' ? <span className="node-meta">{data.slides ? `${data.slides} slides · ${data.visuals ?? 0} visuals` : 'Pick a presentation in the side panel'}</span> : chips.length ? chips.map((c) => <span key={c[0] + c[1]} className="pill"><Icon name={c[0]} /> {c[1]}</span>) : <span className="node-meta">Hover the dot below to attach {hint}</span>}</div>
      {type === 'chromakey' && <><Handle type="target" position={Position.Left} id="trigger-render" style={{ top: '24%' }} className="port-handle trig-in" title="Render trigger: burns the key into a new transparent video for every media whose Render port is wired" /><span className="port-label trig-in" style={{ top: '24%' }}>render</span></>}
      {!NO_TRIGGER_TOOLS.includes(type) && <><Handle type="target" position={Position.Left} id="trigger" style={{ top: trigTop }} className="port-handle trig-in" title="Trigger: when a wire arrives here (On Finish / On Fail of another tool, a webhook's On Receive), this tool runs with its current inputs" /><span className="port-label trig-in" style={{ top: trigTop }}>trigger</span></>}
      {type === 'variable' && <>
        <Handle type="target" position={Position.Left} id="input" className="port-handle in" style={{ top: '50%' }} title="Input: wire ONE Incoming Webhook field or MCP Tool parameter here; its value replaces this Variable's value" /><span className="port-label in" style={{ top: '50%' }}>input</span>
        <Handle type="source" position={Position.Right} id="value" className="port-handle out" style={{ top: '50%' }} title="Give: wire it to a node's input (its type locks to that input), or to a Comparison Operator" /><span className="port-label out" style={{ top: '50%' }}>give</span></>}
      {type === 'compare' && <>
        <Handle type="source" position={Position.Right} id="true" style={{ top: '24%' }} className="port-handle trig-ok" title="True: fires when the comparison holds. Wire it to another tool's Trigger" /><span className="port-label trig-ok" style={{ top: '24%' }}>true</span>
        <Handle type="source" position={Position.Right} id="false" style={{ top: '76%' }} className="port-handle trig-bad" title="False: fires when it does not hold. Wire it to another tool's Trigger" /><span className="port-label trig-bad" style={{ top: '76%' }}>false</span></>}
      {type !== 'recorder' && type !== 'variable' && type !== 'compare' && <>
        <Handle type="source" position={Position.Right} id="finish" style={{ top: type === 'mediasplit' || type === 'transcriptsplit' || type === 'chromakey' ? '9%' : '24%' }} className="port-handle trig-ok" title="On Finish: fires when this tool finishes successfully. Wire it to another tool's Trigger" /><span className="port-label trig-ok" style={{ top: type === 'mediasplit' || type === 'transcriptsplit' || type === 'chromakey' ? '9%' : '24%' }}>on finish</span>
        {type !== 'startup' && <><Handle type="source" position={Position.Right} id="fail" style={{ top: type === 'mediasplit' || type === 'transcriptsplit' || type === 'chromakey' ? '91%' : '76%' }} className="port-handle trig-bad" title="On Fail: fires when this tool fails. Wire it to another tool's Trigger" /><span className="port-label trig-bad" style={{ top: type === 'mediasplit' || type === 'transcriptsplit' || type === 'chromakey' ? '91%' : '76%' }}>on fail</span></>}</>}
      {(type === 'pptx' || type === 'pptemplate') && <><Handle type="target" position={Position.Left} id="input" style={{ top: '76%' }} className="port-handle in" title={`Input: wire an Incoming Webhook output (or an MCP Tool parameter) here to receive the ${type === 'pptx' ? '.pptx' : 'presentation'}`} /><span className="port-label in" style={{ top: '76%' }}>input</span></>}
      {TOOL_OUTPUTS[type] && <><Handle type="source" position={Position.Right} id="output" className="port-handle out" title="Output: drag to the input of an existing sub-node; when this tool finishes it replaces that node's content" /><span className="port-label out">{type === 'scriptwriter' ? 'script' : type === 'arithmetic' || type === 'randomnumber' || type === 'setvalue' ? (type === 'randomnumber' ? 'number' : type === 'setvalue' ? 'value' : 'result') : type === 'framepuller' ? 'image' : type === 'base64enc' ? 'json' : 'output'}</span></>}
      {type !== 'voicebox' && type !== 'pptx' && type !== 'pptemplate' && type !== 'recorder' && type !== 'outwebhook' && type !== 'shellcmd' && type !== 'delay' && type !== 'variable' && type !== 'mediamerge' && type !== 'mediainject' && type !== 'compare' && type !== 'arithmetic' && type !== 'randomnumber' && type !== 'setvalue' && type !== 'startup' && type !== 'framepuller' && type !== 'base64enc' && type !== 'base64dec' && <AttachDot id={id} node={{ type, data }} title={`Hover for suggestions, or drag ${hint} here`} />}
    </div>
  );
}
