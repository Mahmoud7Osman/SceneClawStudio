import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import EffortSelect from '../EffortSelect.jsx';
import { api } from '../../lib/api.js';
import { OPT_PREFIX } from '../../lib/graph.js';

// The Agent node: a general Claude agent.
//   bottom  Skill node(s) = its instructions and everything it needs (its system prompt, not the task); no Prompt node
//   left    Task (a text Variable) · Model (haiku / sonnet / opus) · Effort
//   right   its answer, delivered into a text Variable
// The final system prompt is shown (open) in the run terminal every time it runs.
const TOOLS = [['Read', 'Read files', 'Reads files in the project folder (and your Files)'], ['Glob', 'Find files', 'Finds files by name pattern'], ['Grep', 'Search in files', 'Searches inside files'],
  ['WebSearch', 'Web search', 'Searches the web'], ['WebFetch', 'Open web pages', 'Fetches and reads a web page'],
  ['Write', 'Write files', 'Creates or overwrites files in the project folder'], ['Edit', 'Edit files', 'Changes existing files'], ['Bash', 'Run shell commands', 'Runs commands in the project folder: powerful, switch on only when needed']];
const wired = (project, node, key) => project.edges.some((e) => e.target === node.id && e.targetHandle === `${OPT_PREFIX}${key}`);
export default function AgentNodeSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {}; const [info, setInfo] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { api.toolbox().then((l) => setInfo(l.find((t) => t.id === 'agentnode'))).catch(() => {}); }, []);
  const models = info?.models || [{ id: 'haiku', label: 'Haiku (fast)' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }];
  const model = models.some((x) => x.id === d.model) ? d.model : info?.defaultModel || 'sonnet';
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'agentnode'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const taskWired = wired(project, node, 'task'); const task = d.task || '';
  const atts = project.edges.filter((e) => e.target === node.id && !e.targetHandle).map((e) => project.nodes.find((n) => n.id === e.source)).filter(Boolean);
  const skills = atts.filter((n) => n.type === 'skill').length;
  const outs = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'output').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const tools = Array.isArray(d.tools) ? d.tools : ['Read'];
  const flip = (t) => update({ tools: tools.includes(t) ? tools.filter((x) => x !== t) : [...tools, t] });
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'agentnode', node: node.id, model, effort: d.effort || undefined }); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="field"><label>Name</label>
      <input value={d.title ?? ''} maxLength={60} placeholder="Agent" onChange={(e) => update({ title: e.target.value })} onBlur={(e) => { if (!e.target.value.trim()) update({ title: 'Agent' }); }} title="Shown on the node in the canvas" /></div>
    <div className="muted small">Hover the dot at the bottom of the node to attach a <b>Skill</b> node: the skill is the Agent's instructions and everything it needs (not the task). Wire a text Variable to <b>Task</b> on the left for the job it does. Model and Effort can also be wired.</div>
    <div className={skills ? 'whx-info' : 'whx-warn'}>{skills ? <>{skills} Skill node{skills === 1 ? '' : 's'} attached (the instructions)</> : <>No Skill node attached: the Agent has no instructions, only the task.</>}</div>
    <div className="field"><label><span>Task</span></label>
      <textarea rows={4} value={task} readOnly={taskWired} placeholder={taskWired ? 'Comes from the Variable wired to its Task input.' : 'What the Agent should do (or wire a text Variable to Task)…'} onChange={(e) => update({ task: e.target.value })} /></div>
    <div className="row">
      <select value={model} disabled={wired(project, node, 'model')} onChange={(e) => update({ model: e.target.value })} title="Model (choice 1)">{models.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      <EffortSelect value={d.effort} disabled={wired(project, node, 'effort')} onChange={(v) => update({ effort: v })} />
      <button className="primary grow" disabled={live || !task.trim()} onClick={go}>{live ? 'Working…' : <><Icon name="bot" /> Run the Agent</>}</button>
    </div>
    <div className="grp"><div className="grp-t">Tools it may use</div>
      {TOOLS.map(([k, label, hint]) => (<label key={k} className="check" title={hint}><input type="checkbox" checked={tools.includes(k)} onChange={() => flip(k)} /> <span className="tool-n">{label}<small>{k}</small></span></label>))}
      {(tools.includes('Bash') || tools.includes('Write') || tools.includes('Edit')) && <div className="whx-warn">This Agent can change files{tools.includes('Bash') ? ' and run commands' : ''} in the project folder.</div>}
      {!tools.length && <div className="muted small">No tools: it can only answer from its instructions and the task.</div>}</div>
    <div className="muted small">Every run prints the <b>final system prompt</b> (base + skill) in the run terminal, and in the backend console.</div>
    <div className="field"><label><span>Last answer</span></label><textarea rows={8} readOnly value={d.result || ''} placeholder="Not run yet." /></div>
    <div className="muted small">{outs.length ? <>Delivered to: {outs.map((n) => n.data?.title || n.id).join(', ')}.</> : <>Nothing is wired to the <b>output</b> yet: the first answer makes a Variable node for it.</>}</div>
    {err && <div className="err">{err}</div>}
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Agent · {last.status}</a></div>}
  </>);
}
