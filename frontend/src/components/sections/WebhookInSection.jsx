import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { api } from '../../lib/api.js';
import { copyText } from '../../lib/links.js';
import { toast } from '../../lib/notify.jsx';

const rid = () => Math.random().toString(36).slice(2, 8);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const pretty = (o) => JSON.stringify(o, null, 2);
const KEYS = ['fields', 'endpoint', 'docs', 'test'];

function CopyBtn({ text, label = 'Copy' }) {
  const [ok, setOk] = useState(false);
  return <button className="mini" onClick={async () => { if (!(await copyText(typeof text === 'function' ? text() : text))) return toast('Could not copy', 'Select the text and copy it by hand.', 'error'); setOk(true); setTimeout(() => setOk(false), 1200); }}>{ok ? 'Copied' : label}</button>;
}
const Chips = ({ items, max = 40 }) => <span className="whx-chips">{items.slice(0, max).map((t) => <code key={t} className="whx-chip">{t}</code>)}{items.length > max && <span className="muted small"> +{items.length - max} more</span>}</span>;
const KIND = { text: 'text', file: 'file', pick: 'existing file', enum: 'choice', boolean: 'true/false', number: 'number' };
// what the sender must put at the path, in words (for the Reference table and the field card)
export const kindText = (o) => (o.valueKind === 'file' ? 'string · base64 file' : o.valueKind === 'pick' ? (o.list ? 'string | string[] · enum (existing files)' : 'string · enum (existing file)') : o.valueKind === 'enum' ? (o.allowedValues ? 'string · enum' : 'string') : o.valueKind === 'boolean' ? 'boolean' : o.valueKind === 'number' ? 'number' : 'string');

