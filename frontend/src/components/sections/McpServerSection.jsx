import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api.js';
import { toast } from '../../lib/notify.jsx';
import { copyText } from '../../lib/links.js';

const pretty = (o) => JSON.stringify(o, null, 2);
function CopyBtn({ text, label = 'Copy' }) {
  const [ok, setOk] = useState(false);
  return <button className="mini" onClick={async () => { if (!(await copyText(typeof text === 'function' ? text() : text))) return toast('Could not copy', 'Select the text and copy it by hand.', 'error'); setOk(true); setTimeout(() => setOk(false), 1200); }}>{ok ? 'Copied' : label}</button>;
}
const Sw = ({ checked, onChange, title, sub }) => (<label className="whx-sw"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{title}{sub && <small>{sub}</small>}</span></label>);

// MCP Server panel: on/off, how to connect (URL, token, ready-made commands), the tools it serves and the recent calls.
export default function McpServerSection({ project, node, update, selectNode }) {
  const d = node.data; const on = d.enabled !== false;
  const [tab, setTab] = useState('connect'); const [doc, setDoc] = useState(null); const [log, setLog] = useState([]); const [err, setErr] = useState(''); const [show, setShow] = useState(false); const [cfg, setCfg] = useState(null);
  // the doc is built by the server from the editor's CURRENT nodes (unsaved edits included)
  const payload = useMemo(() => {
    const ids = new Set(project.edges.filter((e) => e.target === node.id && !e.sourceHandle).map((e) => e.source));
    return { nodes: [{ id: node.id, type: node.type, position: node.position, data: { title: d.title, enabled: d.enabled, instructions: d.instructions } }, ...project.nodes.filter((n) => ids.has(n.id)).map((n) => ({ id: n.id, type: n.type, position: n.position, data: n.data }))], edges: project.edges.filter((e) => e.target === node.id) };
  }, [project.nodes, project.edges, node.id, node.type, node.position, d.title, d.enabled, d.instructions]);
  const sig = JSON.stringify(payload);
  const load = () => api.mcpDoc(project.id, node.id, payload).then((r) => { if (r.error) throw new Error(r.error); setDoc(r.doc); setLog(r.log || []); setErr(''); }).catch((e) => setErr(e.message));
  useEffect(() => { const h = setTimeout(load, 300); return () => clearTimeout(h); }, [sig, project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab !== 'activity') return undefined; const t = setInterval(load, 3000); return () => clearInterval(t); }, [tab, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.webhookConfig().then(setCfg).catch(() => {}); }, []);
  const remote = cfg && !['127.0.0.1', 'localhost', '::1'].includes(cfg.host);
  const saveCfg = async () => { try { setCfg({ ...(await api.saveWebhookConfig({ host: cfg.host, port: cfg.port })), defaults: cfg.defaults }); load(); } catch (e) { setErr(e.message); } };

  return (<div className="whx">
    <div className="whx-url"><span className={`whx-post ${on ? '' : 'off'}`} style={on ? undefined : { background: '#4a5266', color: '#cbd0dd' }}>{on ? 'MCP · serving' : 'MCP · off'}</span>
      <code className="grow ellipsis" title={doc?.url}>{doc ? doc.url : 'loading…'}</code>{doc && <CopyBtn text={doc.url} />}</div>
    {err && <div className="whx-bad">{err}</div>}
    {remote && <div className="whx-warn">The listener is reachable from other machines: anyone with the token can use this project’s tools.</div>}
    <Sw checked={on} onChange={(v) => update({ enabled: v })} title="Serve this project over MCP" sub="On from the moment the node exists. Off: clients get a 503." />
    <div className="whx-tabs">{[['connect', 'Connect'], ['tools', `Tools${doc ? ` · ${doc.tools.length}` : ''}`], ['activity', 'Activity']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>

    {tab === 'connect' && <div className="whx-pane">
      <div className="whx-h">Claude Code</div>
      {doc && <div className="whx-code-box"><div className="whx-code-h"><span className="muted small">Run once in a terminal</span><CopyBtn text={doc.claudeCode} /></div><pre className="whx-pre">{doc.claudeCode}</pre></div>}
      <div className="whx-h">Any MCP client (JSON config)</div>
      {doc && <div className="whx-code-box"><div className="whx-code-h"><span className="muted small">Streamable HTTP</span><CopyBtn text={() => pretty(doc.json)} /></div><pre className="whx-pre">{pretty(doc.json)}</pre></div>}
      <div className="whx-h">Authentication</div>
      <div className="whx-token"><code className="grow ellipsis">{doc ? (show ? doc.token : '•'.repeat(32)) : '…'}</code>
        <button className="mini" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>{doc && <CopyBtn text={doc.token} />}
        <button className="mini" title="Invalidates the old token" onClick={async () => { if (confirm('Generate a new token? Clients using the old one stop working.')) { try { await api.mcpToken(project.id, node.id); load(); } catch (e) { toast('Could not make a new token', e.message, 'error'); } } }}>New</button></div>
      <label><span>Instructions for the AI <span className="muted">(sent when a client connects)</span></span><textarea rows={2} value={d.instructions || ''} placeholder="e.g. This project makes product videos. Render only after the preview looks right." onChange={(e) => update({ instructions: e.target.value })} /></label>
      {cfg && <><div className="whx-h">Listener</div>
        <div className="whx-listen"><input value={cfg.host} onChange={(e) => setCfg({ ...cfg, host: e.target.value })} title="127.0.0.1 = this computer only" /><input type="number" value={cfg.port} onChange={(e) => setCfg({ ...cfg, port: e.target.value })} /><button className="mini" onClick={saveCfg}>Apply</button></div>
        <div className="muted small">Shared with Incoming Webhooks. <code>127.0.0.1</code> = this computer only; use <code>0.0.0.0</code> to accept your network (the token is then the only protection: prefer a tunnel or reverse proxy with HTTPS).</div></>}
    </div>}

    {tab === 'tools' && <div className="whx-pane">
      {doc?.problems?.map((p, i) => <div className="whx-warn" key={i}>{p}</div>)}
      {doc && doc.tools.length === 0 && <div className="whx-info">No tools yet. Hover the dot at the bottom of the node and pick <b>MCP Tool</b>: it is the only thing this node takes.</div>}
      {doc?.tools.map((t) => { const props = Object.entries(t.inputSchema.properties || {}); return (
        <div className="whx-fld" key={t.id} style={{ cursor: 'pointer' }} onClick={() => selectNode?.(t.id)}>
          <div className="whx-fld-h"><code className="whx-path">{t.name}</code><span className="grow" /><span className="muted small">{props.length ? `${props.length} parameter${props.length > 1 ? 's' : ''}` : 'no parameters'}</span></div>
          <div className="small" style={{ color: '#c9cede' }}>{t.description}</div>
          {props.length > 0 && <div className="whx-chips">{props.map(([k, v]) => <code key={k} className="whx-chip">{k}: {v.enum ? v.enum.join(' | ') : t.wiredTo?.[k]?.valueKind === 'file' ? 'file' : v.type || 'string | string[]'}{(t.inputSchema.required || []).includes(k) ? '' : '?'}</code>)}</div>}
        </div>); })}
      {doc?.upload && <div className="whx-fld"><div className="whx-fld-h"><code className="whx-path">{doc.upload.name}</code><span className="grow" /><span className="muted small">built in</span></div>
        <div className="small muted">Added automatically because a tool takes a new file: the AI gets a one-time upload link, sends the file with curl, and passes the reference to the tool, so the file never goes through its context.</div></div>}
    </div>}

    {tab === 'activity' && <div className="whx-pane">
      {log.length === 0 ? <div className="muted small">No calls yet. Connect a client, or use “Try it” on an MCP Tool.</div> : <div className="whx-table">{log.map((l, i) => (
        <div className="whx-row" key={i}><div className="whx-row-h"><span className={`whx-code ${l.ok ? 'ok' : ''}`}>{l.ok ? 'ok' : 'fail'}</span><code className="whx-path">{l.tool}</code><span className="grow" /><span className="muted small">{l.from === 'editor' ? 'editor · ' : ''}{l.ms} ms · {new Date(l.ts).toLocaleTimeString()}</span></div>
          <div className="whx-row-d">{Object.keys(l.args || {}).length > 0 && <code className="small ellipsis">{JSON.stringify(l.args)}</code>}<span>{l.ok ? l.result : l.error}</span></div></div>))}</div>}
    </div>}
  </div>);
}
