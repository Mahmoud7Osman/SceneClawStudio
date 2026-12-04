import React, { useContext } from 'react';
import { AgentsCtx, AgentsWindow } from './AgentCards.jsx';

const Robot = () => (<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
  <rect x="2.5" y="5" width="11" height="8" rx="2.2" /><path d="M8 5V2.8" /><circle cx="8" cy="2.2" r="0.9" fill="currentColor" /><circle cx="5.8" cy="9" r="1" fill="currentColor" stroke="none" /><circle cx="10.2" cy="9" r="1" fill="currentColor" stroke="none" /><path d="M1.2 8.5v1.6M14.8 8.5v1.6" /></svg>);

// The agent button on a video / transition node. Click: an agents window opens above the node (same cards the sidebar used to show).
export default function AgentsButton({ id, type, data }) {
  const { openId, setOpenId, runs } = useContext(AgentsCtx);
  if (data?.clipId) return null; // SceneClaw clips never invoke agents
  const open = openId === id; const running = runs.some((r) => r.node === id && r.kind === 'agent' && r.status === 'running');
  return (<>
    <button className={`agent-btn nodrag nopan ${open ? 'on' : ''} ${running ? 'busy' : ''}`} title="Agents for this node" aria-expanded={open}
      onClick={(e) => { e.stopPropagation(); setOpenId(open ? null : id); }}><Robot /></button>
    {open && <AgentsWindow node={{ id, type, data }} />}
  </>);
}