// ---- Fields: one card per output of the node
function Field({ o, x, open, onToggle, set, del }) {
  const files = x?.valueKind === 'file'; const pick = x?.valueKind === 'pick'; const opt = !!x?.target?.option; const wired = !!x?.wired;
  const req = x ? x.required : o.required !== false;
  return (
    <div className={`whx-card ${open ? 'open' : ''}`}>
      <div className="whx-card-h" onClick={onToggle}>
        <span className={`whx-dot ${wired ? 'on' : ''}`} title={wired ? 'Wired to a sub-node' : 'Not wired yet'} />
        <div className="whx-card-t"><b>{o.name || 'unnamed'}</b><code>{o.path || 'no JSON path'}</code></div>
        <span className="whx-target">{wired ? <>→ {x.target.label} · {KIND[x.valueKind] || 'text'}</> : 'not wired'}</span>
        <button className="ghost mini" title="Remove this field" onClick={(e) => { e.stopPropagation(); del(); }}><Icon name="trash" /></button>
        <span className="whx-chev"><Icon name="chevron" /></span>
      </div>
      {open && <div className="whx-card-b">
        <div className="whx-2">
          <label>Name<input value={o.name || ''} placeholder="e.g. prompt" onChange={(e) => set({ name: e.target.value })} /></label>
          <label>Where in the JSON<input value={o.path || ''} placeholder="data.prompt  or  items[0].text" spellCheck={false} onChange={(e) => set({ path: e.target.value })} /></label>
        </div>
        <label><span>Description <span className="muted">(shown in the API docs)</span></span>
          <textarea rows={2} value={o.description || ''} placeholder="What should the sender put here?" onChange={(e) => set({ description: e.target.value })} /></label>
        {!wired && <div className="whx-warn">Drag this field’s dot on the node (right side) to a sub-node’s <b>input</b>, or to an option dot (left side) of a ToolBox node such as VoiceBox → Voice.</div>}
        {wired && x.canPick && <div className="seg"><button className={o.valueMode === 'pick' ? '' : 'on'} onClick={() => set({ valueMode: 'upload' })}>Sender uploads a file</button><button className={o.valueMode === 'pick' ? 'on' : ''} onClick={() => set({ valueMode: 'pick' })}>Sender picks an existing file</button></div>}
        {wired && opt && <div className="whx-info">Sets the <b>{x.target.label}</b> option{x.allowedValues ? <> · one of <Chips items={x.allowedValues} /></> : x.valueKind === 'boolean' ? <> · <Chips items={['true', 'false']} /></> : x.valueKind === 'number' ? ' · a number' : ' · a string'}. Not sent = the node keeps its current setting.</div>}
        {wired && pick && <div className="whx-info">The sender names a file that already exists (Files tab or the Global library){x.list ? ', or a list of them' : ''}. Today: {x.allowedValues?.length ? <Chips items={x.allowedValues} /> : <span className="muted">no files yet</span>}<div className="muted small">The list in the API docs is always the current one.</div></div>}
        {wired && !opt && !pick && <div className="whx-info">Delivers {files ? <>a file into <b>{x.target.label}</b></> : <>a string into <b>{x.target.label}</b></>}{files && <> · accepts <Chips items={x.allowedTypes} /></>}</div>}
        {x?.note && wired && <div className="whx-warn">{x.note}</div>}
        {pick && x.target && ['examples', 'assets', 'skill'].includes(x.target.type) && <label className="whx-sw"><input type="checkbox" checked={o.listMode === 'append'} onChange={(e) => set({ listMode: e.target.checked ? 'append' : 'replace' })} /><span>Add to the files already in that node<small>Off: every request replaces them</small></span></label>}
        {files && <div className="whx-type">
          <div className="seg"><button className={o.typeMode === 'fixed' ? '' : 'on'} onClick={() => set({ typeMode: 'path' })}>Sender states the type</button><button className={o.typeMode === 'fixed' ? 'on' : ''} onClick={() => set({ typeMode: 'fixed' })}>Always the same type</button></div>
          {o.typeMode === 'fixed'
            ? <div className="whx-pills">{x.allowedTypes.map((t) => <button key={t} className={`whx-pill ${o.fixedType === t ? 'on' : ''}`} onClick={() => set({ fixedType: t })}>{t}</button>)}</div>
            : <label>JSON key that holds the type<input value={o.typePath || ''} placeholder="e.g. types.logo" spellCheck={false} onChange={(e) => set({ typePath: e.target.value })} /></label>}
          {x.target && ['examples', 'assets', 'skill'].includes(x.target.type) && <label className="whx-sw"><input type="checkbox" checked={o.listMode === 'append'} onChange={(e) => set({ listMode: e.target.checked ? 'append' : 'replace' })} /><span>Add to the files already in that node<small>Off: every request replaces them</small></span></label>}
        </div>}
        <label className="whx-sw"><input type="checkbox" checked={req} onChange={(e) => set({ required: e.target.checked })} /><span>Required<small>{req ? 'Requests without it are rejected (422)' : 'Optional: when it is not sent, the node keeps its current value'}</small></span></label>
        {x?.problem && wired && <div className="whx-bad">{x.problem}</div>}
      </div>}
    </div>);
}

