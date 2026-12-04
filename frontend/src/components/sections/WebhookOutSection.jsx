import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { api, runsApi } from '../../lib/api.js';
import { toast } from '../../lib/notify.jsx';
import { copyText } from '../../lib/links.js';
import JsonTreeEditor from './JsonTreeEditor.jsx';

const rid = () => Math.random().toString(36).slice(2, 8);
const TYPE_LABEL = { text: 'Text', number: 'Number', boolean: 'True/false', json: 'JSON', file: 'File' };
const BODY_LABEL = { json: 'JSON', multipart: 'Form upload', raw: 'Raw video' };
const IN_TYPES = [['text', 'Text'], ['number', 'Number'], ['boolean', 'True/false'], ['json', 'JSON'], ['file', 'File (binary)']];
const SRC = { preview: 'Finish · Preview', render: 'Finish · Render', finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish' };

// Starting text for the hand-written JSON body: the current fields as a JSON template (keys may be dotted paths).
// Each value gets the type the backend gave it for a field (number, true/false, parsed JSON), so the first edit in the visual editor (which
// saves this text as the body) sends the same request. A value it cannot type (a $$placeholder$$ in a Number field…) stays text: see lossyField.
const BOOL = { true: true, 1: true, yes: true, false: false, 0: false, no: false };
const typedValue = (f) => { const v = String(f.value ?? ''); const t = v.trim();
  if (f.type === 'file') return '$$video_data$$';
  if (f.type === 'number') return t !== '' && Number.isFinite(+t) ? +t : v;
  if (f.type === 'boolean') return t.toLowerCase() in BOOL ? BOOL[t.toLowerCase()] : v;
  if (f.type === 'json') { try { return JSON.parse(v); } catch { return v; } }
  return v; };
const lossyField = (f) => f.key && ['number', 'boolean', 'json'].includes(f.type) && typeof typedValue(f) === 'string';
const rawFromFields = (fields) => { const o = {}; for (const f of fields) { if (!f.key) continue; const t = String(f.key).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean); let c = o; t.forEach((k, i) => { if (i === t.length - 1) c[k] = typedValue(f); else c = c[k] ??= {}; }); } return JSON.stringify(o, null, 2); };

