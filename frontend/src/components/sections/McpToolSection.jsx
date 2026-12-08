import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { api } from '../../lib/api.js';
import { toast } from '../../lib/notify.jsx';
import { nodeTitle, isOptionHandle, optionOf } from '../../lib/graph.js';

const rid = () => Math.random().toString(36).slice(2, 8);
const pretty = (o) => JSON.stringify(o, null, 2);
const TYPES = [['string', 'Text'], ['number', 'Number'], ['integer', 'Whole number'], ['boolean', 'True/false']];
const DV_KIND = { enum: 'choice', boolean: 'true/false', text: 'text', number: 'number', pick: 'existing file', file: 'new file' };
const RET = [['none', 'Text only'], ['link', 'Text + download link'], ['embed', 'Text + the video itself']];
const cleanName = (s) => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
const cleanParam = (s) => s.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, '').slice(0, 40);

// MCP Tool panel: what the AI sees (name, description, parameters), what a call does (wired parameters, triggers) and what it answers.
export default function McpToolSection({ project, node, update, save }) {
  const d = node.data; const params = d.params || [];
  const [info, setInfo] = useState(null); const [doc, setDoc] = useState(null); const [args, setArgs] = useState({}); const [res, setRes] = useState(null); const [busy, setBusy] = useState(false);
  const resultRef = useRef(null);
  useEffect(() => { api.outwebhookInfo().then(setInfo).catch(() => {}); }, []);
  const server = useMemo(() => { const e = project.edges.find((x) => x.source === node.id && !x.sourceHandle); return e && project.nodes.find((n) => n.id === e.target && n.type === 'mcpserver'); }, [project.edges, project.nodes, node.id]);
  // the schema exactly as the server will publish it (built from the editor's current state)
  // a parameter wired to a Variable takes the type of the input that Variable is locked to: its give wires (and what they feed) count too
  const pVars = new Set(project.edges.filter((e) => e.source === node.id && String(e.sourceHandle).startsWith('out:') && e.targetHandle === 'input').map((e) => e.target).filter((id) => project.nodes.find((n) => n.id === id)?.type === 'variable'));
  const varEdges = project.edges.filter((e) => pVars.has(e.source) && e.sourceHandle === 'value');
  const sig = JSON.stringify([d, server?.id, project.edges.filter((e) => e.source === node.id), varEdges, [...pVars].map((id) => project.nodes.find((n) => n.id === id)?.data?.type)]);
  useEffect(() => {
    if (!server) { setDoc(null); return undefined; }
    const tools = project.nodes.filter((n) => n.type === 'mcptool' && project.edges.some((e) => e.source === n.id && e.target === server.id && !e.sourceHandle)); const tids = new Set(tools.map((n) => n.id));
    const pEdges = project.edges.filter((e) => tids.has(e.source) && String(e.sourceHandle).startsWith('out:')); const targets = new Set(pEdges.map((e) => e.target));
    const vars = new Set([...targets].filter((id) => project.nodes.find((n) => n.id === id)?.type === 'variable')); const vEdges = project.edges.filter((e) => vars.has(e.source) && e.sourceHandle === 'value'); for (const e of vEdges) targets.add(e.target); // a Variable's lock: its give wires and the nodes they feed // parameter wires: their targets decide the type of options / file parameters
    const h = setTimeout(() => api.mcpDoc(project.id, server.id, { nodes: [{ id: server.id, type: server.type, position: server.position, data: server.data }, ...tools.map((n) => ({ id: n.id, type: n.type, position: n.position, data: n.data })), ...project.nodes.filter((n) => targets.has(n.id)).map((n) => ({ id: n.id, type: n.type, position: n.position, data: vars.has(n.id) ? n.data : { title: n.data?.title, inputs: n.data?.inputs, splits: n.data?.splits } }))], edges: [...project.edges.filter((e) => e.target === server.id), ...pEdges, ...vEdges] }).then((r) => setDoc(r.doc)).catch(() => {}), 300);
    return () => clearTimeout(h);
  }, [sig, project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = doc?.tools.find((t) => t.id === node.id);
  const problem = !/^[A-Za-z0-9_-]{1,64}$/.test(d.name || '') ? 'The name needs letters, digits, _ or - (up to 64 characters).' : project.nodes.some((n) => n.id !== node.id && n.type === 'mcptool' && n.data?.name === d.name && project.edges.some((e) => e.source === n.id && e.target === server?.id && !e.sourceHandle)) ? 'Another tool of this server has the same name.' : '';

  const dupName = (p) => !!p.name && params.some((x) => x.id !== p.id && x.name === p.name); // two parameters with one name: the second silently overwrites the first in the schema
  const hasDefault = (p) => p.default !== undefined && p.default !== '';
  const badDefault = (p) => { // the server drops (wired) or mangles (NaN) a default that does not fit the type, so say it here
    if (!hasDefault(p)) return ''; const v = String(p.default).trim(); const dv = derivedOf(p);
    const t = dv ? ({ number: 'number', boolean: 'boolean' })[dv.valueKind] || 'string' : p.type || 'string';
    const list = dv ? (dv.list ? null : dv.allowed) : String(p.choices || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (t === 'boolean') return /^(true|false)$/.test(v) ? '' : 'The default must be true or false.';
    if (t === 'number' || t === 'integer') return v !== '' && Number.isFinite(+v) && (t !== 'integer' || Number.isInteger(+v)) ? '' : `The default must be ${t === 'integer' ? 'a whole number' : 'a number'}.`;
    return list?.length && !list.includes(String(p.default)) ? `The default must be one of: ${list.join(', ')}.` : '';
  };
  const paramProblem = params.some((p) => dupName(p) || badDefault(p));
  const setP = (id, patch) => update({ params: params.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const wired = (id) => project.edges.filter((e) => e.source === node.id && e.sourceHandle === `out:${id}`).map((e) => { const n = project.nodes.find((x) => x.id === e.target); if (!n) return null; const o = isOptionHandle(e.targetHandle) && optionOf(n.type, e.targetHandle); return { n, label: o ? `${nodeTitle(n)} → ${o.label}` : nodeTitle(n) }; }).filter(Boolean);
  const derivedOf = (p) => (p.name ? mine?.wiredTo?.[p.name] : null); // wired to a tool option or a file node: type + Literal values come from there
  const trig = (h) => project.edges.filter((e) => e.source === node.id && e.sourceHandle === h).map((e) => { const t = project.nodes.find((n) => n.id === e.target); return t ? (t.type === 'start' ? `Start → ${e.targetHandle === 'trigger-render' ? 'Render' : e.targetHandle === 'trigger-bulk' ? 'Bulk Preview' : 'Preview'}` : nodeTitle(t)) : null; }).filter(Boolean);
  const insert = (name) => {
    const txt = `$$${name}$$`; const el = resultRef.current; const v = d.result || '';
    if (!el) return update({ result: v + txt }); const a = el.selectionStart ?? v.length; const b = el.selectionEnd ?? a;
    update({ result: v.slice(0, a) + txt + v.slice(b) }); setTimeout(() => { el.focus(); el.selectionStart = el.selectionEnd = a + txt.length; }, 0);
  };
  const run = async () => {
    if (!server) return; setBusy(true); setRes(null);
    try {
      await save();
      const a = {}; for (const p of params.filter((x) => x.name)) { const v = args[p.id]; if (v === undefined || v === '') continue; const k = derivedOf(p)?.valueKind; const t = k ? ({ number: 'number', boolean: 'boolean' })[k] || 'string' : p.type; a[p.name] = t === 'number' || t === 'integer' ? Number(v) : t === 'boolean' ? v === 'true' : v; }
      setRes(await api.mcpCall(project.id, server.id, d.name, a));
    } catch (e) { toast('Could not call the tool', e.message, 'error'); } finally { setBusy(false); }
  };

  return (<div className="whx">
    {!server && <div className="whx-warn">Not attached to an MCP Server yet: drag from the handle on top of this node to an MCP Server’s bottom dot (or add this tool from the server’s dot).</div>}
    <label><span>Tool name <span className="muted">(what the AI calls)</span></span><input value={d.name || ''} spellCheck={false} onChange={(e) => update({ name: cleanName(e.target.value) })} style={{ fontFamily: 'ui-monospace,monospace' }} /></label>
    {problem && <div className="whx-bad">{problem}</div>}
    <label><span>Description <span className="muted">(tells the AI when and how to use it)</span></span><textarea rows={3} value={d.description || ''} placeholder="e.g. Starts generating the preview of the video. Returns what the project is doing now." onChange={(e) => update({ description: e.target.value })} /></label>

    <div className="whx-h">Parameters <span className="muted">(each one is an output port on the node)</span></div>
    {params.length === 0 && <div className="muted small">No parameters: the tool takes no arguments.</div>}
    {params.map((p) => { const dv = derivedOf(p); return (<div className="whx-fld" key={p.id}>
      <div className="whx-fld-h">
        <input className="grow" value={p.name || ''} placeholder="parameter_name" spellCheck={false} onChange={(e) => setP(p.id, { name: cleanParam(e.target.value) })} style={{ fontFamily: 'ui-monospace,monospace' }} />
        {dv ? <span className="whx-target" title="Set by what this parameter is wired to">{DV_KIND[dv.valueKind] || dv.valueKind}</span> : <select value={p.type || 'string'} onChange={(e) => setP(p.id, { type: e.target.value })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
        <button className="ghost mini" title="Remove this parameter" onClick={() => update({ params: params.filter((x) => x.id !== p.id) })}><Icon name="trash" /></button>
      </div>
      <input value={p.description || ''} placeholder="Description for the AI" onChange={(e) => setP(p.id, { description: e.target.value })} />
      {dv && (dv.valueKind === 'pick' || dv.valueKind === 'file') && <div className="seg" title="What the AI sends for this file parameter">
        <button className={dv.valueKind === 'pick' ? 'on' : ''} disabled={!dv.canPick} onClick={() => setP(p.id, { fileMode: 'pick' })} title={dv.canPick ? 'The AI chooses one of the files that already exist' : 'This node only takes a new file'}>Existing file</button>
        <button className={dv.valueKind === 'file' ? 'on' : ''} onClick={() => setP(p.id, { fileMode: 'new' })} title="The AI sends a new image / audio / video / document by reference (upload URL, local path or URL), never the bytes in its context">New file (image, audio, video…)</button></div>}
      {dv?.valueKind === 'file' && <div className="whx-info">The AI sends a <b>new file</b> for <b>{dv.label}</b> ({(dv.types || []).join(', ')}){dv.list ? ', one or several' : ''}. It passes a <b>reference</b>, not the file itself, so the file never goes through its context: it asks the built-in <code>get_upload_url</code> tool for a one-time link and uploads the file with <code>curl -T</code>, or gives a local path (same machine) or an http(s) link. The file is saved in that node’s folder and replaces its content.</div>}
      {dv && dv.valueKind !== 'file' && <div className="whx-info">Type and allowed values come from <b>{dv.label}</b>{dv.allowed ? <>: <span className="whx-chips">{dv.allowed.slice(0, 30).map((v) => <code key={v} className="whx-chip">{v}</code>)}{dv.allowed.length > 30 && <span className="muted small"> +{dv.allowed.length - 30} more</span>}</span></> : dv.valueKind === 'boolean' ? ': true / false' : ''}{dv.list ? ' (one name or a list)' : ''}. The AI always sees the current list. Not sent = the node keeps its value.{dv.note && <div className="muted small">{dv.note}</div>}</div>}
      {!dv && (p.type || 'string') === 'string' && <input value={p.choices || ''} placeholder="Allowed values, comma separated (optional): clean, neon" spellCheck={false} onChange={(e) => setP(p.id, { choices: e.target.value })} />}
      <div className="whx-2"><input value={p.default ?? ''} placeholder="Default (optional)" spellCheck={false} onChange={(e) => setP(p.id, { default: e.target.value })} />
        <label className="whx-sw" style={{ alignSelf: 'center' }} title={hasDefault(p) ? 'Optional: the default is used when the AI does not send it' : ''}><input type="checkbox" disabled={hasDefault(p)} checked={!hasDefault(p) && (dv ? p.required === true : p.required !== false)} onChange={(e) => setP(p.id, { required: e.target.checked })} /><span>Required</span></label></div>
      {dupName(p) && <div className="whx-bad">Another parameter is already called “{p.name}”: rename one of them.</div>}
      {badDefault(p) && <div className="whx-bad">{badDefault(p)}</div>}
      <div className={wired(p.id).length ? 'muted small' : 'hint small'}>{wired(p.id).length ? <>→ {dv ? 'sets' : 'fills'} <b>{wired(p.id).map((w) => w.label).join(', ')}</b> on every call</> : 'Not wired: drag this parameter’s port to a Prompt / Context / Template input, a Media / Assets / Examples / Background Track input (an existing file, or a new image / audio / video the AI sends), or a ToolBox option dot (e.g. VoiceBox → Voice). It is still available as $$arg_' + (p.name || 'name') + '$$ in the answer.'}</div>
      {dv && ['examples', 'assets', 'skill'].includes(wired(p.id)[0]?.n.type) && <label className="whx-sw"><input type="checkbox" checked={d.listMode?.[p.id] === 'append'} onChange={(e) => update({ listMode: { ...(d.listMode || {}), [p.id]: e.target.checked ? 'append' : 'replace' } })} /><span>Add to the files already in that node<small>Off: every call replaces them</small></span></label>}
    </div>); })}
    <button className="whx-add" onClick={() => { let k = params.length + 1; while (params.some((x) => x.name === `param${k}`)) k++; update({ params: [...params, { id: rid(), name: `param${k}`, type: 'string', description: '', required: true }] }); }}>+ Add parameter</button>

    <div className="whx-h">When called</div>
    <div className="whx-info">
      <div>On Finish → {trig('finish').length ? <b>{trig('finish').join(', ')}</b> : <span className="muted">nothing wired</span>}</div>
    </div>
    <div className="muted small">On Finish fires after a valid call once its parameters are delivered (and files saved). Wire it to a tool’s Trigger or to Start’s Preview / Render. A refused call (bad arguments, a file that cannot be read…) is answered to the AI with the error, so it can fix the call; nothing fires.</div>

    <div className="whx-h">Answer</div>
    <label><span>Text sent back to the AI <span className="muted">($$placeholders$$ and your parameters)</span></span>
      <textarea ref={resultRef} rows={3} value={d.result ?? ''} placeholder="OK" spellCheck={false} onChange={(e) => update({ result: e.target.value })} style={{ fontFamily: 'ui-monospace,monospace', fontSize: 12 }} /></label>
    <div className="whx-chips">{[...(info?.placeholders || []).filter((p) => !p.file).map((p) => p.name), ...params.filter((p) => p.name).map((p) => `arg_${p.name}`)].map((n) => <button key={n} className="whx-pill" style={{ fontFamily: 'ui-monospace,monospace', fontSize: 11 }} onClick={() => insert(n)} title={info?.placeholders?.find((p) => p.name === n)?.desc || 'The value the AI sent for this parameter'}>{`$$${n}$$`}</button>)}</div>
    <div className="whx-h">Return the video</div>
    <div className="seg">{RET.map(([v, l]) => <button key={v} className={(d.returnVideo || 'none') === v ? 'on' : ''} onClick={() => update({ returnVideo: v })}>{l}</button>)}</div>
    {(d.returnVideo || 'none') !== 'none' && <div className="muted small">The call is refused (the AI gets the error) while no render exists. {d.returnVideo === 'embed' ? 'Embedding is limited to 30 MB; larger files need the link.' : 'The link is served by the MCP Server and needs its token (it is part of the link).'}</div>}

    <div className="whx-h">Try it</div>
    {params.filter((p) => p.name).map((p) => { const dv = derivedOf(p); return (<label key={p.id}><span><code>{p.name}</code> <span className="muted">{dv ? DV_KIND[dv.valueKind] : p.type || 'string'}{hasDefault(p) || (dv ? p.required !== true : p.required === false) ? ' · optional' : ''}</span></span>
      {dv?.valueKind === 'file' ? <input value={args[p.id] ?? ''} placeholder="/path/to/file, https://…, or upload:<id>" spellCheck={false} onChange={(e) => setArgs({ ...args, [p.id]: e.target.value })} />
        : dv?.allowed ? <select value={args[p.id] ?? ''} onChange={(e) => setArgs({ ...args, [p.id]: e.target.value })}><option value="">— not sent —</option>{dv.allowed.map((v) => <option key={v}>{v}</option>)}</select>
        : (dv ? dv.valueKind === 'boolean' : p.type === 'boolean') ? <select value={args[p.id] ?? ''} onChange={(e) => setArgs({ ...args, [p.id]: e.target.value })}><option value="">—</option><option>true</option><option>false</option></select>
        : <input value={args[p.id] ?? ''} placeholder={p.default ? `default: ${p.default}` : ''} onChange={(e) => setArgs({ ...args, [p.id]: e.target.value })} />}</label>); })}
    <button className="primary" disabled={busy || !server || !!problem || paramProblem} title={paramProblem ? 'Fix the parameters above first' : ''} onClick={run}><Icon name="play" /> {busy ? 'Calling…' : 'Call this tool'}</button>
    <div className="muted small">Exactly what an AI client triggers: arguments are checked, wired nodes are updated and the triggers fire.</div>
    {res && <div className={`whx-res ${res.isError ? 'bad' : 'ok'}`}><div className="whx-res-h"><span className={`whx-code ${res.isError ? '' : 'ok'}`}>{res.isError ? 'error' : 'ok'}</span>{res.isError ? 'Refused' : 'Answered'}</div><pre className="whx-pre">{(res.content || []).map((c) => (c.type === 'text' ? c.text : c.type === 'resource_link' ? `[link] ${c.uri}` : `[${c.type}]`)).join('\n')}</pre></div>}

    {mine && <><div className="whx-h">As the AI sees it</div>
      <div className="whx-code-box"><pre className="whx-pre">{pretty({ name: mine.name, description: mine.description, inputSchema: mine.inputSchema })}</pre></div></>}
  </div>);
}
