import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import Modal from './Modal.jsx';
import { toast } from '../lib/notify.jsx';

const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1e3)} kB`);
const download = (token, filename) => { const a = document.createElement('a'); a.href = `/api/package/download/${token}`; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); };

// Share a project or a whole group as one ZIP. kind: 'project' | 'group'.
export default function SharePackageDialog({ kind, id, name, onClose }) {
  const [info, setInfo] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { api.packageInfo(kind, id).then(setInfo).catch((e) => setErr(e.message)); }, [kind, id]);
  const go = async () => {
    setBusy(true); setErr('');
    try { const r = await api.buildPackage(kind, id); download(r.token, r.filename); toast('ZIP ready', `${r.filename} · ${size(r.size)}`); onClose(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (<Modal title={`Share ${kind} “${name}” as ZIP`} onClose={onClose}>
    {!info && !err && <div className="spinner" />}
    {info && <div className="form">
      <div>{kind === 'group' ? <>The group <b>{info.name}</b> with its <b>{info.projects}</b> project{info.projects === 1 ? '' : 's'}</> : <>The project <b>{info.name}</b></>}: {info.files} files, about {size(info.bytes)} before compression.</div>
      <div className="muted small">Includes nodes, settings, scenes, history and the project's media, transcripts, assets and examples{info.globals ? `, plus the ${info.globals} Global file${info.globals === 1 ? '' : 's'} they use` : ''}{info.clips ? `, and the ${info.clips} SceneClaw clip${info.clips === 1 ? '' : 's'} its nodes use` : ''}. Rendered videos, previews, run logs and webhook / MCP tokens are left out. Whoever imports the ZIP gets their own copy.</div>
      {err && <div className="err">{err}</div>}
      <button className="primary" disabled={busy} onClick={go}>{busy ? 'Building the ZIP…' : 'Create ZIP and download'}</button>
    </div>}
    {!info && err && <div className="err">{err}</div>}
  </Modal>);
}
