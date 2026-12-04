import React, { useState } from 'react';
import Icon from '../Icon.jsx';
import { runsApi } from '../../lib/api.js';
import { toast } from '../../lib/notify.jsx';

const DEFAULT_JSON = '{\n  "video": "$$media_data$$"\n}';
const BODIES = [['multipart', 'Form upload', 'multipart/form-data'], ['json', 'JSON', 'base64 in a field'], ['binary', 'Raw file', 'the file is the body']];
const VARS = [['$$media_data$$', 'the video as base64 (JSON only)'], ['$$media_name$$', 'file name'], ['$$media_mime$$', 'e.g. video/mp4'], ['$$media_size$$', 'bytes'], ['$$project$$', 'project name'], ['$$project_id$$', 'project id'], ['$$run_id$$', 'render id'], ['$$format$$', 'mp4, webm, gif…']];
// Same check the server makes: fill the placeholders with dummies, then it must parse as JSON.
const jsonError = (t) => { try { JSON.parse(String(t).replace(/\$\$([a-z_]+)\$\$/g, (m, n) => (n === 'media_size' ? '1' : 'x'))); return null; } catch (e) { return e.message; } };

function Pairs({ items, onChange, kPh, vPh, add }) {
  const set = (i, patch) => onChange(items.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  return (<div className="wh-pairs">
    {items.map((x, i) => (<div className="wh-pair" key={i}>
      <input value={x.key} placeholder={kPh} onChange={(e) => set(i, { key: e.target.value })} />
      <input value={x.value} placeholder={vPh} onChange={(e) => set(i, { value: e.target.value })} />
      <button className="ghost mini" title="Remove" onClick={() => onChange(items.filter((_, k) => k !== i))}><Icon name="x" /></button></div>))}
    <button className="mini" onClick={() => onChange([...items, { key: '', value: '' }])}>+ {add}</button>
  </div>);
}

// Finish node: send the finished video to a webhook (POST only).
export default function WebhookSection({ project, node, update, runs = [], openRun, save }) { // mounted by the registry under the Finish node (settingsSections.finish)
  const w = { enabled: false, auto: false, url: '', headers: [], body: 'multipart', fileField: 'file', fields: [], json: DEFAULT_JSON, retries: 0, ...(node.data?.webhook || {}) };
  const set = (patch) => update({ webhook: { ...w, ...patch } });
  const [busy, setBusy] = useState(false);
  const latest = runs.find((r) => ((r.kind === 'render' && r.scope !== 'node' && !r.draft) || r.kind === 'export') && r.status === 'done' && r.output && !r.downloadedAt);
  const sending = runs.some((r) => r.kind === 'webhook' && r.status === 'running') || busy;
  const lastHook = runs.find((r) => r.kind === 'webhook');
  const jerr = w.body === 'json' ? jsonError(w.json) : null;
  const urlOk = /^https?:\/\/\S+/i.test(w.url);
  const sendNow = async () => {
    setBusy(true);
    try { await save?.(); openRun?.((await runsApi.start(project.id, { kind: 'webhook', run: latest.id })).id); }
    catch (e) { toast('Could not send', e.message, 'error'); } finally { setBusy(false); }
  };
  return (<div className="wh">
    <label className="rd-sw"><input type="checkbox" checked={w.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
      <span>Send the video to a webhook<small>POSTs the finished file to your URL, for n8n, Zapier, Make, your own server…</small></span></label>
    {w.enabled && <>
      <label className="wh-url"><span className="wh-post">POST</span><input value={w.url} placeholder="https://example.com/hooks/video" onChange={(e) => set({ url: e.target.value })} /></label>
      {w.url && !urlOk && <div className="err">The URL must start with http:// or https://</div>}

      <h4>Headers</h4>
      <Pairs items={w.headers} onChange={(headers) => set({ headers })} kPh="Authorization" vPh="Bearer …" add="Add header" />
      <div className="fhelp">Saved in this project's file in plain text. Don't share the project folder if a header holds a secret.</div>

      <h4>How to send the video</h4>
      <div className="rd-seg">{BODIES.map(([k, l, s]) => <button key={k} className={w.body === k ? 'on' : ''} title={s} onClick={() => set({ body: k })}>{l}</button>)}</div>

      {w.body === 'multipart' && <>
        <label className="rd-field">File key (the form field the video goes in)<input value={w.fileField} placeholder="file" onChange={(e) => set({ fileField: e.target.value })} /></label>
        <div className="fhelp">Other form fields (optional). Values can use the placeholders below.</div>
        <Pairs items={w.fields} onChange={(fields) => set({ fields })} kPh="key" vPh="value" add="Add field" />
      </>}
      {w.body === 'json' && <>
        <label className="rd-field">JSON body — write <code>$$media_data$$</code> where the video goes
          <textarea className="mono wh-json" rows={7} spellCheck={false} value={w.json} onChange={(e) => set({ json: e.target.value })} /></label>
        {jerr ? <div className="err">Not valid JSON yet: {jerr}</div> : <div className="fhelp" style={{ color: '#5fd3a0' }}><Icon name="check" /> Valid JSON</div>}
        {!w.json.includes('$$media_data$$') && !jerr && <div className="hint">The video is not in the body: <code>$$media_data$$</code> is missing, so only your own values are sent.</div>}
        <div className="fhelp">The video is encoded as base64, about a third bigger than the file (limit 256 MB). For big videos use “Form upload” or “Raw file”.</div>
      </>}
      {w.body === 'binary' && <div className="fhelp">The request body is the file itself, with its type (<code>video/mp4</code>…) as Content-Type. Put any extra data in headers.</div>}

      <details className="rd-acc"><summary>Placeholders</summary><div className="rd-acc-body">
        <div className="fhelp">Usable in header values, form fields and the JSON body. <code>$$media_data$$</code> only in JSON.</div>
        <div className="wh-vars">{VARS.map(([v, d]) => <div key={v}><code>{v}</code><span>{d}</span></div>)}</div></div></details>

      <label className="rd-field">If it fails, retry<select value={w.retries} onChange={(e) => set({ retries: +e.target.value })}>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? 'Don’t retry' : `Up to ${n} more time${n > 1 ? 's' : ''}`}</option>)}</select></label>
      <label className="rd-sw"><input type="checkbox" checked={w.auto} onChange={(e) => set({ auto: e.target.checked })} />
        <span>Send automatically after every full render<small>Not for drafts or single-node previews. A failed delivery never fails the render.</small></span></label>

      <button className="primary wide" disabled={!latest || !urlOk || !!jerr || sending} title={latest ? 'Sends the most recent finished render' : 'Render the video first'} onClick={sendNow}>{sending ? 'Sending…' : '↗ Send latest render now'}</button>
      {!latest && <div className="fhelp">No finished render to send yet (drafts and downloaded-and-removed renders don't count).</div>}
      {lastHook && <div className="row"><button className={`chip ${lastHook.status}`} onClick={() => openRun(lastHook.id)}>{lastHook.status}</button>
        <span className="muted small">{new Date(lastHook.startedAt).toLocaleTimeString()}{lastHook.httpStatus ? ` · HTTP ${lastHook.httpStatus}` : ''}{lastHook.error ? ` · ${lastHook.error.slice(0, 90)}` : ''}</span></div>}
    </>}
  </div>);
}
