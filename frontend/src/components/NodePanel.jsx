import React, { useContext, useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import EffortSelect from './EffortSelect.jsx';
import { runsApi, api, mediaUrl } from '../lib/api.js';
import { AgentsCtx } from './AgentCards.jsx';
import { useAgents, storedEfforts } from '../lib/hooks.js';
import { nodeKindLabel } from '../lib/registry.js';
import Inspector from './Inspector.jsx';
import { ATTACH_ICON, TOOL_ICON, agentsForNode, engineAgents, agentEngine, isAgentTool, isManim, isThree, isHyperframe, isAttachment, isTool, nodeTitle, parentOf, PARENTS } from '../lib/graph.js';
import LivePreview from './LivePreview.jsx';
import VersionsSection from './VersionsSection.jsx';
import { MdModal } from './Markdown.jsx';
import { toast } from '../lib/notify.jsx';
import { previewSeconds, previewPlaying, onPreviewSettle } from '../lib/previewClock.js';
import { parseTime, showTime } from '../lib/clock.js';
import { AccSwitch, FixListView, useAccumulative, useFixList } from './FixList.jsx';

// localStorage throws when storage is blocked (privacy settings, some embedded browsers): never let that crash the panel
export const lsRead = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
export const lsWrite = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

// Everything about ONE node: its preview, both agents (each with its own controls), change suggestions, settings.
export default function NodePanel({ project, node, update, runs, previews, openRun, openRunId, save, previewKey, selectNode, addAttachment, deleteNode, addSlideChain, addTemplateNode, setFloating, switchNode }) {
  const agents = engineAgents(useAgents(), project); const agentsCtx = useContext(AgentsCtx); const [err, setErr] = useState(''); const [md, setMd] = useState(null); const [skillBusy, setSkillBusy] = useState(false); const [skillModel, setSkillModel] = useState('sonnet'); const [skillEffort, setSkillEffort] = useState(''); const [mode, setMode] = useState(() => lsRead('sf.nodeView') || 'live'); const [restored, setRestored] = useState(0); // a restored scene version reloads the live preview
  React.useEffect(() => { lsWrite('sf.nodeView', mode); }, [mode]);
  if (!node) return <div className="panel muted">Select a node on the canvas to see its result, run its agents, and suggest changes.</div>;
  if (node.type === 'start' || node.type === 'finish') return (<div className="panel">
    <div className="node-head"><span className="muted small">{nodeKindLabel(node)}</span><b>{node.type === 'start' ? 'Start' : 'Finish'}</b></div>
    <div className="hint info">{node.type === 'start'
      ? 'The timeline begins here. Connect Start → your first video node. Nothing can connect into Start.'
      : 'The timeline ends here. Connect your last video node → Finish. Nothing can connect out of Finish.'}
      <br />“Generate video” is refused unless every node sits in one line from Start to Finish.</div>
    {node.type === 'start' && <div className="hint info"><Icon name="spark" /> <b>Shared context.</b> Prompts, examples, assets and skills attached to <b>Start</b> reach every node. What you attach to a video or transition node stays in that node only.</div>}
    {node.type === 'start' && <Inspector project={project} node={node} update={update} selectNode={selectNode} addAttachment={addAttachment} />}
    {node.type === 'finish' && <Inspector project={project} node={node} update={update} selectNode={selectNode} addAttachment={addAttachment} runs={runs} openRun={openRun} save={save} />}
  </div>);
  if (isTool(node)) {
    const go = async (_nodeId, spec) => { await save(); const r = await runsApi.start(project.id, spec); openRun(r.id); }; // same (nodeId, spec) signature the tool sections call
    return (<div className="panel">
      <div className="node-head"><span className="muted small">{nodeKindLabel(node)}</span><b><Icon name={TOOL_ICON[node.type] || 'volume'} /> {nodeTitle(node)}</b></div>
      <div className="hint info">{isAgentTool(node) ? 'An Agent node (Claude does the work)' : 'A ToolBox node'} is independent of the timeline: it is not part of Start → Finish and never runs with “Generate preview”. {node.type === 'agentnode' ? 'The Skill node(s) attached below it are its instructions (its system prompt), not the task; the task comes from the text Variable wired to its Task input. It delivers its answer into a Variable (its output).' : node.type === 'mediainject' ? 'It inserts pauses into the media named like the Transcript node wired to its transcript input, at that transcript\u2019s <delay N> tags (and, if you let it, where an agent places them). It delivers the new media and its shifted transcript.' : node.type === 'strsplit' ? 'It splits the text of the Variable wired to its text input like Python\'s text.split(separator) and delivers the pieces into a List Variable (its list output).' : node.type === 'repeat' ? 'It is a while loop: Evaluate condition runs a Comparison Operator wired back to its Condition input; while that is true, Do fires and it waits for everything Do started.' : node.type === 'listiter' || node.type === 'mapiter' ? 'It goes through its list / map one item at a time: the current item goes into its Variable(s), Next fires, and it moves on when everything Next started has ended.' : node.type === 'fishhealth' ? 'It asks Fish Audio for the API credit left and delivers it into a Variable (its balance output). On Fail fires when the key is missing or rejected.' : node.type === 'strtransform' ? 'It replaces every key of the Map Variable wired to its map input found in the text Variable wired to its text input, and delivers the result into a Variable (its result output).' : node.type === 'fishprofile' ? 'It turns the audio samples wired to its sample dots into a voice on your Fish Audio account, and outputs the voice ID into a Variable. Wire that Variable to a Fish Voice Clone’s Voice ID input.' : node.type === 'fishclone' ? 'It speaks the script on its Script input in the voice on its Voice ID input (Fish Audio) and delivers the audio as a Media node.' : node.type === 'fishscript' ? 'It adds Fish Audio tags ([break], <slow>…) to the script on its Script input without changing any word, and delivers the result into a Variable (its script output).' : node.type === 'pptx' ? 'It turns a .pptx into a chain of Video nodes beside it.' : node.type === 'pptemplate' ? 'It turns a presentation into an Assets node (its visuals) and one Examples node per slide, beside it.' : node.type === 'voicebox' ? 'It speaks the text on its Script input (wire a Script Writer’s Variable there) and delivers the audio as a Media node. Wire the Script Writer’s On Finish to its Trigger to speak each new script.' : node.type === 'scriptwriter' ? 'It writes a narration script from the Prompt, Context, Transcript and Skill nodes attached below it (hover its bottom dot) and delivers it into a Variable (its script output).' : node.type === 'recorder' ? 'It records in your browser and saves the take to Files → Videos.' : node.type === 'mcpserver' ? 'It serves MCP as soon as it exists. Hover its bottom dot to add MCP Tools: they are the only thing it takes.' : node.type === 'transcriptsplit' ? 'Attach a Transcript (and a Prompt) and the agent suggests chapters; or pick a transcript and select IN/OUT in its text yourself. Each split becomes a Transcript node on the SAME file with its own IN/OUT (nothing is copied).' : node.type === 'mediasplit' ? 'It marks IN/OUT on one media (and optionally its transcript): one split per output; each goes to a Media node holding the SAME file with its own IN/OUT (nothing is copied).' : node.type === 'startup' ? 'It fires its On Finish every time this project is opened (never twice at once: while the chain it started is still running, opening the project again does nothing). Only one per project.' : node.type === 'variable' ? 'It holds one value (text, number or true/false). Wire its dot to a Comparison Operator input.' : node.type === 'arithmetic' ? 'When triggered, it calculates its whole-number Variable inputs (+ − × ÷, in input order), puts the result into the Variable on its result port and fires On Finish (On Fail on a bad input or a division by zero).' : node.type === 'compare' ? 'When triggered, it compares its Variable inputs and fires True or False. Wire those to other nodes’ triggers.' : node.type === 'delay' ? 'It waits, then fires its On Finish. It runs on its own: it never holds up other nodes, a preview generation or a render. Wire On Finish back into an earlier node’s trigger to make a loop; cancel its run to stop it.' : node.type === 'shellcmd' ? 'It runs one shell command when a Trigger fires it (exit code 0 = On Finish, anything else = On Fail). Type the command in its panel, or wire a Prompt, Context or Transcript node to its command port to supply it.' : node.type === 'outwebhook' ? 'It sends an HTTP request when a Trigger fires it, e.g. the Finish node’s Preview or Render port.' : node.type === 'inwebhook' ? 'It is started from outside, by an HTTP request. Wire its outputs to sub-nodes; its “On Finish” port can trigger a tool.' : 'Hover the dot at its bottom to attach a Prompt or Context.'}</div>
      <Inspector project={project} node={node} update={update} selectNode={selectNode} addAttachment={addAttachment} runs={runs} startRun={go} openRun={openRun} save={save} addTemplateNode={addTemplateNode} addSlideChain={addSlideChain} switchNode={switchNode} />
      <button className="danger wide" onClick={() => deleteNode(node.id)}>Delete this node</button>
    </div>);
  }
  if (isAttachment(node)) {
    const parent = parentOf(project.nodes, project.edges, node.id);
    const legal = parent && PARENTS[node.type].includes(parent.type === 'scene' ? 'video' : parent.type);
    return (<div className="panel">
      <div className="node-head"><span className="muted small">{nodeKindLabel(node)}</span><b><Icon name={ATTACH_ICON[node.type]} /> {nodeTitle(node)}</b></div>
      {node.data?.isolated && <div className="hint">⚠ <b>Out of agentic context.</b> This node is not reaching any agent context{node.type === 'music' || node.type === 'sfx' ? ': the agents are not told about it (the audio itself still plays in the video)' : ', therefore it has no effect'}. Turn an agent back on under “Send to agents” to use it again.</div>}
      {legal ? <div className="attach-parent">Attached to <a onClick={() => selectNode(parent.id)}>{nodeTitle(parent)}</a></div>
        : <div className="hint">{parent ? `This node can't be attached to a ${parent.type} node (allowed: ${PARENTS[node.type].join(', ')}).` : 'Not connected. Drag from the handle on top of this node to the “attach” dot at the bottom of a video or transition node — it is ignored until then.'}</div>}
      {node.type === 'template' && <TemplatePreview {...{ project, node, save, previewKey, update, runs, openRun, agents, setMd }} />}
      {md && <MdModal title={md.title} url={mediaUrl(project.id, md.file)} filename={md.file.split('/').pop()} onClose={() => setMd(null)} />}
      <Inspector project={project} node={node} update={update} selectNode={selectNode} addAttachment={addAttachment} save={save} switchNode={switchNode} />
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
      const m = await runsApi.startAndWait(project.id, { kind: 'skill', node: node.id, model: skillModel, effort: skillEffort || undefined }, openRun);
      if (m.status !== 'done' || !m.output) throw new Error(m.error || `Skill run ${m.status}`);
      const name = m.output.split('/').pop();
      const a = document.createElement('a'); a.href = mediaUrl(project.id, m.output); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      toast('Skill saved & downloaded', `${name} — also kept in this project's Skills.`);
      setMd({ file: m.output, title: name });
    } catch (e) { setErr(e.message); } finally { setSkillBusy(false); }
  };
  const start = async (spec) => { setErr(''); try { await save(); const r = await runsApi.start(project.id, spec); openRun(r.id); return true; } catch (e) { setErr(e.message); return false; } };

  return (<div className="panel">
    <div className="node-head"><span className="muted small">{nodeKindLabel(node)}</span><b>{nodeTitle(node)}</b></div>

    <section className="agent render">
      <header><i><Icon name="media" /></i><div><b>Result for this node</b><div className="muted small">Live preview shows agent results instantly. Render an MP4 only when you want a file.</div></div></header>
      <div className="seg">
        <button className={mode === 'live' ? 'on' : ''} onClick={() => setMode('live')}>Live preview</button>
        <button className={mode === 'render' ? 'on' : ''} onClick={() => setMode('render')}>Rendered MP4{prev ? '' : ' (none)'}</button>
      </div>
      {mode === 'live' ? <LivePreview projectId={project.id} refreshKey={`${previewKey}|${restored}`} nodeId={node.id} onFloat={setFloating} />
        : prev ? <video key={prev.v} className="video" controls src={`${prev.url}?v=${prev.v}`} /> : <div className="muted small">No rendered result yet. Use “Generate video”, or render this node below.</div>}
      {clip ? <div className="muted small">SceneClaw clips are only rendered when you press <b>Render video</b> in the toolbar.</div> : <div className="row">
        <button className="grow" disabled={renderingPreview} onClick={() => start({ kind: 'render', node: node.id })}>{renderingPreview ? 'Rendering…' : prev ? 'Re-render MP4' : 'Render MP4'}</button>
        <button className="grow" disabled={renderingPreview} title="Half resolution, much faster" onClick={() => start({ kind: 'render', node: node.id, draft: true })}>Draft render</button>
      </div>}
    </section>

    {isManim(node) && <ManimNote />}
    {isThree(node) && <ThreeNote />}
    {isHyperframe(node) && <div className="muted small">Hyperframe Video node. The Hyperframe Agent writes a HyperFrames composition (HTML, CSS and a GSAP timeline) that plays over the node's video, exactly where a Remotion scene would: picture position, sub-nodes, transitions, Auto Fix and renders work as for a Video node. Its version history keeps the composition.</div>}

    {!clip && <Feedback {...{ project, node, mine, start, openRun, agents: agentsForNode(agents, node) }} />}
    {!clip && <FrameFix {...{ node, mine, start, openRun, setMd, agents: agentsForNode(agents, node).filter((a) => a.producesScene) }} />}

    {clip ? <section className="agent clip-note"><header><i><Icon name="film" /></i><div><b>SceneClaw clip</b><div className="muted small">“{node.data.clipName || node.data.title}” was saved from another node. It never invokes agents and is only rendered by Render video. Edit the original node and save a new clip to change it.</div></div></header></section>
      : (<>
        <section className="agent"><header><i><Icon name="bot" /></i><div><b>Agents</b><div className="muted small">The agents now live on the node itself: click the Agents (robot) button on the node in the canvas.</div></div></header>
          <button className="primary" onClick={() => { agentsCtx.reveal?.(node.id); agentsCtx.setOpenId(node.id); }}>Open agents window</button></section>
        <SaveClip {...{ project, node, save, previewKey }} />
      </>)}
    {err && <div className="err">{err}</div>}

    {!clip && <section className="agent">
      <header><i><Icon name="spark" /></i><div><b>Save result as skill</b><div className="muted small">Claude analyses this node — your prompts, the design plan and the final scene — and writes a reusable skill (.md). It downloads automatically and is kept in Files → Skills.</div></div></header>
      <div className="row"><select value={skillModel} onChange={(e) => setSkillModel(e.target.value)}><option value="sonnet">Sonnet</option><option value="opus">Opus</option><option value="haiku">Haiku (fast)</option></select>
        <EffortSelect value={skillEffort} onChange={setSkillEffort} />
        <button className="primary grow" disabled={skillBusy} onClick={saveSkill}>{skillBusy ? 'Writing skill…' : 'Save result as skill'}</button></div>
    </section>}

    {!clip && <details className="plain"><summary>Scene versions</summary><VersionsSection project={project} node={node} runsSig={mine.filter((r) => r.kind === 'agent').map((r) => r.id + r.status).join()} onRestored={() => setRestored((x) => x + 1)} /></details>}

    <h4>Settings</h4>
    <Inspector project={project} node={node} update={update} selectNode={selectNode} addAttachment={addAttachment} />
    {md && <MdModal title={md.title} url={mediaUrl(project.id, md.file)} filename={md.file.split('/').pop()} onClose={() => setMd(null)} />}
  </div>);
}

export { parseTime, showTime };

// "Follow the preview": while on, the field takes the live preview's frame by itself: right away if the video is paused, then every time it is paused or scrubbed
// (never while it plays). Typing in the field switches it off; the pin button still reads the playhead once.
export function useFollowPreview(on, set) {
  useEffect(() => { if (!on) return undefined; if (!previewPlaying()) { const t = previewSeconds(); if (t != null) set(showTime(t)); } return onPreviewSettle((t) => set(showTime(t))); }, [on]); // eslint-disable-line react-hooks/exhaustive-deps -- set is a state setter
}
export const FollowSwitch = ({ on, set }) => (<label className="check" title="The frame number follows the live preview: it updates when you pause the video or move the timeline, and stays put while it plays."><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> <span><Icon name="pin" /> Follow the preview <span className="muted small">(updates when paused or scrubbed, not while playing)</span></span></label>);

function Feedback({ project, node, mine, start, openRun, agents, spec }) {
  const [text, setText] = useState('');
  const canAcc = !spec && !!project; const [accOn, setAcc] = useAccumulative(); const acc = canAcc && accOn; const hook = useFixList(project?.id, mine); const [adding, setAdding] = useState(false); // Accumulative: not for a Template node (its changes are written by its generator)
  const [includeFrame, setIncludeFrame] = useState(false); const [timed, setTimed] = useState(false); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [follow, setFollow] = useState(true);
  useFollowPreview(timed && follow, setFrom);
  const past = mine.filter((r) => r.kind === 'agent' && r.feedback && !r.feedback.startsWith('## Frame review findings') && !r.feedback.startsWith('This request comes from the WHOLE-VIDEO view'));
  const a = parseTime(from); const b = parseTime(to); const bad = timed && (a == null || (to.trim() && (b == null || b <= a)));
  const oneFrame = timed && !bad && a != null && b == null; // "Include frame" only applies to a single frame
  const grab = (set) => { const t = previewSeconds(); if (t == null) { toast('Open the live preview first', 'Play or scrub the preview, then press “now”.', 'error'); return; } set(showTime(t)); };
  const apply = () => {
    const ids = agents.filter((x) => x.producesScene).map((x) => x.id); // only the scene-writing agents: the Visual Design Agent never takes part in a change
    const models = Object.fromEntries(agents.map((x) => [x.id, lsRead(`sf.model.${x.id}`) || x.defaultModel])); const at = timed && !bad ? { start: a, ...(b != null ? { end: b } : {}) } : undefined;
    // the text is cleared only once the run has started: a failed start keeps what you typed
    const started = spec ? start(spec({ ids, feedback: text.trim(), feedbackAt: at, includeFrame: oneFrame && includeFrame, models, efforts: storedEfforts(agents) }))
      : start({ kind: 'pipeline', scope: node.id, agents: ids, skipUnchanged: false, feedback: text.trim(), ...(timed && !bad ? { feedbackAt: { start: a, ...(b != null ? { end: b } : {}) } } : {}), ...(oneFrame && includeFrame ? { includeFrame: true } : {}), render: 'none', efforts: storedEfforts(agents), models });
    Promise.resolve(started).then((ok) => { if (ok !== false) setText(''); });
  };
  // Accumulative: the change goes to the project's fix list (written for this node, times inside it); nothing is fixed yet
  const add = async () => {
    setAdding(true);
    try { await api.fixlistAdd(project.id, { base: 'node', node: node.id, text: text.trim(), at: timed && !bad ? a : null, ...(timed && !bad && b != null ? { end: b } : {}), includeFrame: oneFrame && includeFrame }); setText(''); await hook.reload(); toast('Added to the fix list', timed && !bad ? `${showTime(a)}${b != null ? `–${showTime(b)}` : ''} in this node. Press “Fix list” when you have collected them all.` : 'Press “Fix list” when you have collected them all.', 'info'); }
    catch (e) { toast('Could not add', e.message, 'error'); } finally { setAdding(false); }
  };
  const fixAll = () => start({ kind: 'fixlist', node: node.id, models: Object.fromEntries(agents.map((x) => [x.id, lsRead(`sf.model.${x.id}`) || x.defaultModel])), efforts: storedEfforts(agents) });
  const showList = canAcc && (acc || hook.list.items.some((i) => i.send === 'node' && i.node === node.id));
  return (<section className="agent a3">
    <header><i><Icon name="edit" /></i><div><b>Suggest changes</b><div className="muted small">Describe what to change in this node's result, optionally at a specific moment. The Remotion Agent revises the existing implementation and the live preview updates. Nothing is rendered until you press a Render button.</div></div></header>
    {canAcc && <AccSwitch on={acc} set={setAcc} />}
    <textarea rows={3} value={text} placeholder="e.g. Make the title bigger, move it to the top-left, and slow down the fade-out." onChange={(e) => setText(e.target.value)} />
    <label className="check"><input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} /> <Icon name="timer" /> At a specific time in this node</label>
    {timed && <div className="timed-box">
      <div className="row"><label className="inline grow">At / from<input value={from} placeholder="00:12.4" onChange={(e) => { setFollow(false); setFrom(e.target.value); }} /></label><button className="mini" title="Use the live preview's current time" onClick={() => grab(setFrom)}><Icon name="pin" /> now</button></div>
      <FollowSwitch on={follow} set={setFollow} />
      <div className="row"><label className="inline grow">Until <span className="muted small">(optional)</span><input value={to} placeholder="empty = one frame" onChange={(e) => setTo(e.target.value)} /></label><button className="mini" title="Use the live preview's current time" onClick={() => grab(setTo)}><Icon name="pin" /> now</button></div>
      <div className="muted small">{b != null && !bad ? 'A span: the change applies from the first time to the second.' : a != null ? 'Leave “Until” empty to target one single frame; fill it to target a span of frames.' : 'Leave “Until” empty for one single frame, or fill it for a span.'} Time counts from the start of this node: seek the Live preview, then press “now”. Formats: 12.4, 0:12.4 or 00:12.4.</div>
      <label className="check" title="Renders that exact frame (video + scene) and shows it to the agent. Only available for a single frame: leave Until empty."><input type="checkbox" checked={oneFrame && includeFrame} disabled={!oneFrame} onChange={(e) => setIncludeFrame(e.target.checked)} /> <span><Icon name="image" /> Include frame <span className="muted small">{oneFrame ? '(sends a picture of this frame to the agent)' : '(only for a single frame: fill “At / from”, leave “Until” empty)'}</span></span></label>
      {bad && <div className="err small">{a == null ? 'Enter a valid start time.' : 'The end must be a valid time after the start.'}</div>}
    </div>}
    {acc ? <button className="primary" disabled={!text.trim() || bad || adding} onClick={add}><Icon name="plus" /> Add to list{timed && !bad && a != null ? ` (${b != null ? `${showTime(a)}–${showTime(b)}` : `at ${showTime(a)}`})` : ''}</button>
      : <button className="primary" disabled={!text.trim() || bad} onClick={apply}>{timed && !bad && a != null ? `Apply changes ${b != null ? `at ${showTime(a)}–${showTime(b)}` : `to the frame at ${showTime(a)}`}` : 'Apply changes to live preview'}</button>}
    {showList && <FixListView pid={project.id} hook={hook} nodes={project.nodes} node={node.id} onFix={fixAll} />}
    {past.length > 0 && <><h4>Previous suggestions</h4><ul className="cards">{past.slice(0, 5).map((r) => (<li key={r.id}>
      <span className="grow small">{r.feedbackAt && <span className="pill" style={{ marginRight: 6 }}><Icon name="timer" /> {showTime(r.feedbackAt.start)}{r.feedbackAt.end ? `–${showTime(r.feedbackAt.end)}` : ''}</span>}{r.feedback}</span><button className={`chip ${r.status}`} onClick={() => openRun(r.id)}>{r.status}</button></li>))}</ul></>}
  </section>);
}

// Frame fix: a detector model looks at ONE rendered frame and writes its findings; the scene agent (with its own model) gets the
// frame + findings and fixes the scene code, so the fix holds for the whole node. Choices are remembered per browser.
const FRAME_MODELS = [['haiku', 'Haiku'], ['sonnet', 'Sonnet'], ['opus', 'Opus']];
const lsGet = (k, d) => { try { return localStorage.getItem(`sf.framefix.${k}`) ?? d; } catch { return d; } };
const useLs = (k, d) => { const [v, setV] = useState(() => lsGet(k, d)); return [v, (x) => { setV(x); try { localStorage.setItem(`sf.framefix.${k}`, x); } catch { /* private mode */ } }]; };
// global: the Video section's version (the frame is from the whole video and every node is fixed).
export function FrameFix({ node, mine, start, openRun, setMd, agents, spec, global }) {
  const [at, setAt] = useState(''); const [note, setNote] = useState(''); const [follow, setFollow] = useState(true);
  useFollowPreview(follow, setAt);
  const [detectModel, setDetectModel] = useLs('detectModel', 'sonnet'); const [detectEffort, setDetectEffort] = useLs('detectEffort', '');
  const [fixModel, setFixModel] = useLs('fixModel', 'opus'); const [fixEffort, setFixEffort] = useLs('fixEffort', '');
  const t = parseTime(at); // the fixer is never chosen: each node is fixed by its own engine's worker agent (Remotion / ThreeD / Manim), never the Visual Design Agent
  const past = global ? mine.filter((r) => r.kind === 'globalfix' && r.mode === 'framefix') : mine.filter((r) => r.kind === 'framefix');
  if (!agents.length) return null;
  const grab = () => { const s = previewSeconds(); if (s == null) { toast('Open the live preview first', 'Play or scrub the preview to the frame, then press “now”.', 'error'); return; } setAt(showTime(s)); };
  const go = () => start({ ...(global ? { kind: 'globalfix', mode: 'framefix' } : { kind: 'framefix', node: node.id, ...(spec || {}) }), seconds: t, detectModel, detectEffort: detectEffort || undefined, fixModel, fixEffort: fixEffort || undefined, note: note.trim() || undefined });
  const modelSel = (v, set) => <select value={v} onChange={(e) => set(e.target.value)}>{FRAME_MODELS.map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select>;
  return (<section className="agent">
    <header><i><Icon name="eye" /></i><div><b>Frame fix{global ? ' (whole video)' : ''}</b><div className="muted small">{global ? 'Pick a frame of the whole video. The detector model looks at it and writes down every visual problem. Then every node’s own agent (Remotion, ThreeD or Manim), on the fixer model, gets that frame and the findings and fixes the same problems wherever they occur in its own scene.' : 'Pick a frame. The detector model looks at it and writes down every visual problem. This node’s own agent (Remotion, ThreeD or Manim), on the fixer model, gets the same frame and those findings, and fixes the cause in the scene code, so the fix applies to the whole node and not just that frame.'}</div></div></header>
    <div className="row"><label className="inline grow">Frame at<input value={at} placeholder="00:12.4" onChange={(e) => { setFollow(false); setAt(e.target.value); }} /></label><button className="mini" title="Use the live preview's current time" onClick={grab}><Icon name="pin" /> now</button></div>
    <FollowSwitch on={follow} set={setFollow} />
    <div className="row"><span className="small grow"><Icon name="search" /> Detect with</span>{modelSel(detectModel, setDetectModel)}<EffortSelect value={detectEffort} onChange={setDetectEffort} /></div>
    <div className="row"><span className="small grow"><Icon name="edit" /> Fix with</span>{modelSel(fixModel, setFixModel)}<EffortSelect value={fixEffort} onChange={setFixEffort} /></div>
    <textarea rows={2} value={note} placeholder="Optional: what to look for, e.g. “the subtitle overlaps the logo”" onChange={(e) => setNote(e.target.value)} />
    {at.trim() && t == null && <div className="err small">Enter a valid time, e.g. 12.4, 0:12.4 or 00:12.4.</div>}
    <button className="primary" disabled={t == null} onClick={go}>{t == null ? 'Pick a frame first' : `Find and fix problems at ${showTime(t)}${global ? ' in every node' : ''}`}</button>
    {past.length > 0 && <><h4>Previous {global ? 'whole-video ' : ''}frame fixes</h4><ul className="cards">{past.slice(0, 5).map((r) => (<li key={r.id}>
      <span className="grow small"><span className="pill" style={{ marginRight: 6 }}><Icon name="timer" /> {showTime(r.frameAt)}</span>{r.detectModel} → {r.fixModel}{r.clean ? ' · no problems found' : ''}</span>
      {r.findings && <button className="mini" onClick={() => setMd({ title: `Frame review · ${showTime(r.frameAt)}`, file: r.findings })}>Findings</button>}
      <button className={`chip ${r.status}`} onClick={() => openRun(r.id)}>{r.status}</button></li>))}</ul></>}
  </section>);
}

// Save the node's current Remotion scene (not rendered) as a SceneClaw clip in Global, reusable in any project.
function SaveClip({ project, node, save, previewKey }) {
  const [has, setHas] = useState(false); const [name, setName] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  React.useEffect(() => { api.scene(project.id, node.id).then((r) => setHas(!!r.code)).catch(() => setHas(false)); }, [project.id, node.id, previewKey]);
  const go = async () => {
    setErr(''); setBusy(true);
    try { await save(); const c = await api.saveClip(project.id, node.id, name.trim() || nodeTitle(node)); setName(''); toast('Saved as SceneClaw clip', `“${c.name}” · ${c.durationSec}s — find it in Nodes → SceneClaw clip, or Files → Global.`); if (c.missing?.length) toast('Some files were not found', c.missing.join(', '), 'error'); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (<section className="agent">
    <header><i><Icon name="film" /></i><div><b>Save as SceneClaw clip</b><div className="muted small">Keeps this node’s Remotion scene (not rendered) in Global so any project can reuse it. Clips never run agents and render only with “Render video”.</div></div></header>
    <div className="row"><input className="grow" value={name} placeholder={nodeTitle(node)} onChange={(e) => setName(e.target.value)} />
      <button className="primary" disabled={!has || busy} title={has ? '' : 'Generate a scene with the agents first'} onClick={go}>{busy ? 'Saving…' : 'Save clip'}</button></div>
    {err && <div className="err">{err}</div>}
  </section>);
}

// Live preview of one Template node on its own (not part of the timeline). Saves the project first so the server sees the latest code.
function TemplatePreview({ project, node, save, previewKey, update, runs, openRun, agents, setMd }) {
  const [tick, setTick] = useState(0); const [open, setOpen] = useState(true); const [ready, setReady] = useState(false);
  // a node added a moment ago is not on the server yet: save first, then preview (otherwise the preview request answers 404)
  React.useEffect(() => { let alive = true; setReady(false); Promise.resolve(save()).catch(() => {}).then(() => alive && setReady(true)); return () => { alive = false; }; }, [node.id]);
  const gen = project.nodes.find((n) => n.id === node.data?.madeBy && n.type === 'templategen');
  // Suggest changes: the generator's agents revise THIS template's code; the result is written back into this same node (no new template).
  const start = async (sp) => {
    try {
      await save();
      const m = await runsApi.startAndWait(project.id, sp, openRun);
      if (m.status !== 'done') throw new Error(m.error || m.status);
      if (m.clean) { toast('No problems found', 'The detector found nothing to fix in that frame.'); return; }
      // the run's own copy of the template (outputs/templates/…) when it has one: the generator's scene may already belong to a later run
      const own = m.templateFile ? await fetch(mediaUrl(project.id, m.templateFile)).then((x) => (x.ok ? x.text() : null)).catch(() => null) : null;
      const code = own ?? (await api.scene(project.id, gen.id)).code; // no copy (older run) or not readable: the generator's current scene
      if (!code) throw new Error('The agents wrote no scene.');
      update({ code }); await save(); setTick((x) => x + 1); toast('Template changed', 'The same Template node was updated.');
    } catch (e) { toast('Could not change the template', e.message, 'error'); return false; }
  };
  const mine = runs.filter((r) => r.template === node.id);
  const spec = (o) => ({ kind: 'templategen', node: gen.id, template: node.id, feedback: o.feedback, ...(o.feedbackAt ? { feedbackAt: o.feedbackAt } : {}), ...(o.includeFrame ? { includeFrame: true } : {}), agents: o.ids, models: { ...o.models, ...(gen.data?.models || {}) }, efforts: { ...o.efforts, ...(gen.data?.efforts || {}) } });
  const has = node.data?.mode === 'code' ? !!node.data?.code?.trim() : !!node.data?.clipId;
  return (<>
  <section className="agent">
    <header><i><Icon name="play" /></i><div><b>Template preview</b><div className="muted small">{node.data?.static ? 'Shows this static template by itself (a still design, played for 2s).' : `Plays this template’s scene by itself (${node.data?.durationSec || 5}s for generated or pasted code, the clip’s own length for a clip).`}</div></div></header>
    {has ? (<>
      <div className="row"><button className="mini" onClick={() => setOpen((o) => !o)}>{open ? 'Hide preview' : 'Show preview'}</button>
        <button className="mini" onClick={async () => { await save(); setTick((x) => x + 1); }}>Save &amp; refresh</button></div>
      {open && !ready && <div className="muted small">Saving…</div>}
      {open && ready && <LivePreview projectId={project.id} templateId={node.id} refreshKey={`${previewKey}|${tick}`} />}
    </>) : <div className="muted small">Nothing to preview yet: pick a clip, paste code, or generate one.</div>}
  </section>
  {gen && has && <Feedback {...{ node, mine, start, openRun, agents, spec }} />}
  {gen && has && <FrameFix {...{ node, mine, start, openRun, setMd, agents: agents.filter((a) => a.producesScene && agentEngine(a) === 'remotion'), spec: { node: gen.id, template: node.id } }} />}
  {node.data?.madeBy && !gen && <div className="hint small">Suggest changes needs the Template Generator that made this template (it was deleted).</div>}
  </>);
}

// ThreeD Video node: what it is, and where the shared GLB pack is (the user's own models, one folder for every project).
function ThreeNote() {
  const [pack, setPack] = useState(null);
  React.useEffect(() => { fetch('/api/glbpack').then((r) => r.json()).then(setPack).catch(() => setPack(null)); }, []);
  return (<div className="muted small">ThreeD Video node. The ThreeD agent writes a react-three-fiber scene (GLB models, lights, camera moves, bloom) that is rendered frame by frame; your Media node, if any, only supplies the audio and the length. Regular Video nodes and the Remotion agent are not affected.
    {pack && <> <b>GLB pack:</b> {pack.models.length ? `${pack.models.length} model${pack.models.length > 1 ? 's' : ''}` : 'empty'} in <code>{pack.dir}</code> — put your .glb files there (sub-folders are fine); the agent sees them all. Models can also be attached to a node as Assets.</>}</div>);
}

// Manim must be installed on this computer: say so, with the fix, when it is not.
function ManimNote() {
  const [st, setSt] = useState(null);
  React.useEffect(() => { fetch('/api/manim/status').then((r) => r.json()).then(setSt).catch(() => setSt(null)); }, []);
  if (!st) return null;
  return st.available
    ? <div className="muted small">Manim node · {st.version}. The Manim agent writes a Python script, SceneClaw renders it to a video that plays in the timeline (your Media node, if any, only supplies the audio and the length).</div>
    : <div className="err small"><b>Manim is not installed on this computer.</b> {st.hint}</div>;
}
