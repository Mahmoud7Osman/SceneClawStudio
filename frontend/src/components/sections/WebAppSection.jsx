import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { api } from '../../lib/api.js';
import { toast } from '../../lib/notify.jsx';
import { copyText } from '../../lib/links.js';
import Modal from '../Modal.jsx';
import { qrMatrix } from '../../lib/qr.js';

const rid = () => Math.random().toString(36).slice(2, 8);
const OKIND = { text: 'Text', number: 'Number', boolean: 'Yes / No', list: 'List', map: 'Key / value', files: 'File', empty: 'Waiting', none: 'Not wired' };
const KIND = { button: 'Button', textarea: 'Text', text: 'Text', choice: 'Choice', boolean: 'Switch', number: 'Number', float: 'Decimal number', file: 'File upload', none: 'Not wired' };
const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
function CopyBtn({ text, label = 'Copy' }) {
  const [ok, setOk] = useState(false);
  return <button className="mini" onClick={async () => { if (!(await copyText(text))) return toast('Could not copy', 'Select the text and copy it by hand.', 'error'); setOk(true); setTimeout(() => setOk(false), 1200); }}>{ok ? 'Copied' : label}</button>;
}
// A QR code of exactly this link (to open the page on a phone): drawn as one SVG, with a quiet zone, black on white so every scanner reads it.
function QrBtn({ link }) {
  const [open, setOpen] = useState(false);
  const qr = useMemo(() => { if (!open) return null; try { return { m: qrMatrix(link) }; } catch (e) { return { err: e.message }; } }, [open, link]);
  const n = qr?.m?.length || 0; const Q = 4; // quiet zone, in modules
  return (<>
    <button className="mini" title="Show a QR code of this link" aria-label="Show a QR code of this link" onClick={() => setOpen(true)}>QR</button>
    {open && <Modal title="QR code" onClose={() => setOpen(false)}>
      {qr?.err ? <div className="err small">{qr.err}</div> : <div className="wa-qr">
        <svg viewBox={`0 0 ${n + Q * 2} ${n + Q * 2}`} role="img" aria-label={`QR code of ${link}`} shapeRendering="crispEdges"><rect width="100%" height="100%" fill="#fff" />
          <path fill="#000" d={qr.m.flatMap((row, y) => row.map((d, x) => (d ? `M${x + Q} ${y + Q}h1v1h-1z` : ''))).join('')} /></svg>
        <div className="muted small">Scan it with a phone camera to open this link.</div>
        <code className="wa-qr-link">{link}</code>
      </div>}
    </Modal>}
  </>);
}
const Sw = ({ checked, onChange, title, sub }) => (<label className="whx-sw"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{title}{sub && <small>{sub}</small>}</span></label>);