// ---- API docs: a Swagger-style reference rendered from the generated doc
function Reference({ doc }) {
  const rows = []; // one row per field (and one per "type" key the sender must include)
  for (const o of doc.outputs.filter((x) => x.wired && x.path)) {
    const auto = o.valueKind === 'file' ? 'File content as base64 (a data: URI is fine).' : o.valueKind === 'pick' ? `Name of an existing file for ${o.target.label}${o.list ? ' (or a list of names)' : ''}.` : o.target?.option ? `Sets ${o.target.label}.` : 'Text.';
    rows.push({ key: o.id, path: o.path, kind: kindText(o), required: o.required, desc: o.description ? `${o.description} — ${auto}` : auto, fixed: o.fixedType, name: o.name, allowed: o.allowedValues || (o.valueKind === 'boolean' ? ['true', 'false'] : null), note: o.note, keep: !o.required && (o.target?.option || o.valueKind === 'pick') });
    if (o.typePath) rows.push({ key: `${o.id}-t`, path: o.typePath, kind: 'string · enum', required: o.required, desc: `File type of “${o.path}”.`, allowed: o.allowedTypes, name: `${o.name} type` });
  }
  return (<div className="whx-ref">
    <div className="whx-op"><span className="whx-post">POST</span><code className="grow ellipsis" title={doc.url}>{new URL(doc.url).pathname}</code><span className="whx-lock" title="Authorization: Bearer <token>"><Icon name="link" /> Bearer token</span></div>
    <div className="whx-h">Request body <span className="muted">application/json</span></div>
    {rows.length === 0 ? <div className="whx-warn">No wired fields yet: add a field and wire it to a sub-node.</div> : <div className="whx-table">
      {rows.map((r) => (<div className="whx-row" key={r.key}>
        <div className="whx-row-h"><code className="whx-path">{r.path}</code><span className="whx-kind">{r.kind}</span>{r.required ? <span className="whx-req">required</span> : <span className="whx-opt">optional</span>}</div>
        <div className="whx-row-d">{r.desc}{r.keep && <span className="muted"> Not sent: the node keeps its current value.</span>}{r.allowed && <div className="whx-lit"><span className="muted">Literal</span> <Chips items={r.allowed} /></div>}{r.note && <div className="muted small">{r.note}</div>}{r.fixed && <div className="whx-lit"><span className="muted">Type is fixed to</span> <Chips items={[r.fixed]} /> <span className="muted">(not sent in the request)</span></div>}</div>
      </div>))}
    </div>}
    <div className="whx-h">Responses</div>
    <div className="whx-resp">
      <div><span className="whx-code ok">200</span> Accepted — every field was delivered</div>
      <div><span className="whx-code">400</span> The body is not valid JSON</div>
      <div><span className="whx-code">401</span> Missing or wrong token</div>
      <div><span className="whx-code">422</span> A field is missing, or a type / value is not accepted</div>
    </div>
    <div className="muted small">Import into Swagger / Postman: <code>GET {doc.url}/openapi.json</code> with the same Bearer token.</div>
  </div>);
}

