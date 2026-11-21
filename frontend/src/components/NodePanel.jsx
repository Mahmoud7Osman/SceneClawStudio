import React, { useContext, useState } from 'react';
import { runsApi, api } from '../lib/api.js';
import { AgentsCtx } from './AgentCards.jsx';
import { useAgents } from '../lib/hooks.js';
import { nodeKindLabel } from '../lib/registry.js';
import Inspector from './Inspector.jsx';
import { ATTACH_ICON, TOOL_ICON, isAttachment, isTool, nodeTitle, parentOf, PARENTS } from '../lib/graph.js';
import LivePreview from './LivePreview.jsx';
import VersionsSection from './VersionsSection.jsx';
import { MdModal } from './Markdown.jsx';
import { toast } from '../lib/notify.jsx';
import { previewSeconds } from '../lib/previewClock.js';

// Everything about ONE node: its preview, both agents (each with its own controls), change suggestions, settings.
export default function NodePanel({ project, node, update, runs, previews, openRun, openRunId, save, previewKey, selectNode, addAttachment, deleteNode, addSlideChain }) {
  const agents = useAgents(); const agentsCtx = useContext(AgentsCtx); const [err, setErr] = useState(''); const [md, setMd] = useState(null); const [skillBusy, setSkillBusy] = useState(false); const [skillModel, setSkillModel] = useState('sonnet'); const [mode, setMode] = useState(() => localStorage.getItem('sf.nodeView') || 'live');
  React.useEffect(() => { localStorage.setItem('sf.nodeView', mode); }, [mode]);
  if (!node) return <div className="panel muted">Select a node on the canvas to see its result, run its agents, and suggest changes.</div>;
  if (node.type === 'start' || node.type === 'finish') return (<div className="panel">
    <div className="node-head"><span className="muted small">{nodeKindLabel(node)}</span><b>{node.type === 'start' ? 'Start' : 'Finish'}</b></div>
    <div className="hint info">{node.type === 'start'
      ? 'The timeline begins here. Connect Start → your first video node. Nothing can connect into Start.'
      : 'The timeline ends here. Connect your last video node → Finish. Nothing can connect out of Finish.'}
      <br />“Generate video” is refused unless every node sits in one line from Start to Finish.</div>
    {node.type === 'start' && <div className="hint info">🧠 <b>Shared context.</b> Prompts, examples, assets and skills attached to <b>Start</b> reach every node. What you attach to a video or transition node stays in that node only.</div>}
    {node.type === 'start' && <Inspector project={project} node={node} update={update} selectNode={selectNode} addAttachment={addAttachment} />}
  </div>);
  if (isTool(node)) {
    const go = async (_nodeId, spec) => { await save(); const r = await runsApi.start(project.id, spec); openRun(r.id); }; // same (nodeId, spec) signature the tool sections call
    return (<div className="panel">
      <div className="node-head"><span className="muted small">{nodeKindLabel(node)}</span><b>{TOOL_ICON[node.type] || '🔊'} {nodeTitle(node)}</b></div>
      <div className="hint info">A ToolBox node is independent of the timeline: it is not part of Start → Finish and never runs with “Generate preview”. {node.type === 'pptx' ? 'It turns a .pptx into a chain of Video nodes beside it.' : 'Hover the dot at its bottom to attach a Prompt or Context.'}</div>
      <Inspector project={project} node={node} update={update} selectNode={selectNode} addAttachment={addAttachment} runs={runs} startRun={go} openRun={openRun} addSlideChain={addSlideChain} />
      <button className="danger wide" onClick={() => deleteNode(node.id)}>Delete this node</button>
    </div>);
  }
  if (isAttachment(node)) {
    const parent = parentOf(project.nodes, project.edges, node.id);
    const legal = parent && PARENTS[node.type].includes(parent.type === 'scene' ? 'video' : parent.type);
    return (<div className="panel">
      <div className="node-head"><span className="muted small">{nodeKindLabel(node)}</span><b>{ATTACH_ICON[node.type]} {nodeTitle(node)}</b></div>
      {legal ? <div className="attach-parent">Attached to <a onClick={() => selectNode(parent.id)}>{nodeTitle(parent)}</a></div>
        : <div className="hint">{parent ? `This node can't be attached to a ${parent.type} node (allowed: ${PARENTS[node.type].join(', ')}).` : 'Not connected. Drag from the handle on top of this node to the “attach” dot at the bottom of a video or transition node — it is ignored until then.'}</div>}
      <Inspector project={project} node={node} update={update} selectNode={selectNode} addAttachment={addAttachment} />
      <button className="danger wide" onClick={() => deleteNode(node.id)}>Delete this node</button>
    </div>);
  }
  const mine = runs.filter((r) => r.node === node.id); const clip = !!node.data?.clipId;
  const prev = previews[node.id];
  const renderingPreview = mine.some((r) => r.kind === 'render' && r.status === 'running');
  // Claude studies this node (prompts, design plan, final scene) and writes a reusable skill; it downloads automatically.
  const saveSkill = async () => {
    setErr(''); setSkillBusy(true);
    try {
      await save();
      const m = await runsApi.startAndWait(project.id, { kind: 'skill', node: node.id, model: skillModel }, openRun);
      if (m.status !== 'done' || !m.output) throw new Error(m.error || `Skill run ${m.status}`);
      const name = m.output.split('/').pop();
      const a = document.createElement('a'); a.href = `/media/${project.id}/${m.output}`; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      toast('Skill saved & downloaded', `${name} — also kept in this project's Skills.`);
      setMd({ file: m.output, title: name });
    } catch (e) { setErr(e.message); } finally { setSkillBusy(false); }
  };
  const start = async (spec) => { setErr(''); try { await save(); const r = await runsApi.start(project.id, spec); openRun(r.id); } catch (e) { setErr(e.message); } };

  return (<div className="panel">
    <div className="node-head"><span className="muted small">{nodeKindLabel(node)}</span><b>{nodeTitle(node)}</b></div>

    <section className="agent render">
      <header><i>🎞</i><div><b>Result for this node</b><div className="muted small">Live preview shows agent results instantly. Render an MP4 only when you want a file.</div></div></header>
      <div className="seg">
        <button className={mode === 'live' ? 'on' : ''} onClick={() => setMode('live')}>Live preview</button>
        <button className={mode === 'render' ? 'on' : ''} onClick={() => setMode('render')}>Rendered MP4{prev ? '' : ' (none)'}</button>
      </div>
      {mode === 'live' ? <LivePreview projectId={project.id} refreshKey={previewKey} nodeId={node.id} />
        : prev ? <video key={prev.v} className="video" controls src={`${prev.url}?v=${prev.v}`} /> : <div className="muted small">No rendered result yet. Use “Generate video”, or render this node below.</div>}
      {clip ? <div className="muted small">SceneFlow clips are only rendered when you press <b>Render video</b> in the toolbar.</div> : <div className="row">
        <button className="grow" disabled={renderingPreview} onClick={() => start({ kind: 'render', node: node.id })}>{renderingPreview ? 'Rendering…' : prev ? 'Re-render MP4' : 'Render MP4'}</button>
        <button className="grow" disabled={renderingPreview} title="Half resolution, much faster" onClick={() => start({ kind: 'render', node: node.id, draft: true })}>Draft render</button>
      </div>}
    </section>

    {!clip && <Feedback {...{ project, node, mine, start, openRun, agents }} />}

    {clip ? <section className="agent clip-note"><header><i>🎬</i><div><b>SceneFlow clip</b><div className="muted small">“{node.data.clipName || node.data.title}” was saved from another node. It never invokes agents and is only rendered by Render video. Edit the original node and save a new clip to change it.</div></div></header></section>
      : (<>
        <section className="agent"><header><i>🤖</i><div><b>Agents</b><div className="muted small">The agents now live on the node itself: click the 🤖 button on the node in the canvas.</div></div></header>
          <button className="primary" onClick={() => { agentsCtx.reveal?.(node.id); agentsCtx.setOpenId(node.id); }}>Open agents window</button></section>
        <SaveClip {...{ project, node, save, previewKey }} />
      </>)}
    {err && <div className="err">{err}</div>}

    {!clip && <section className="agent">
      <header><i>🧠</i><div><b>Save result as skill</b><div className="muted small">Claude analyses this node — your prompts, the design plan and the final scene — and writes a reusable skill (.md). It downloads automatically and is kept in Files → Skills.</div></div></header>
      <div className="row"><select value={skillModel} onChange={(e) => setSkillModel(e.target.value)}><option value="sonnet">Sonnet</option><option value="opus">Opus</option><option value="haiku">Haiku (fast)</option></select>
        <button className="primary grow" disabled={skillBusy} onClick={saveSkill}>{skillBusy ? 'Writing skill…' : 'Save result as skill'}</button></div>
    </section>}

    {!clip && <details className="plain"><summary>Scene versions</summary><VersionsSection project={project} node={node} runsSig={mine.filter((r) => r.kind === 'agent').map((r) => r.id + r.status).join()} /></details>}

    <h4>Settings</h4>
    <Inspector project={project} node={node} update={update} selectNode={selectNode} addAttachment={addAttachment} />
    {md && <MdModal title={md.title} url={`/media/${project.id}/${md.file}`} filename={md.file.split('/').pop()} onClose={() => setMd(null)} />}
  </div>);
}

