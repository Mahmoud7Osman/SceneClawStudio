import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import Modal from './Modal.jsx';
import { toast } from '../lib/notify.jsx';

export const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1e3)} kB`);
const download = (token, filename) => { const a = document.createElement('a'); a.href = `/api/package/download/${token}`; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); };

// What can be left out of the ZIP. Nodes, settings, scenes, code and skills always travel.
export const PARTS = [
  ['videos', 'Media', 'The videos and audio in the project’s Files.'],
  ['transcripts', 'Transcripts', 'Transcript and subtitle files.'],
  ['assets', 'Assets', 'Images, logos and other assets of the project.'],
  ['examples', 'Examples', 'Example files used as references.'],
  ['outputs', 'Generated outputs', 'Notes, frames and other files agents produced (rendered videos and previews are never included).'],
  ['history', 'History', 'The project’s undo / version history.'],
  ['globals', 'Global files', 'The Global files the nodes point at.'],
  ['clips', 'SceneClaw clips', 'The clips the nodes use. Without them, nodes made from a clip need the clip on the importing computer.'],
];
const ALL = Object.fromEntries(PARTS.map(([k]) => [k, true]));
const NONE = Object.fromEntries(PARTS.map(([k]) => [k, false]));

// Share a project or a whole group as one ZIP. kind: 'project' | 'group'.
export default function SharePackageDialog({ kind, id, name, onClose }) {
  const [info, setInfo] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [parts, setParts] = useState(ALL); const [missing, setMissing] = useState('empty');
  const leaving = PARTS.some(([k]) => !parts[k]); const opts = { ...parts, missing };
  useEffect(() => { let live = true; api.packageInfo(kind, id, opts).then((r) => live && (setInfo(r), setErr(''))).catch((e) => live && setErr(e.message)); return () => { live = false; }; }, [kind, id, JSON.stringify(opts)]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = async () => {
    setBusy(true); setErr('');
    try { const r = await api.buildPackage(kind, id, opts); download(r.token, r.filename); toast('ZIP ready', `${r.filename} · ${size(r.size)}${r.cleared ? ` · ${r.cleared} file reference${r.cleared === 1 ? '' : 's'} cleared` : ''}`); onClose(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (<Modal title={`Share ${kind} “${name}” as ZIP`} onClose={onClose}>
    {!info && !err && <div className="spinner" />}
    {info && <div className="form">
      <div>{kind === 'group' ? <>The group <b>{info.name}</b> with its <b>{info.projects}</b> project{info.projects === 1 ? '' : 's'}</> : <>The project <b>{info.name}</b></>}: {info.files} files, about <b>{size(info.bytes)}</b>{leaving && info.fullBytes > info.bytes ? <> (of {size(info.fullBytes)} in full)</> : ''} before compression.</div>
      <div className="muted small">Nodes, settings, scenes and code are always included. Rendered videos, previews, run logs and webhook / MCP tokens are always left out. Whoever imports the ZIP gets their own copy.</div>
      <div className="row"><button className="ghost" onClick={() => setParts(NONE)}>Workflow only</button><button className="ghost" onClick={() => setParts(ALL)}>Everything</button></div>
      {PARTS.map(([k, label, hint]) => { const c = info.cats?.[k]; const empty = !c?.files; return (
        <label key={k} className="np-check"><input type="checkbox" checked={!!parts[k]} disabled={empty} onChange={(e) => setParts({ ...parts, [k]: e.target.checked })} />
          <span><b>{label}</b> {empty ? <span className="muted small">(none in this {kind})</span> : <>({c.files} · {size(c.bytes)})</>}<br /><span className="muted small">{hint}</span></span></label>); })}
      {leaving && <>
        <div className="muted small"><b>Nodes that point at a file that is not included:</b></div>
        <label className="np-check"><input type="checkbox" checked={missing === 'empty'} onChange={(e) => setMissing(e.target.checked ? 'empty' : 'prompt')} />
          <span><b>Leave them empty</b><br /><span className="muted small">{missing === 'empty' ? 'The file settings of those nodes are cleared in the ZIP, so they arrive as empty slots. Nobody is asked for files, and your file names do not travel.' : 'Off: the nodes keep their file names, and whoever imports the ZIP is told which files are missing so they can add them.'}</span></span></label></>}
      {err && <div className="err">{err}</div>}
      <button className="primary" disabled={busy} onClick={go}>{busy ? 'Building the ZIP…' : 'Create ZIP and download'}</button>
    </div>}
    {!info && err && <div className="err">{err}</div>}
  </Modal>);
}
