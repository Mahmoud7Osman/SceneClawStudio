import React from 'react';
import { useAgents } from '../../lib/hooks.js';

// "Send to agents" checklist shared by every attachment node (prompt, context, examples, assets, skill, music, sound pack).
// data.agents: explicit list of agent ids; missing/empty = every agent.
export default function AgentTargets({ node, update }) {
  const agents = useAgents(); const sel = node.data.agents?.length ? node.data.agents : null; const all = !sel;
  const set = (ids) => update({ agents: ids.length && ids.length < agents.length ? ids : undefined });
  const toggle = (id) => { const cur = sel || agents.map((a) => a.id); set(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]); };
  const audio = node.type === 'music' || node.type === 'sfx';
  return (<>
    <div className="muted small">{audio ? 'Which agents are told about this. The audio still plays in the video whatever you pick.' : 'Which agents receive this. Unchecked agents never see it.'}</div>
    <div className="col" style={{ display: 'grid', gap: 4, marginTop: 6 }}>
      <label className={`skill-row ${all ? 'on' : ''}`}><input type="checkbox" checked={all} onChange={() => update({ agents: undefined })} /><span className="grow"><b>All agents</b> <span className="muted small">(default)</span></span></label>
      {agents.map((a) => { const on = all || sel.includes(a.id); return (
        <label key={a.id} className={`skill-row ${!all && on ? 'on' : ''}`} title={a.description}>
          <input type="checkbox" checked={on} onChange={() => toggle(a.id)} /><span className="grow">{a.name}<span className="muted small"> · {a.description.slice(0, 48)}{a.description.length > 48 ? '…' : ''}</span></span></label>); })}
    </div>
    {!all && sel.length > 0 && !agents.some((a) => sel.includes(a.id)) && <div className="hint">None of the selected agents is enabled, so nobody receives this.</div>}
  </>);
}