const parseTime = (t) => { const m = String(t || '').trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); return m ? (m[1] ? +m[1] * 60 : 0) + +m[2] : null; };
const showTime = (s) => (s == null ? '' : `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`);

function Feedback({ node, mine, start, openRun, agents }) {
  const [text, setText] = useState(''); const [redesign, setRedesign] = useState(false);
  const [timed, setTimed] = useState(false); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const past = mine.filter((r) => r.kind === 'agent' && r.feedback);
  const a = parseTime(from); const b = parseTime(to); const bad = timed && (a == null || (to.trim() && (b == null || b <= a)));
  const grab = (set) => { const t = previewSeconds(); if (t == null) { toast('Open the live preview first', 'Play or scrub the preview, then press 📍.', 'error'); return; } set(showTime(t)); };
  const apply = () => {
    const ids = redesign ? agents.map((x) => x.id) : agents.filter((x) => x.producesScene).map((x) => x.id);
    start({ kind: 'pipeline', scope: node.id, agents: ids, skipUnchanged: false, feedback: text.trim(), ...(timed && !bad ? { feedbackAt: { start: a, ...(b != null ? { end: b } : {}) } } : {}), render: 'none', models: Object.fromEntries(agents.map((x) => [x.id, localStorage.getItem(`sf.model.${x.id}`) || x.defaultModel])) });
    setText('');
  };
  return (<section className="agent a3">
    <header><i>✎</i><div><b>Suggest changes</b><div className="muted small">Describe what to change in this node's result, optionally at a specific moment. The Remotion Agent revises the existing implementation and the live preview updates. Nothing is rendered until you press a Render button.</div></div></header>
    <textarea rows={3} value={text} placeholder="e.g. Make the title bigger, move it to the top-left, and slow down the fade-out." onChange={(e) => setText(e.target.value)} />
    <label className="check"><input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} /> ⏱ At a specific time in this node</label>
    {timed && <div className="timed-box">
      <div className="row"><label className="inline grow">At / from<input value={from} placeholder="00:12.4" onChange={(e) => setFrom(e.target.value)} /></label><button className="mini" title="Use the live preview's current time" onClick={() => grab(setFrom)}>📍 now</button></div>
      <div className="row"><label className="inline grow">Until <span className="muted small">(optional)</span><input value={to} placeholder="empty = one frame" onChange={(e) => setTo(e.target.value)} /></label><button className="mini" title="Use the live preview's current time" onClick={() => grab(setTo)}>📍 now</button></div>
      <div className="muted small">{b != null && !bad ? 'A span: the change applies from the first time to the second.' : a != null ? 'Leave “Until” empty to target one single frame; fill it to target a span of frames.' : 'Leave “Until” empty for one single frame, or fill it for a span.'} Time counts from the start of this node: seek the Live preview, then press 📍 now. Formats: 12.4, 0:12.4 or 00:12.4.</div>
      {bad && <div className="err small">{a == null ? 'Enter a valid start time.' : 'The end must be a valid time after the start.'}</div>}
    </div>}
    <label className="check"><input type="checkbox" checked={redesign} onChange={(e) => setRedesign(e.target.checked)} /> Redesign with the Visual Design Agent first</label>
    <button className="primary" disabled={!text.trim() || bad} onClick={apply}>{timed && !bad && a != null ? `Apply changes ${b != null ? `at ${showTime(a)}–${showTime(b)}` : `to the frame at ${showTime(a)}`}` : 'Apply changes to live preview'}</button>
    {past.length > 0 && <><h4>Previous suggestions</h4><ul className="cards">{past.slice(0, 5).map((r) => (<li key={r.id}>
      <span className="grow small">{r.feedbackAt && <span className="pill" style={{ marginRight: 6 }}>⏱ {showTime(r.feedbackAt.start)}{r.feedbackAt.end ? `–${showTime(r.feedbackAt.end)}` : ''}</span>}{r.feedback}</span><button className={`chip ${r.status}`} onClick={() => openRun(r.id)}>{r.status}</button></li>))}</ul></>}
  </section>);
}