export default function WebhookInSection({ project, node, update }) {
  const d = node.data; const outs = d.outputs || [];
  const [tab, setTab] = useState('fields'); const [view, setView] = useState('ref'); const [openId, setOpenId] = useState(null);
  const [doc, setDoc] = useState(null); const [log, setLog] = useState([]); const [err, setErr] = useState(''); const [show, setShow] = useState(false);
  const [test, setTest] = useState(''); const [dirty, setDirty] = useState(false); const [res, setRes] = useState(null); const [cfg, setCfg] = useState(null); const [sending, setSending] = useState(false);
  const live = useRef(null);
  // The doc is generated by the server from the editor's CURRENT state (unsaved edits included), so it updates as you type.
  const payload = useMemo(() => {
    const ids = new Set(project.edges.filter((e) => e.source === node.id).map((e) => e.target));
    return { nodes: [{ id: node.id, type: node.type, data: { title: d.title, description: d.description, outputs: outs } }, ...project.nodes.filter((n) => ids.has(n.id)).map((n) => ({ id: n.id, type: n.type, data: { title: n.data?.title } }))], edges: project.edges.filter((e) => e.source === node.id) };
  }, [outs, d.title, d.description, project.edges, project.nodes, node.id, node.type]);
  const sig = JSON.stringify(payload);
  // A node added a moment ago is not on the server until the autosave (600 ms) has run: the server answers "node not found", so try again shortly instead of staying on "loading…".
  const retry = useRef(null);
  const load = (left = 5) => { clearTimeout(retry.current); return api.webhookLiveDoc(project.id, node.id, payload).then((r) => { if (r.error) throw new Error(r.error); setDoc(r.doc); setErr(''); }).catch((e) => { if (left > 0 && /not found/i.test(e.message)) retry.current = setTimeout(() => live.current(left - 1), 800); else setErr(e.message); }); };
  useEffect(() => () => clearTimeout(retry.current), []);
  const loadLog = () => api.webhookDoc(project.id, node.id).then((r) => setLog(r.log || [])).catch(() => {});
  live.current = load;
  useEffect(() => { const h = setTimeout(() => live.current(), 250); return () => clearTimeout(h); }, [sig, project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.webhookConfig().then(setCfg).catch(() => {}); loadLog(); }, [project.id, node.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const example = doc ? pretty(doc.example) : '';
  useEffect(() => { if (doc && !dirty) setTest(example); }, [example]); // eslint-disable-line react-hooks/exhaustive-deps
  const exampleChanged = dirty && example && test !== example;

  const setOut = (id, patch) => update({ outputs: outs.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  const add = () => { const n = outs.length + 1; const id = rid(); update({ outputs: [...outs, { id, name: `field${n}`, description: '', path: `data.field${n}`, typeMode: 'path', typePath: `types.field${n}`, fixedType: '', required: true, listMode: 'replace' }] }); setOpenId(id); };
  const byId = Object.fromEntries((doc?.outputs || []).map((o) => [o.id, o]));
  const send = async () => {
    setRes(null); let body; try { body = JSON.parse(test.replace(/<base64 data>/g, PNG)); } catch (e) { setRes({ error: `Invalid JSON: ${e.message}` }); return; }
    setSending(true); try { setRes(await api.webhookTest(project.id, node.id, body)); loadLog(); } catch (e) { setRes({ error: e.message }); } finally { setSending(false); }
  };
  const remote = cfg && !['127.0.0.1', 'localhost', '::1'].includes(cfg.host);
  const saveCfg = async () => { try { setCfg({ ...(await api.saveWebhookConfig({ host: cfg.host, port: cfg.port })), defaults: cfg.defaults }); load(); } catch (e) { setErr(e.message); } };
  const wiredCount = (doc?.outputs || []).filter((o) => o.wired).length;
  const code = view === 'openapi' ? pretty(doc?.openapi) : view === 'schema' ? pretty(doc?.schema) : view === 'curl' ? doc?.curl : example;

  return (<div className="whx">
    <div className="whx-url">
      <span className="whx-post">POST</span>
      <code className="grow ellipsis" title={doc?.url}>{doc ? doc.url : 'loading…'}</code>
      {doc && <CopyBtn text={doc.url} />}
    </div>
    {err && <div className="whx-bad">{err}</div>}
    {remote && <div className="whx-warn">This listener is reachable from other machines. Anyone with the token can feed this project.</div>}
    <div className="whx-tabs">{[['fields', `Fields${outs.length ? ` · ${outs.length}` : ''}`], ['endpoint', 'Endpoint'], ['docs', 'API docs'], ['test', 'Test & log']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>

    {tab === 'fields' && <div className="whx-pane">
      <div className="muted small">Each field picks a value out of the incoming JSON and delivers it into the sub-node it’s wired to. Wire the <b>On Finish</b> port to a tool’s <b>Trigger</b> to run it once everything is delivered.</div>
      {outs.map((o) => <Field key={o.id} o={o} x={byId[o.id]} open={openId === o.id} onToggle={() => setOpenId(openId === o.id ? null : o.id)} set={(p) => setOut(o.id, p)} del={() => update({ outputs: outs.filter((z) => z.id !== o.id) })} />)}
      <button className="whx-add" onClick={add}>+ Add field</button>
      {outs.length > 0 && wiredCount < outs.length && <div className="muted small">{outs.length - wiredCount} field{outs.length - wiredCount > 1 ? 's are' : ' is'} not wired yet (grey dot).</div>}
    </div>}

    {tab === 'endpoint' && <div className="whx-pane">
      <label><span>About this webhook <span className="muted">(first line of the API docs)</span></span><textarea rows={2} value={d.description || ''} placeholder="What does sending to this webhook do?" onChange={(e) => update({ description: e.target.value })} /></label>
      <div className="whx-h">Authentication</div>
      <div className="whx-token"><code className="grow ellipsis">{doc ? (show ? doc.token : '•'.repeat(32)) : '…'}</code>
        <button className="mini" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>{doc && <CopyBtn text={doc.token} label="Copy" />}
        <button className="mini" title="Invalidates the old token" onClick={async () => { if (confirm('Generate a new token? Senders using the old one will stop working.')) { try { await api.webhookToken(project.id, node.id); load(); } catch (e) { setErr(e.message); } } }}>New</button></div>
      <div className="muted small">Send it as <code>Authorization: Bearer &lt;token&gt;</code>.</div>
      {cfg && <><div className="whx-h">Listener</div>
        <div className="whx-listen"><input value={cfg.host} onChange={(e) => setCfg({ ...cfg, host: e.target.value })} title="127.0.0.1 = this computer only" /><input type="number" value={cfg.port} onChange={(e) => setCfg({ ...cfg, port: e.target.value })} /><button className="mini" onClick={saveCfg}>Apply</button></div>
        <div className="muted small"><code>127.0.0.1</code> accepts requests from this computer only. Use <code>0.0.0.0</code> to accept them from your network (the token is then the only protection: prefer a tunnel or reverse proxy with HTTPS).</div></>}
    </div>}

    {tab === 'docs' && <div className="whx-pane">
      {!doc ? <div className="muted small">Loading…</div> : <>
        <div className="whx-docs-h"><b>{doc.openapi.info.title}</b><span className="muted small">{doc.openapi.info.description}</span></div>
        <div className="seg">{[['ref', 'Reference'], ['openapi', 'OpenAPI'], ['schema', 'Schema'], ['curl', 'curl'], ['example', 'Example']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}</div>
        {view === 'ref' ? <Reference doc={doc} /> : <div className="whx-code-box"><div className="whx-code-h"><span className="muted small">{view === 'openapi' ? 'OpenAPI 3.1 — paste into Swagger Editor or Postman' : view === 'schema' ? 'JSON Schema of the request body' : view === 'curl' ? 'Ready to run' : 'Example request body'}</span><CopyBtn text={() => code} /></div><pre className="whx-pre">{code}</pre></div>}
      </>}
    </div>}

    {tab === 'test' && <div className="whx-pane">
      <div className="whx-code-h"><span className="whx-h" style={{ margin: 0 }}>Request body</span>
        <span className="grow" />{exampleChanged && <button className="mini" title="The wiring changed since you edited this body" onClick={() => { setTest(example); setDirty(false); }}>Reset to the updated example</button>}</div>
      <textarea className="whx-ta" rows={9} value={test} spellCheck={false} onChange={(e) => { setTest(e.target.value); setDirty(true); }} />
      <div className="row"><button className="primary grow" disabled={sending || !doc} onClick={send}><Icon name="play" /> {sending ? 'Sending…' : 'Send test request'}</button></div>
      <div className="muted small">Placeholders like <code>&lt;base64 data&gt;</code> are replaced by a tiny sample file. This goes through the real path: wired sub-nodes are replaced and On Finish fires.</div>
      {res && <div className={`whx-res ${res.ok ? 'ok' : 'bad'}`}><div className="whx-res-h"><span className="whx-code">{res.status || (res.ok ? 200 : 'error')}</span>{res.ok ? 'Accepted' : 'Rejected'}</div><pre className="whx-pre">{pretty(res)}</pre></div>}
      <div className="whx-h">Recent requests</div>
      {log.length === 0 ? <div className="muted small">Nothing received yet.</div> : <div className="whx-log">{log.slice(0, 10).map((l, i) => <div key={i}><span className={`whx-code ${l.ok ? 'ok' : ''}`}>{l.status}</span><span className="grow ellipsis">{l.summary}</span><span className="muted">{new Date(l.ts).toLocaleTimeString()}</span></div>)}</div>}
    </div>}
  </div>);
}
