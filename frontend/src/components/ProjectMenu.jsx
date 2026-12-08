import React, { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import Modal from './Modal.jsx';
import { toast } from '../lib/notify.jsx';
import { projectLink, videoLink, copyLink } from '../lib/links.js';
import SharePackageDialog from './SharePackage.jsx';

const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1e3)} kB`);

// Copy links (project, latest video) / rename / duplicate / clean up / delete the current project.
export default function ProjectMenu({ project, onChanged, onDeleted, onOpen }) {
  const [open, setOpen] = useState(false); const [dlg, setDlg] = useState(null); const ref = useRef();
  useEffect(() => { const h = (e) => !ref.current?.contains(e.target) && setOpen(false); window.addEventListener('mousedown', h); return () => window.removeEventListener('mousedown', h); }, []);
  if (!project) return null;
  const item = (label, fn, cls = '') => <button className={`menu-item ${cls}`} onClick={() => { setOpen(false); fn(); }}>{label}</button>;
  return (<div className="menu" ref={ref}>
    <button className="ghost" title="Project actions" onClick={() => setOpen(!open)}>⋯</button>
    {open && <div className="menu-pop">
      {item('Copy project link', () => copyLink(projectLink(project.id), 'Project link copied', 'Opening it shows this project in the studio.'))}
      {item('Copy link to latest video', () => copyLink(videoLink(project.id, 'latest'), 'Video link copied', 'One click downloads the newest render of this project, also after you render again.'))}
      {item('Rename…', () => setDlg('rename'))}
      {item('Duplicate…', () => setDlg('duplicate'))}
      {item('Share as ZIP…', () => setDlg('share'))}
      {item('Clean up disk space…', () => setDlg('cleanup'))}
      {item('Delete project…', () => setDlg('delete'), 'danger-text')}
    </div>}
    {dlg === 'rename' && <NameDialog title="Rename project" initial={project.name} action="Rename" onClose={() => setDlg(null)}
      onSubmit={async (name) => { await api.saveProject(project.id, { name }); onChanged(); toast('Project renamed', name); }} />}
    {dlg === 'duplicate' && <NameDialog title="Duplicate project" initial={`${project.name} (copy)`} action="Duplicate" note="Copies nodes, files, scenes and history. Run logs and rendered videos are not copied."
      onClose={() => setDlg(null)} onSubmit={async (name) => { const p = await api.duplicateProject(project.id, name); onChanged(); onOpen(p.id); toast('Project duplicated', name); }} />}
    {dlg === 'share' && <SharePackageDialog kind="project" id={project.id} name={project.name} onClose={() => setDlg(null)} />}
    {dlg === 'cleanup' && <Cleanup project={project} onClose={() => setDlg(null)} />}
    {dlg === 'delete' && <DeleteDialog project={project} onClose={() => setDlg(null)} onDeleted={onDeleted} />}
  </div>);
}

function NameDialog({ title, initial, action, note, onSubmit, onClose }) {
  const [name, setName] = useState(initial); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const go = async (e) => { e.preventDefault(); setBusy(true); try { await onSubmit(name.trim()); onClose(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return (<Modal title={title} onClose={onClose}><form onSubmit={go} className="form">
    <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />{note && <div className="muted small">{note}</div>}
    {err && <div className="err">{err}</div>}<button className="primary" disabled={!name.trim() || busy}>{action}</button></form></Modal>);
}

function Cleanup({ project, onClose }) {
  const [u, setU] = useState(null); const [sel, setSel] = useState(['renders', 'previews']); const [err, setErr] = useState('');
  const load = () => api.usage(project.id).then(setU).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const go = async () => { setErr(''); try { const r = await api.cleanup(project.id, sel); toast('Cleaned up', `Freed ${size(r.freed)}`); load(); } catch (e) { setErr(e.message); } };
  return (<Modal title={`Clean up “${project.name}”`} onClose={onClose}>{!u ? (err ? <div className="err">{err}</div> : <div className="spinner" />) : <div className="form">
    <div className="muted small">Project size: {size(u.total)} · source files: {size(Object.values(u.sources).reduce((a, b) => a + b, 0))} (never removed here)</div>
    {Object.entries(u.cleanable).map(([k, c]) => (<label key={k} className="check"><input type="checkbox" checked={sel.includes(k)} onChange={(e) => setSel(e.target.checked ? [...sel, k] : sel.filter((x) => x !== k))} />
      <span className="grow">{c.label}</span><span className="muted small">{size(c.bytes)}</span></label>))}
    {sel.includes('outputs') && <div className="hint small">Removing agent outputs means later agents lose the earlier design plans as context.</div>}
    {err && <div className="err">{err}</div>}
    <button className="primary" disabled={!sel.length} onClick={go}>Delete selected</button>
  </div>}</Modal>);
}

function DeleteDialog({ project, onClose, onDeleted }) {
  const [txt, setTxt] = useState(''); const [err, setErr] = useState('');
  const go = async () => { try { await api.deleteProject(project.id); toast('Project deleted', project.name); onClose(); onDeleted(); } catch (e) { setErr(e.message); } };
  return (<Modal title="Delete project" onClose={onClose}><div className="form">
    <div>This permanently deletes <b>{project.name}</b> and everything in its folder (videos, transcripts, scenes, renders). Global files are not affected.</div>
    <label>Type the project name to confirm<input autoFocus value={txt} onChange={(e) => setTxt(e.target.value)} /></label>
    {err && <div className="err">{err}</div>}
    <button className="danger" disabled={txt !== project.name} onClick={go}>Delete forever</button></div></Modal>);
}