// Save the node's current Remotion scene (not rendered) as a SceneFlow clip in Global, reusable in any project.
function SaveClip({ project, node, save, previewKey }) {
  const [has, setHas] = useState(false); const [name, setName] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  React.useEffect(() => { api.scene(project.id, node.id).then((r) => setHas(!!r.code)).catch(() => setHas(false)); }, [project.id, node.id, previewKey]);
  const go = async () => {
    setErr(''); setBusy(true);
    try { await save(); const c = await api.saveClip(project.id, node.id, name.trim() || nodeTitle(node)); setName(''); toast('Saved as SceneFlow clip', `“${c.name}” · ${c.durationSec}s — find it in Nodes → SceneFlow clip, or Files → Global.`); if (c.missing?.length) toast('Some files were not found', c.missing.join(', '), 'error'); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (<section className="agent">
    <header><i>🎬</i><div><b>Save as SceneFlow clip</b><div className="muted small">Keeps this node’s Remotion scene (not rendered) in Global so any project can reuse it. Clips never run agents and render only with “Render video”.</div></div></header>
    <div className="row"><input className="grow" value={name} placeholder={nodeTitle(node)} onChange={(e) => setName(e.target.value)} />
      <button className="primary" disabled={!has || busy} title={has ? '' : 'Generate a scene with the agents first'} onClick={go}>{busy ? 'Saving…' : 'Save clip'}</button></div>
    {err && <div className="err">{err}</div>}
  </section>);
}
