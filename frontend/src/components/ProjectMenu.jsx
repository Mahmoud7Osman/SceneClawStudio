import React, { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { createPortal } from 'react-dom';
import Modal, { useEscLayer } from './Modal.jsx';
import { toast } from '../lib/notify.jsx';
import { projectLink, videoLink, copyLink } from '../lib/links.js';
import SharePackageDialog, { PARTS, size } from './SharePackage.jsx';

// Copy links (project, latest video) / rename / duplicate / share / clean up / delete a project. It is the "⋯" at the end of a project tab and acts on THAT
// tab's project, open or not. The pop-up is a portal (the tab strip scrolls and would clip it).
export default function ProjectMenu({ project, onChanged, onDeleted, onOpen }) {
  const [pos, setPos] = useState(null); const [dlg, setDlg] = useState(null); const btn = useRef(); const pop = useRef(); const open = !!pos;
  useEscLayer(() => setPos(null), open);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!pop.current?.contains(e.target) && !btn.current?.contains(e.target)) setPos(null); };
    const close = () => setPos(null);
    window.addEventListener('mousedown', down); window.addEventListener('resize', close); window.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, [open]);
  if (!project) return null;
  const toggle = (e) => { e.stopPropagation(); if (open) return setPos(null); const r = btn.current.getBoundingClientRect(); setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - 248)) }); };
  const item = (label, fn, cls = '') => <button className={`menu-item ${cls}`} role="menuitem" onClick={() => { setPos(null); fn(); }}>{label}</button>;
  return (<>
    <button ref={btn} className="ptab-more" title={`More options for “${project.name}”`} aria-label={`More options for ${project.name}`} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>⋯</button>
    {open && createPortal(<div ref={pop} className="menu-pop ptab-pop" role="menu" style={{ position: 'fixed', top: pos.top, left: pos.left, right: 'auto' }}>
      {item('Copy project link', () => copyLink(projectLink(project.id), 'Project link copied', 'Opening it shows this project in the studio.'))}
      {item('Copy link to latest video', () => copyLink(videoLink(project.id, 'latest'), 'Video link copied', 'One click downloads the newest render of this project, also after you render again.'))}
      {item('Rename…', () => setDlg('rename'))}
      {item('Duplicate…', () => setDlg('duplicate'))}
      {item('Share as ZIP…', () => setDlg('share'))}
      {item('Clean up disk space…', () => setDlg('cleanup'))}
      {item('Delete project…', () => setDlg('delete'), 'danger-text')}
    </div>, document.body)}
    {dlg === 'rename' && <NameDialog title="Rename project" initial={project.name} action="Rename" onClose={() => setDlg(null)}
      onSubmit={async (name) => { await api.saveProject(project.id, { name }); onChanged(project.id); toast('Project renamed', name); }} />}
    {dlg === 'duplicate' && <DuplicateDialog project={project} onClose={() => setDlg(null)}
      onSubmit={async (name, parts) => { const p = await api.duplicateProject(project.id, name, parts); onChanged(project.id); onOpen(p.id); toast('Project duplicated', name); }} />}
    {dlg === 'share' && <SharePackageDialog kind="project" id={project.id} name={project.name} onClose={() => setDlg(null)} />}
    {dlg === 'cleanup' && <Cleanup project={project} onClose={() => setDlg(null)} />}
    {dlg === 'delete' && <DeleteDialog project={project} onClose={() => setDlg(null)} onDeleted={() => onDeleted(project.id)} />}
  </>);
}

// What a copy contains. Everything = the whole project (run logs and rendered videos are never copied); Workflow only = nodes, settings, scenes, code
// and skills. The Global files and clips are shared on this computer, so they are never copied and the nodes keep pointing at them.
const DUP = ['videos', 'transcripts', 'assets', 'examples', 'outputs', 'history'];
const DUP_PARTS = PARTS.filter(([k]) => DUP.includes(k));
const ALL = Object.fromEntries(DUP.map((k) => [k, true])); const NONE = Object.fromEntries(DUP.map((k) => [k, false]));
function DuplicateDialog({ project, onSubmit, onClose }) {
  const [name, setName] = useState(`${project.name} (copy)`); const [parts, setParts] = useState(ALL); const [info, setInfo] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; api.packageInfo('project', project.id, {}).then((r) => live && setInfo(r)).catch(() => live && setInfo({ cats: {} })); return () => { live = false; }; }, [project.id]);
  const left = DUP_PARTS.filter(([k]) => !parts[k]);
  const go = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await onSubmit(name.trim(), parts); onClose(); } catch (x) { setErr(x.message); setBusy(false); } };
  return (<Modal title="Duplicate project" onClose={onClose}><form onSubmit={go} className="form">
    <input autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-label="Name of the copy" />
    <div className="row"><button type="button" className="ghost" onClick={() => setParts(NONE)}>Workflow only</button><button type="button" className="ghost" onClick={() => setParts(ALL)}>Everything</button></div>
    {DUP_PARTS.map(([k, label, hint]) => { const c = info?.cats?.[k]; const empty = info && !c?.files; return (
      <label key={k} className="np-check"><input type="checkbox" checked={!!parts[k]} disabled={empty} onChange={(e) => setParts({ ...parts, [k]: e.target.checked })} />
        <span><b>{label}</b> {!info ? null : empty ? <span className="muted small">(none in this project)</span> : <>({c.files} · {size(c.bytes)})</>}<br /><span className="muted small">{hint}</span></span></label>); })}
    <div className="muted small">Nodes, settings, scenes, code and skills are always copied. Run logs and rendered videos are not.{left.length ? ' Nodes that point at a file that is not copied become empty slots.' : ''}</div>
    {err && <div className="err">{err}</div>}<button className="primary" disabled={!name.trim() || busy}>{busy ? 'Duplicating…' : left.length ? 'Duplicate (workflow only)' : 'Duplicate'}</button></form></Modal>);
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
