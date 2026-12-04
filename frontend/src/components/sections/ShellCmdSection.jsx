import React, { useState } from 'react';
import Icon from '../Icon.jsx';

const SRC = { finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish' };

// Run Shell Command: one shell command, typed here or wired into the node's "command" port (the wired text wins when it is not empty).
export default function ShellCmdSection({ project, node, update, runs, startRun, openRun }) {
  const [err, setErr] = useState('');
  const wire = project.edges.find((e) => e.target === node.id && e.targetHandle === 'in:cmd' && (e.sourceHandle === 'give' || e.sourceHandle === 'value')); // a sub-node's give, or a Variable's (its port id is "value")
  const sup = wire && project.nodes.find((n) => n.id === wire.source);
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  const last = (runs || []).find((r) => r.node === node.id && r.kind === 'shellcmd'); const busy = last?.status === 'running';
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'shellcmd', node: node.id }); } catch (e) { setErr(e.message); } };
  const empty = !(node.data.command || '').trim() && !sup;
  return (<>
    <div className="muted small">Runs through the system shell (so pipes, <code>&amp;&amp;</code>, variables and globs work), in this project's folder. Exit code 0 fires <b>On Finish</b>; anything else fires <b>On Fail</b>.</div>
    <label className="small muted">Command</label>
    <textarea rows={6} spellCheck={false} value={node.data.command || ''} placeholder={'echo "hello"'} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5, width: '100%', resize: 'vertical' }} onChange={(e) => update({ command: e.target.value })} />
    {sup && <div className="whx-info"><Icon name="inbox" /> The <b>command</b> port is wired to <b>{sup.data?.title || sup.type}</b>: its text is run instead of the one above (when it is empty, the one above is used).</div>}
    {sup && <div className="whx-warn">⚠ <b>Warning:</b> the command port is wired to <b>{sup.data?.title || sup.type}</b>. Whatever text that node holds is run as a shell command on this computer, with your user's rights and without asking. If an Incoming Webhook, an MCP call, a transcript or a web capture can change that node, anyone who can send to it can run commands here.</div>}
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>
      {incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.type === 'finish' ? `Finish → ${x.e.sourceHandle === 'render' ? 'Render' : 'Preview'}` : `${x.src.data?.title || x.src.type} (${SRC[x.e.sourceHandle] || 'trigger'})`}</b>)}</>
        : <>Nothing triggers this yet. Wire another tool's <b>On Finish</b> / <b>On Fail</b> to this node's <b>trigger</b>, or use Run now.</>}
    </div>
    <button className="primary" disabled={busy || empty} onClick={go}><Icon name="play" /> {busy ? 'Running…' : 'Run now'}</button>
    {err && <div className="whx-bad">{err}</div>}
    {last && <div className="muted small">Last run: <b>{last.status}</b>{last.error ? ` — ${last.error}` : ''} {openRun && <button className="mini" onClick={() => openRun(last.id)}>Open log</button>}</div>}
  </>);
}
