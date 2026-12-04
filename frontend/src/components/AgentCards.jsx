import React, { createContext, useContext, useState } from 'react';
import Icon from './Icon.jsx';
import { createPortal } from 'react-dom';
import { api, mediaUrl } from '../lib/api.js';
import { useAgents, useModel, useEffort, storedEfforts } from '../lib/hooks.js';
import EffortSelect from './EffortSelect.jsx';
import { MdModal } from './Markdown.jsx';
import { nodeTitle, agentsForNode } from '../lib/graph.js';

// Agents of one node. They live in a window opened from the agent button on the node itself (canvas).
// App provides { openId, setOpenId, runs, startRun(nodeId, spec), openRun, openRunId }.
export const AgentsCtx = createContext({ projectId: null, openId: null, setOpenId() {}, runs: [], startRun() {}, openRun() {}, openRunId: null });

const COLORS = ['#a78bfa', '#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#fb923c'];
const Robot = ({ size = 18 }) => (<svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
  <rect x="2.5" y="5" width="11" height="8" rx="2.2" /><path d="M8 5V2.8" /><circle cx="8" cy="2.2" r="0.9" fill="currentColor" /><circle cx="5.8" cy="9" r="1" fill="currentColor" stroke="none" /><circle cx="10.2" cy="9" r="1" fill="currentColor" stroke="none" /><path d="M1.2 8.5v1.6M14.8 8.5v1.6" /></svg>);

// One agent: icon + name + description. Click it and its buttons appear underneath.
export function AgentRow({ n, agent, node, mine, start, openRun, openRunId, view, open, onToggle }) {
  const [model, setModel] = useModel(agent); const [effort, setEffort] = useEffort(agent);
  const runsHere = mine.filter((r) => r.kind === 'agent' && r.agent === agent.id);
  const last = runsHere[0]; const busy = last?.status === 'running';
  const color = COLORS[(n - 1) % COLORS.length];
  const state = busy ? 'run' : last?.status === 'done' ? 'ok' : last?.status === 'failed' ? 'bad' : '';
  return (<div className={`agent-row ${open ? 'open' : ''}`} style={{ '--ac': color }}>
    <button className="agent-row-head" onClick={onToggle} aria-expanded={open}>
      <span className="agent-avatar"><Robot /></span>
      <span className="agent-info"><b>{agent.name}</b><span className="agent-desc">{agent.description}</span></span>
      {state && <span className={`dot ${state}`} title={busy ? 'running' : last.status} />}
      <span className="chev">{open ? '▾' : '▸'}</span>
    </button>
    {open && <div className="agent-row-body">
      <div className="row">
        <select value={model} onChange={(e) => setModel(e.target.value)} title="Model">{agent.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <EffortSelect value={effort} onChange={setEffort} />
        <button className="primary grow" disabled={busy} onClick={() => start({ kind: 'agent', agent: agent.id, model, effort: effort || undefined, node: node.id })}>{busy ? 'Running…' : `Generate preview`}</button>
      </div>
      {runsHere.length > 0 && <ul className="cards">{runsHere.slice(0, 3).map((r) => (<li key={r.id}>
        <span className="grow muted small">{new Date(r.startedAt).toLocaleTimeString()} · {r.model}{r.costUsd != null ? ` · $${r.costUsd.toFixed(2)}` : ''}{r.tokens ? ` · ${Math.round(((r.tokens.input || 0) + (r.tokens.cacheWrite || 0) + (r.tokens.cacheRead || 0)) / 1000)}K in / ${Math.round((r.tokens.output || 0) / 100) / 10}K out` : ''}</span>
        {r.output && /\.md$/i.test(r.output) && <button className="mini" title="Read this result as rendered Markdown" onClick={() => view(r)}><Icon name="file" /> view</button>}
        <button className={`chip ${r.status} ${openRunId === r.id ? 'on' : ''}`} onClick={() => openRun(r.id)}>{r.status}</button></li>))}</ul>}
    </div>}
  </div>);
}


export function AgentsWindow({ node }) {
  const agents = agentsForNode(useAgents(), node); const { projectId, runs, startRun, openRun, openRunId, setOpenId } = useContext(AgentsCtx); const [md, setMd] = useState(null); const [err, setErr] = useState(''); const [open, setOpen] = useState(null);
  const mine = runs.filter((r) => r.node === node.id);
  const start = async (spec) => { setErr(''); try { await startRun(node.id, spec); } catch (e) { setErr(e.message); } };
  const models = () => Object.fromEntries(agents.map((a) => [a.id, localStorage.getItem(`sf.model.${a.id}`) || a.defaultModel]));
  return (<div className="agents-win nodrag nopan nowheel" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
    <div className="agents-win-head"><span><b>Agents</b><span className="muted small"> · {nodeTitle(node)}</span></span><button className="ghost mini" onClick={() => setOpenId(null)} title="Close"><Icon name="x" /></button></div>
    <div className="agents-win-body">
      {!agents.length && <div className="muted small">No agent is enabled. Turn some on in Settings → Agents.</div>}
      {agents.map((a, i) => <AgentRow key={a.id} n={i + 1} agent={a} node={node} mine={mine} start={start} openRun={openRun} openRunId={openRunId} open={open === a.id} onToggle={() => setOpen(open === a.id ? null : a.id)}
        view={(r) => setMd({ file: r.output, title: `${a.name} · ${nodeTitle(node)}` })} />)}
      {err && <div className="err">{err}</div>}
    </div>
    {agents.length > 0 && <div className="agents-win-foot"><button className="primary wide" style={{ margin: 0 }} onClick={() => start({ kind: 'pipeline', scope: node.id, agents: agents.map((a) => a.id), skipUnchanged: true, render: 'none', models: models(), efforts: storedEfforts(agents) }) /* skips agents whose inputs did not change; the per-agent button always runs */}>Generate preview with all agents</button></div>}
    {md && createPortal(<MdModal title={md.title} url={mediaUrl(projectId, md.file)} filename={md.file.split('/').pop()} onClose={() => setMd(null)} />, document.body)}
  </div>);
}