// Outgoing Webhook: an HTTP request that a Trigger fires. Fields hold text with project-wide $$placeholders$$ ($$project$$, $$video_data$$ …).
export default function WebhookOutSection({ project, node, update, runs, openRun, save }) {
  const d = node.data; const inputs = d.inputs || []; const fields = d.fields || []; const headers = d.headers || []; const body = ['json', 'multipart', 'raw'].includes(d.body) ? d.body : 'json';
  const [tab, setTab] = useState('request'); const [info, setInfo] = useState(null); const [vals, setVals] = useState(null);
  const [busy, setBusy] = useState(false);
  const focus = useRef(null); const dRef = useRef(d); dRef.current = d; // setters read the CURRENT lists: a placeholder inserted later (insert) must not bring back the lists as they were when the field was focused
  const jsonText = d.rawBody ?? rawFromFields(fields);
  const rawErr = useMemo(() => { if (d.rawJson !== true || !jsonText.trim()) return ''; try { JSON.parse(String(jsonText).replace(/\$\$[a-z_]+\$\$/g, '0')); return ''; } catch (e) { return e.message; } }, [d.rawJson, jsonText]);
  useEffect(() => { api.outwebhookInfo().then(setInfo).catch(() => {}); }, []);
  useEffect(() => { api.outwebhookValues(project.id).then(setVals).catch(() => {}); }, [project.id, tab]);
  const setField = (id, patch) => update({ fields: (dRef.current.fields || []).map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  const setHeader = (i, patch) => update({ headers: (dRef.current.headers || []).map((h, k) => (k === i ? { ...h, ...patch } : h)) });
  const onFocus = (set) => (e) => { focus.current = { el: e.target, set }; };
  const insert = (name) => {
    const txt = `$$${name}$$`; const f = focus.current;
    if (f?.el && document.contains(f.el)) { const el = f.el; const a = el.selectionStart ?? el.value.length; const b = el.selectionEnd ?? a; f.set(el.value.slice(0, a) + txt + el.value.slice(b)); toast('Inserted', `${txt} added at the cursor.`, 'info'); }
    else copyText(txt).then((ok) => (ok ? toast('Copied', `${txt} copied: paste it into a field.`, 'info') : toast('Could not copy', `Type ${txt} into a field by hand.`, 'error')));
  };
  const setInput = (id, patch) => update({ inputs: (dRef.current.inputs || []).map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  const supplier = (i) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${i.id}` && (x.sourceHandle === 'give' || x.sourceHandle === 'value')); /* a sub-node's give, or a Variable's ("value") */ const n = e && project.nodes.find((x) => x.id === e.source); return n ? (n.data?.title || n.type) : null; };
  const dupName = (i) => inputs.some((x) => x.id !== i.id && x.name.trim() && x.name.trim() === i.name.trim());
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  const sendNow = async () => {
    setBusy(true);
    try { await save(); const m = await runsApi.start(project.id, { kind: 'outwebhook', node: node.id, event: 'manual' }); openRun(m.id); }
    catch (e) { toast('Could not send', e.message, 'error'); } finally { setBusy(false); }
  };
  const urlOk = /^https?:\/\/\S+/i.test(d.url || '') || /\$\$[a-z_]+\$\$/.test(d.url || '');
  const phByName = Object.fromEntries((info?.placeholders || []).map((p) => [p.name, p]));

  return (<div className="whx">
    <div className="whx-url">
      <select className="whx-method" value={d.method || 'POST'} onChange={(e) => update({ method: e.target.value })}>{(info?.methods || ['POST', 'PUT', 'PATCH']).map((m) => <option key={m}>{m}</option>)}</select>
      <input className="grow" value={d.url || ''} placeholder="https://example.com/hook" spellCheck={false} onFocus={onFocus((v) => update({ url: v }))} onChange={(e) => update({ url: e.target.value })} />
    </div>
    {d.url && !urlOk && <div className="whx-bad">The URL must start with http:// or https://</div>}
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>
      {incoming.length ? <>Fires when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.type === 'finish' ? `Finish → ${x.e.sourceHandle === 'render' ? 'Render' : 'Preview'}` : `${x.src.data?.title || x.src.type} (${SRC[x.e.sourceHandle] || 'trigger'})`}</b>)}</>
        : <>Nothing triggers this yet. Wire the <b>Finish</b> node’s <b>Preview</b> or <b>Render</b> port (or any tool’s On Finish) to this node’s <b>Trigger</b>. You can still send it by hand with Send now.</>}
    </div>
    <button className="primary" disabled={busy || !d.url || !urlOk} title="Send this webhook right now, whatever triggers it" onClick={sendNow}><Icon name="play" /> {busy ? 'Sending…' : 'Send now'}</button>
    <div className="whx-tabs">{[['request', 'Request'], ['inputs', `Inputs${inputs.length ? ` (${inputs.length})` : ''}`], ['data', 'Data $$']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>

    {tab === 'request' && <div className="whx-pane">
      <div className="whx-h">Body</div>
      <div className="seg">{['json', 'multipart', 'raw'].map((b) => <button key={b} className={body === b ? 'on' : ''} onClick={() => update({ body: b })}>{BODY_LABEL[b]}</button>)}</div>
      {body === 'json' && <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 10, margin: '6px 0', cursor: 'pointer' }}><input type="checkbox" checked={d.rawJson === true} onChange={(e) => update({ rawJson: e.target.checked })} />Edit the JSON by hand</label>}
      {body === 'json' ? (d.rawJson === true ? <>
        <div className="muted small">Raw JSON text. Put <code>$$placeholders$$</code> inside quoted values, e.g. <code>"name": "$$project$$"</code>. Turn the switch off for the visual editor.</div>
        <textarea className="whx-rawjson" rows={16} spellCheck={false} value={jsonText} placeholder={'{\n  "project": "$$project$$"\n}'} onFocus={onFocus((v) => update({ rawBody: v }))} onChange={(e) => update({ rawBody: e.target.value })} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5, width: '100%', resize: 'vertical' }} />
        {rawErr && <div className="whx-bad">Not valid JSON yet: {rawErr}</div>}
        <div><button className="mini" disabled={!!rawErr} title="Re-indent the JSON" onClick={() => { try { update({ rawBody: JSON.stringify(JSON.parse(jsonText || '{}'), null, 2) }); } catch { /* invalid: button is disabled */ } }}>Format</button></div></>
        : <>
        <div className="muted small">Build the JSON body visually. Use <code>$$placeholders$$</code> inside text values. Inputs wired to this node are added as top-level keys.</div>
        {d.rawBody == null && fields.some(lossyField) && <div className="whx-warn">This body comes from the older field list. {fields.filter(lossyField).map((f) => `“${f.key}”`).join(', ')} hold{fields.filter(lossyField).length === 1 ? 's' : ''} a value that is not a plain {fields.filter(lossyField).map((f) => TYPE_LABEL[f.type]).filter((x, i, a) => a.indexOf(x) === i).join(' / ')} (a $$placeholder$$, for example): the editor below shows it as text, and your first edit saves it as text. Check it before editing.</div>}
        <JsonTreeEditor value={jsonText} onChange={(t) => update({ rawBody: t })} focusFor={onFocus} onOpenCode={() => update({ rawJson: true })} /></>)
      : body === 'raw' ? <div className="whx-info">The latest rendered video is the whole request body (Content-Type is its video type). Fails if nothing has been rendered yet.</div> : <>
        <div className="muted small">{body === 'json' ? 'Each field becomes a key of a JSON object. Keys may be paths like data.name. The type is optional (Text by default).' : 'Each field becomes a form part. A File field attaches the latest render.'}</div>
        {fields.map((f) => (<div className="whx-fld" key={f.id}>
          <div className="whx-fld-h">
            <input className="grow" value={f.key} placeholder={body === 'json' ? 'key or data.key' : 'field name'} spellCheck={false} onChange={(e) => setField(f.id, { key: e.target.value })} />
            <select value={f.type || 'text'} title="Type of the value (optional)" onChange={(e) => setField(f.id, { type: e.target.value, ...(e.target.value === 'file' ? { value: '$$video_data$$' } : {}) })}>{(info?.types || Object.keys(TYPE_LABEL)).filter((t) => body !== 'multipart' || !['number', 'boolean', 'json'].includes(t)).map((t) => <option key={t} value={t}>{TYPE_LABEL[t] || t}</option>)}</select>
            <button className="ghost mini" title="Remove this field" onClick={() => update({ fields: fields.filter((x) => x.id !== f.id) })}><Icon name="trash" /></button>
          </div>
          {f.type === 'file' ? <code className="whx-fixed">$$video_data$$ <span className="muted">the latest render{body === 'json' ? ' as base64' : ' as a file part'}</span></code>
            : <input value={f.value} placeholder={f.type === 'json' ? '{"project": "$$project$$"}' : f.type === 'number' ? '$$video_size$$' : 'text, with $$placeholders$$'} spellCheck={false} onFocus={onFocus((v) => setField(f.id, { value: v }))} onChange={(e) => setField(f.id, { value: e.target.value })} />}
        </div>))}
        <button className="whx-add" onClick={() => update({ fields: [...fields, { id: rid(), key: '', type: 'text', value: '' }] })}>+ Add field</button></>}
      <div className="whx-h">Headers</div>
      {headers.map((h, i) => (<div className="whx-hdr" key={i}>
        <input value={h.key} placeholder="Authorization" spellCheck={false} onChange={(e) => setHeader(i, { key: e.target.value })} />
        <input value={h.value} placeholder="Bearer …" spellCheck={false} onFocus={onFocus((v) => setHeader(i, { value: v }))} onChange={(e) => setHeader(i, { value: e.target.value })} />
        <button className="ghost mini" title="Remove" onClick={() => update({ headers: headers.filter((_, k) => k !== i) })}><Icon name="x" /></button></div>))}
      <button className="mini" onClick={() => update({ headers: [...headers, { key: '', value: '' }] })}>+ Add header</button>
      <div className="whx-2" style={{ marginTop: 6 }}>
        <label>Retries on failure<select value={d.retries || 0} onChange={(e) => update({ retries: Number(e.target.value) })}>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? 'none' : `${n}×`}</option>)}</select></label>
        <label>Timeout<select value={d.timeoutSec || 120} onChange={(e) => update({ timeoutSec: Number(e.target.value) })}>{[30, 120, 600, 1800].map((n) => <option key={n} value={n}>{n < 120 ? `${n} s` : `${n / 60} min`}</option>)}</select></label>
      </div>
      <details className="rd-acc"><summary>Placeholders</summary><div className="rd-acc-body">
        <div className="fhelp">Usable in the URL, header values and field values. <code>$$video_data$$</code> only in a File field (or base64 in JSON), and it is always the latest finished render. Click one to insert it at the cursor of the field you last edited.</div>
        <div className="wh-vars">{(info?.placeholders || []).map((p) => <div key={p.name} style={{ cursor: 'pointer' }} onClick={() => insert(p.name)}><code>{`$$${p.name}$$`}</code><span>{p.desc}</span></div>)}</div></div></details>
    </div>}

    {tab === 'inputs' && <div className="whx-pane">
      <div className="muted small">Inputs are values that <b>other nodes supply</b>. Each input gets a dot on this node: wire a node’s <b>give</b> dot to it (Text, Number, True/false, JSON: a Prompt, Context or Transcript node · File: a Media, Transcript or Assets node). When the webhook fires, it reads that node’s <b>current</b> content and sends it in the body under the input’s name. An input with nothing wired (or an empty node) is left out. Raw bodies send only the video.</div>
      {inputs.map((i) => { const sup = supplier(i); return (<div className="whx-fld" key={i.id}>
        <div className="whx-fld-h">
          <input className="grow" value={i.name} placeholder="name (the key / form field)" spellCheck={false} onChange={(e) => setInput(i.id, { name: e.target.value })} />
          <select value={i.type} title="Type of the value" onChange={(e) => setInput(i.id, { type: e.target.value })}>{IN_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <button className="ghost mini" title="Remove this input" onClick={() => update({ inputs: inputs.filter((x) => x.id !== i.id) })}><Icon name="trash" /></button>
        </div>
        <label className="muted small" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 6, margin: '4px 0 0', cursor: 'pointer' }}><input type="checkbox" checked={i.include !== false} onChange={(e) => setInput(i.id, { include: e.target.checked })} />Send in the body</label>
        {dupName(i) && <div className="whx-bad">Another input has this name.</div>}
        {!i.name.trim() && <div className="whx-warn">Give it a name: unnamed inputs are ignored.</div>}
        <div className={sup ? 'whx-info' : 'whx-warn'}>{sup ? <>Supplied by <b>{sup}</b></> : <>Nothing wired yet: drag from a {i.type === 'file' ? 'Media, Transcript or Assets' : 'Prompt, Context or Transcript'} node’s <b>give</b> dot to this input’s dot on the node.</>}</div>
      </div>); })}
      <button className="whx-add" onClick={() => update({ inputs: [...inputs, { id: rid(), name: `input${inputs.length + 1}`, type: 'text', include: true }] })}>+ Add input</button>
    </div>}

    {tab === 'data' && <div className="whx-pane">
      <div className="muted small">Placeholders describe the <b>project</b>, not the event, so any Outgoing Webhook can use them whenever it fires. <code>$$video_data$$</code> is always the latest finished render, if there is one. Click one to insert it at the cursor of the field you last edited.</div>
      <div className="whx-table">{(info?.placeholders || []).map((p) => { const v = vals?.vars?.[p.name]; return (
        <div className="whx-row" key={p.name} onClick={() => insert(p.name)} style={{ cursor: 'pointer' }}>
          <div className="whx-row-h"><code className="whx-path">{`$$${p.name}$$`}</code>{p.file && <span className="whx-kind">file / base64</span>}<span className="grow" /><span className="whx-kind ellipsis" style={{ maxWidth: 170 }} title={v}>{p.file ? (vals?.videoAvailable ? 'available' : 'no render yet') : v === undefined ? '' : v === '' ? '(empty)' : v}</span></div>
          <div className="whx-row-d">{p.desc}</div></div>); })}</div>
    </div>}

  </div>);
}