// Web Interface panel, named from the NODE's side: INPUTS (tab key 'outputs', data.outputs) are ports on the LEFT, fed by a Variable or a sub-node's give port: the page shows them.
// OUTPUTS (tab key 'inputs', data.inputs) are ports on the RIGHT, wired to a trigger / field: what the page sends into the workflow. The generated page keeps its own words (its Inputs / Outputs pages).
// Open: the links to the page (one fixed dashboard template). Connect: the address + token. Activity: what the page did.
export default function WebAppSection({ project, node, update, save }) {
  const d = node.data; const inputs = d.inputs || []; const outputs = d.outputs || []; const on = d.enabled !== false;
  const [tab, setTab] = useState('outputs'); const [doc, setDoc] = useState(null); const [log, setLog] = useState([]); const [err, setErr] = useState(''); const [show, setShow] = useState(false);

  // The document comes from the server, built from the editor's CURRENT nodes (unsaved edits included): this node, what it is wired to, and the wires.
  const payload = useMemo(() => {
    const out = project.edges.filter((e) => e.source === node.id && String(e.sourceHandle).startsWith('out:')); const ids = new Set(out.map((e) => e.target));
    const vars = [...ids].filter((id) => project.nodes.find((n) => n.id === id)?.type === 'variable'); // a Variable takes the type of the input it feeds: include what it feeds
    const shows = project.edges.filter((e) => e.target === node.id && String(e.targetHandle).startsWith('show:')); for (const e of shows) ids.add(e.source); // the nodes feeding the outputs
    const vEdges = project.edges.filter((e) => vars.includes(e.source) && e.sourceHandle === 'value'); for (const e of vEdges) ids.add(e.target);
    return { nodes: [{ id: node.id, type: node.type, position: node.position, data: d }, ...project.nodes.filter((n) => ids.has(n.id)).map((n) => ({ id: n.id, type: n.type, position: n.position, data: n.data }))], edges: [...out, ...shows, ...vEdges, ...project.edges.filter((e) => ids.has(e.target) && e.target !== node.id && vars.includes(e.target))] };
  }, [project.nodes, project.edges, node.id, node.type, node.position, d]);
  const sig = JSON.stringify(payload);
  const load = () => api.webappDoc(project.id, node.id, payload).then((r) => { if (r.error) throw new Error(r.error); setDoc(r.doc); setLog(r.log || []); setErr(''); }).catch((e) => setErr(e.message));
  useEffect(() => { const h = setTimeout(load, 300); return () => clearTimeout(h); }, [sig, project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab !== 'activity') return undefined; const t = setInterval(load, 3000); return () => clearInterval(t); }, [tab, sig]); // eslint-disable-line react-hooks/exhaustive-deps


  const setI = (id, patch) => update({ inputs: inputs.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  const setO = (id, patch) => update({ outputs: outputs.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  const oinfo = (id) => doc?.outputs?.find((o) => o.id === id); // what the output shows (its kind comes from what feeds it)
  const info = (id) => doc?.inputs?.find((i) => i.id === id); // what the server made of it (its kind comes from what it is wired to)
  const wired = doc?.inputs?.filter((i) => i.kind !== 'none').length || 0;
  const link = doc?.url;

  return (<div className="whx">
    <div className="whx-url"><span className={`whx-post ${on ? '' : 'off'}`} style={on ? undefined : { background: '#4a5266', color: '#cbd0dd' }}>{on ? 'WEB · serving' : 'WEB · off'}</span>
      <code className="grow ellipsis" title={link}>{doc ? link.replace(/reverse_proxy=.*/, 'reverse_proxy=…') : 'loading…'}</code>{doc && <a className="mini whx-open" href={link} target="_blank" rel="noopener noreferrer" title="Open the page in a new tab"><Icon name="link" size={13} /> Open</a>}{doc && <CopyBtn text={link} label="Copy link" />}</div>
    {err && <div className="whx-bad">{err}</div>}
    <div className="whx-id">
      <label><span>App name <span className="muted">(shown on the page; empty = the project's name)</span></span><input value={d.appName || ''} placeholder={project.name} onChange={(e) => update({ appName: e.target.value })} /></label>
      <label><span>Description <span className="muted">(shown under the name on the page)</span></span><textarea rows={2} value={d.description || ''} placeholder="e.g. Order a product video: pick the style, type the headline, then start the render." onChange={(e) => update({ description: e.target.value })} /></label>
    </div>
    <Sw checked={on} onChange={(v) => update({ enabled: v })} title="Serve this web interface" sub="Off: the page and its API answer 503." />
    <Sw checked={d.improve !== false} onChange={(v) => update({ improve: v })} title="Suggest Changes and Auto Fix on the Home page" sub="Lets people with the link change the whole video (like the Video section’s whole-video tools) from the page. Off: the two buttons are hidden." />
    <div className="whx-tabs">{[['outputs', `Inputs${outputs.length ? ` · ${outputs.length}` : ''}`], ['inputs', `Outputs${inputs.length ? ` · ${inputs.length}` : ''}`], ['page', 'Open'], ['connect', 'Connect'], ['activity', 'Activity']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>

    {tab === 'inputs' && <div className="whx-pane">
      <div className="whx-info">Each output is a port on the <b>right</b> of the node. <b>Wire it to a trigger</b> (Start → Preview / Bulk Preview / Render, a tool's Trigger) and it becomes a <b>button</b> on the page. <b>Wire it to a Prompt / Context input, a tool option or a Media / Assets input</b> and it becomes a <b>field</b>, typed by what it feeds.</div>
      {doc?.problems?.map((p, i) => <div className="whx-warn" key={i}>{p}</div>)}
      {inputs.length === 0 && <div className="muted small">No outputs yet.</div>}
      {inputs.map((i) => { const x = info(i.id); const kind = x?.kind || 'none'; const isData = !['button', 'none'].includes(kind); return (
        <div className="whx-fld" key={i.id}>
          <div className="whx-fld-h">
            <input className="grow" value={i.name || ''} placeholder="Name shown on the page" onChange={(e) => setI(i.id, { name: e.target.value })} />
            <span className={`wa-kind ${kind}`} title={x?.what ? `Sends: ${x.what.join(', ')}` : x?.target ? `Feeds: ${x.target}` : x?.problem || ''}>{kind === 'number' && x?.float ? KIND.float : KIND[kind] || kind}</span>
            <button className="ghost mini" title="Remove this output" onClick={() => update({ inputs: inputs.filter((y) => y.id !== i.id) })}><Icon name="trash" /></button>
          </div>
          <input value={i.description || ''} placeholder="Description (shown under it on the page)" onChange={(e) => setI(i.id, { description: e.target.value })} />
          {kind === 'button' && x.what?.length > 0 && <div className="muted small">Pressing it sends: {x.what.join(' · ')}</div>}
          {isData && <>
            {x.target && <div className="muted small">Feeds: {x.target}{x.options ? ` · ${x.options.length} choice${x.options.length === 1 ? '' : 's'}` : ''}{x.accept ? ` · ${x.accept.join(', ')}` : ''}</div>}
            {x.note && <div className="whx-warn">{x.note}</div>}
            <div className="whx-2">
              <label className="whx-sw" style={{ alignItems: 'center' }}><input type="checkbox" checked={x.required} onChange={(e) => setI(i.id, { required: e.target.checked })} /><span>Required</span></label>
              {x.canPick && <label><span>Files</span><select value={x.fileMode || 'upload'} onChange={(e) => setI(i.id, { fileMode: e.target.value })}><option value="upload">Upload a new file</option><option value="pick">Pick an existing file</option></select></label>}
              {['textarea', 'text', 'number'].includes(kind) && <label className="whx-sw" style={{ alignItems: 'center' }} title="The page asks for a text file (.txt, .md, .csv, .json… any plain text file) instead of a typing box, and the text inside it becomes the value. Binary files are refused."><input type="checkbox" checked={i.fromFile === true} onChange={(e) => setI(i.id, { fromFile: e.target.checked })} /><span>From file<small>the page picks a text file; its text is the value</small></span></label>}
              {!x.canPick && kind !== 'file' && i.fromFile !== true && <label><span>Default</span><input value={i.default ?? ''} placeholder="(none)" onChange={(e) => setI(i.id, { default: e.target.value })} /></label>}
            </div></>}
        </div>); })}
      <button className="whx-add" onClick={() => update({ inputs: [...inputs, { id: rid(), name: '', description: '' }] })}>+ Add an output</button>
      <div className="muted small">There is no Send button: the page sends its fields when a <b>button</b> output is pressed, then starts what that button is wired to.</div>
    </div>}

    {tab === 'outputs' && <div className="whx-pane">
      <div className="whx-info">Each input is a port on the <b>left</b> of the node (the outputs are on the right). Wire a <b>Variable</b> (any type: text, number, true/false, list, key/value or a file), or the <b>give</b> port of a <b>Prompt, Context, Transcript, Media, Assets, Examples, Skill or Background Track</b> node, to it: the page's <b>Outputs</b> page shows what that node holds <b>right now</b> (text, numbers, lists, images, audio, video, downloads) and updates by itself while the project runs. A tool's result goes in through the sub-node it delivers to (e.g. a Media node), then on to the output.</div>
      {outputs.length === 0 && <div className="muted small">No inputs yet.</div>}
      {outputs.map((o) => { const x = oinfo(o.id); const kind = x?.kind || 'none'; const label = kind === 'files' ? (x.count > 1 ? `${x.count} files` : x.files?.[0]?.view === 'image' ? 'Image' : x.files?.[0]?.view === 'video' ? 'Video' : x.files?.[0]?.view === 'audio' ? 'Audio' : 'File') : OKIND[kind] || kind; return (
        <div className="whx-fld" key={o.id}>
          <div className="whx-fld-h">
            <input className="grow" value={o.name || ''} placeholder="Name shown on the page" onChange={(e) => setO(o.id, { name: e.target.value })} />
            <span className={`wa-kind ${kind}`} title={x?.supplier ? `Shows: ${x.supplier}` : x?.note || ''}>{label}</span>
            <button className="ghost mini" title="Remove this input" onClick={() => update({ outputs: outputs.filter((y) => y.id !== o.id) })}><Icon name="trash" /></button>
          </div>
          <input value={o.description || ''} placeholder="Description (shown under it on the page)" onChange={(e) => setO(o.id, { description: e.target.value })} />
          {x?.supplier && <div className="muted small">Shows: {x.supplier}{x.kind === 'files' && x.files?.length ? ` · ${x.files.map((f) => f.name).join(', ')}` : ''}</div>}
          {x && (x.kind === 'none' || x.kind === 'empty') && x.note && <div className="whx-warn">{x.note}</div>}
          <label className="whx-sw" style={{ alignItems: 'center' }} title="The page does not show the value: it offers it as a download. The value is saved as a file in Files → Media → “Web Interface . <name>”."><input type="checkbox" checked={o.toFile === true} onChange={(e) => setO(o.id, { toFile: e.target.checked })} /><span>To file<small>a download button instead of the value</small></span></label>
          {o.toFile === true && <div className="whx-2">
            <label><span>File name <span className="muted">(with its extension)</span></span><input value={o.fileName || ''} placeholder={x?.kind === 'files' ? 'e.g. result.mp4 (empty = the output’s name)' : 'e.g. report.md (empty = the output’s name, .txt)'} onChange={(e) => setO(o.id, { fileName: e.target.value })} /></label>
            <label className="whx-sw" style={{ alignItems: 'center' }}><input type="checkbox" checked={o.autoDownload === true} onChange={(e) => setO(o.id, { autoDownload: e.target.checked })} /><span>Auto download<small>the page downloads it as soon as it is ready</small></span></label>
            <label className="whx-sw" style={{ alignItems: 'center' }} title="After the page downloaded the file successfully, it is deleted from this project (never from the visitor's downloads). A new file is made when the value changes."><input type="checkbox" checked={o.deleteAfter === true} onChange={(e) => setO(o.id, { deleteAfter: e.target.checked })} /><span>Delete when download successful<small>removes it from the project's files</small></span></label>
            <div className="muted small">Saved in Files → Media → <b>Web Interface . {d.appName || project.name}</b> as <b>{(o.fileName || '').trim() ? (() => { const n = (o.fileName || '').trim(); const m = /(\.[A-Za-z0-9]{1,16})$/.exec(n); return m ? `${n.slice(0, -m[1].length)}_xxxxxx${m[1]}` : `${n}_xxxxxx`; })() : 'name_xxxxxx.txt'}</b> (xxxxxx = a random slug; the extension is kept).{x?.kind === 'files' && x.count > 1 ? ' This output holds several files: only the first is offered.' : ''}</div>
          </div>}
        </div>); })}
      <button className="whx-add" onClick={() => update({ outputs: [...outputs, { id: rid(), name: '', description: '' }] })}>+ Add an input</button>
      <div className="muted small">Inputs are read-only: the page only displays them. The page lists them under its Outputs menu entry, which appears once at least one is wired.</div>
    </div>}

    {tab === 'page' && <div className="whx-pane wa-page">
      <div className="muted small">The page is a ready-made dashboard (light / dark switch, works on a phone) that builds its controls from this node's outputs and its name from the project, so changing them needs no update. Nothing has to be created: it is always available while this node is on.</div>
      {link && <><div className="whx-h">Open it</div>
        <div className="wa-links"><div className="wa-link"><code title={link}>{link}</code><button className="mini" onClick={() => window.open(link, '_blank', 'noopener')}>Open</button><CopyBtn text={link} /><QrBtn link={link} /></div>
          {doc.lan?.map((u) => <div className="wa-link" key={u}><code title={u}>{u}</code><CopyBtn text={u} label="Copy" /><QrBtn link={u} /></div>)}</div>
        {doc.lan?.length > 0 && <div className="muted small">The first link uses <code>localhost</code>: it works on this computer only. The others use this computer's network address, for a phone or another computer on the same network.</div>}
        {!doc.lan?.length && <div className="muted small">For another device, open it with the address that device uses to reach SceneClaw (set <code>WEBHOOK_PUBLIC_URL</code> in <code>.env</code> to make this link show it, e.g. your tunnel or domain).</div>}</>}
    </div>}

    {tab === 'connect' && <div className="whx-pane">
      <div className="whx-h">Address</div>
      <div className="muted small">The page and its API are served under <code>/webapp/{project.id}/{node.id}/</code> by the same listener as Incoming Webhooks and MCP Servers, and reached through the <b>frontend port</b> (the reverse proxy), so one published port is enough.</div>
      <div className="whx-h">Access token</div>
      <div className="whx-token"><code className="grow ellipsis">{doc ? (show ? doc.token : '•'.repeat(32)) : '…'}</code>
        <button className="mini" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>{doc && <CopyBtn text={doc.token} />}
        <button className="mini" title="Invalidates every link made with the old token" onClick={async () => { if (confirm('Generate a new token? Existing links stop working.')) { try { await api.webappToken(project.id, node.id); load(); } catch (e) { toast('Could not make a new token', e.message, 'error'); } } }}>New token</button></div>
      <div className="muted small">The token is part of the page's link (<code>?reverse_proxy=…</code>) and is sent with every request the page makes. Treat the link like a password. A new token invalidates the old links.</div>
      <div className="whx-h">API</div>
      {doc && <div className="whx-code-box"><div className="whx-code-h"><span className="muted small">What the page calls (Bearer token)</span></div>
        <pre className="whx-pre">{`GET  …/api/config\nPOST …/api/submit        {"values": {"<output id>": value}}\nPOST …/api/press/<output id>\nGET  …/api/status\nGET  …/api/video`}</pre></div>}
    </div>}

    {tab === 'activity' && <div className="whx-pane">
      {log.length === 0 ? <div className="muted small">Nothing yet: open the page and press a button or send the form.</div> : <div className="whx-table">{log.map((l, i) => (
        <div className="whx-row" key={i}><div className="whx-row-h"><span className={`whx-code ${l.ok ? 'ok' : ''}`}>{l.ok ? 'ok' : 'fail'}</span><span className="grow" /><span className="muted small">{new Date(l.ts).toLocaleTimeString()}</span></div>
          <div className="whx-row-d"><span>{l.summary}</span>{l.what?.length > 0 && <code className="small ellipsis">→ {l.what.join(', ')}</code>}</div></div>))}</div>}
    </div>}
  </div>);
}
