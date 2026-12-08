import React from 'react';
import { useAgents } from '../../lib/hooks.js';
import { agentEngine, nodeEngine, parentOf } from '../../lib/graph.js';

// "Send to agents" checklist shared by every attachment node (prompt, context, examples, assets, skill, music, sound pack).
// data.agents: explicit list of agent ids; missing/empty = every agent. data.isolated: true = no agent at all ("Out of agentic context", handy to test without a node).
// isolated only concerns agents: a Background Track / Sound Pack must still play in the preview and render (the composition reads it with no agent id, which ignores routing).
export default function AgentTargets({ project, node, update }) {
  // The Manim agent is only offered when a Manim node can receive this: attached to a Manim node, or (shared / transition) a Manim node exists in the project. Never for a plain video node.
  const parent = project ? parentOf(project.nodes, project.edges, node.id) : null;
  // Same for the ThreeD agent. A plain Remotion scene agent is not offered for a Manim / ThreeD node (it never runs there).
  const onVideo = parent && (parent.type === 'video' || parent.type === 'scene');
  const agents = useAgents().filter((a) => (agentEngine(a) === 'remotion' ? !(a.producesScene && onVideo && nodeEngine(parent) !== 'remotion') : onVideo ? nodeEngine(parent) === agentEngine(a) : !!project?.nodes?.some((n) => nodeEngine(n) === agentEngine(a)))); const isolated = !!node.data.isolated; const sel = node.data.agents?.length ? node.data.agents : null; const all = !isolated && !sel;
  const set = (ids) => update(ids.length === 0 ? { isolated: true, agents: undefined } : { isolated: undefined, agents: ids.length < agents.length ? ids : undefined }); // nothing left on = isolated
  const toggle = (id) => { const cur = isolated ? [] : sel || agents.map((a) => a.id); set(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]); };
  const audio = node.type === 'music' || node.type === 'sfx';
  // A Media or Transcript node under a Video node IS that node's source / transcript (syncLinks): every agent of the node gets it whatever the routing, so offer no checklist.
  if ((node.type === 'media' || node.type === 'transcript') && (parent?.type === 'video' || parent?.type === 'scene')) return <div className="muted small">This {node.type === 'media' ? 'media file is the video node’s own source' : 'transcript is the video node’s own transcript'}, so every agent working on that node uses it. Routing to agents does not apply here.</div>;
  return (<>
    <div className="muted small">{audio ? 'Which agents are told about this. The audio still plays in the video whatever you pick.' : 'Which agents receive this. Unchecked agents never see it.'}</div>
    <div className="col" style={{ display: 'grid', gap: 4, marginTop: 6 }}>
      <label className={`skill-row ${all ? 'on' : ''}`}><input type="checkbox" checked={all} onChange={() => (all ? update({ isolated: true, agents: undefined }) : update({ isolated: undefined, agents: undefined }))} /><span className="grow"><b>All agents</b> <span className="muted small">(default)</span></span></label>
      {agents.map((a) => { const on = !isolated && (all || sel.includes(a.id)); return (
        <label key={a.id} className={`skill-row ${!all && on ? 'on' : ''}`} title={a.description}>
          <input type="checkbox" checked={on} onChange={() => toggle(a.id)} /><span className="grow">{a.name}<span className="muted small"> · {a.description.slice(0, 48)}{a.description.length > 48 ? '…' : ''}</span></span></label>); })}
    </div>
    {isolated && <div className="hint">⚠ This node is out of agentic context: it reaches no agent, so it has no effect{audio ? ' on what the agents write (the audio still plays)' : ''}. Turn any agent back on to use it again.</div>}
    {!isolated && !all && sel.length > 0 && !agents.some((a) => sel.includes(a.id)) && <div className="hint">None of the selected agents is enabled, so nobody receives this.</div>}
  </>);
}
