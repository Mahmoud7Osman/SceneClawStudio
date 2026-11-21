import React, { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import Modal from './Modal.jsx';
import { toast } from '../lib/notify.jsx';

export const NONE = '__ungrouped';

// Group picker (header) + group actions menu.  Data lives in the backend's group_config.json.
export function GroupPicker({ data, active, setActive, projectId, onChanged }) {
  const [open, setOpen] = useState(false); const [dlg, setDlg] = useState(null); const ref = useRef();
  useEffect(() => { const h = (e) => !ref.current?.contains(e.target) && setOpen(false); window.addEventListener('mousedown', h); return () => window.removeEventListener('mousedown', h); }, []);
  const groups = data?.groups || []; const cur = groups.find((g) => g.id === active);
  const item = (label, fn, cls = '') => <button className={`menu-item ${cls}`} onClick={() => { setOpen(false); fn(); }}>{label}</button>;
  const save = async (next, msg) => { try { await api.saveGroups(next); await onChanged(); if (msg) toast(msg); } catch (e) { toast('Group error', e.message, 'error'); } };
  const move = async (g) => { try { await api.assignProject(projectId, g); await onChanged(); setActive(g ?? NONE); } catch (e) { toast('Group error', e.message, 'error'); } };
  return (<div className="menu" ref={ref}>
    <select value={active || NONE} title="Project group" onChange={(e) => setActive(e.target.value)}>
      {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      <option value={NONE}>Ungrouped{data?.ungrouped?.length ? ` (${data.ungrouped.length})` : ''}</option>
    </select>
    {cur && <button className="ghost grp-manage" title="Rename this group" aria-label="Rename group" onClick={() => setDlg('rename')}>✎</button>}
    <button className="ghost grp-manage" title="Create, rename, delete groups · move this project" onClick={() => setOpen(!open)}>Manage</button>
    {open && <div className="menu-pop">
      {item('New group…', () => setDlg('new'))}
      {cur && item('Rename group…', () => setDlg('rename'))}
      {cur && item('Delete group (keeps projects)', () => save({ groups: groups.filter((g) => g.id !== cur.id) }, 'Group deleted').then(() => setActive(NONE)), 'danger-text')}
      {projectId && <div className="menu-group">Move current project to</div>}
      {projectId && groups.map((g) => <button key={g.id} className={`menu-item ${g.projects.includes(projectId) ? 'active' : ''}`} onClick={() => { setOpen(false); move(g.id); }}>{g.name}</button>)}
      {projectId && item('Ungrouped', () => move(null))}
    </div>}
    {dlg && <NameDlg title={dlg === 'new' ? 'New group' : 'Rename group'} initial={dlg === 'new' ? '' : cur.name} onClose={() => setDlg(null)}
      onSubmit={async (name) => {
        if (dlg === 'new') { const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'group'; await api.saveGroups([...groups, { id, name, projects: [] }]); await onChanged(); setActive(groups.some((g) => g.id === id) ? `${id}-2` : id); }
        else { await api.saveGroups(groups.map((g) => (g.id === cur.id ? { ...g, name } : g))); await onChanged(); }
      }} />}
  </div>);
}

function NameDlg({ title, initial, onSubmit, onClose }) {
  const [name, setName] = useState(initial); const [err, setErr] = useState('');
  const go = async (e) => { e.preventDefault(); try { await onSubmit(name.trim()); onClose(); } catch (x) { setErr(x.message); } };
  return (<Modal title={title} onClose={onClose}><form onSubmit={go} className="form">
    <input autoFocus placeholder="Group name" value={name} onChange={(e) => setName(e.target.value)} />
    {err && <div className="err">{err}</div>}<button className="primary" disabled={!name.trim()}>Save</button></form></Modal>);
}

// Horizontal project tabs of the active group.
export function ProjectTabs({ projects, activeId, onSelect, onRename, after, right }) {
  const list = useRef(); const [edit, setEdit] = useState(null); // { id, value }
  const commit = async () => { const e = edit; setEdit(null); const p = projects.find((x) => x.id === e?.id); const name = e?.value.trim(); if (p && name && name !== p.name) { try { await onRename(p.id, name); } catch (x) { toast('Rename failed', x.message, 'error'); } } };
  useEffect(() => { list.current?.querySelector('button.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [activeId, projects.length]);
  return (<nav className="ptabs">
    <div className="ptabs-list" ref={list}>
      {projects.map((p) => (edit?.id === p.id
        ? <input key={p.id} className="ptab-edit" autoFocus value={edit.value} maxLength={80} onChange={(e) => setEdit({ ...edit, value: e.target.value })} onFocus={(e) => e.target.select()}
            onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEdit(null); }} />
        : <button key={p.id} className={p.id === activeId ? 'on' : ''} title={`${p.name} — double-click to rename`} onClick={() => onSelect(p.id)} onDoubleClick={() => onRename && setEdit({ id: p.id, value: p.name })}>{p.name}</button>))}
      {!projects.length && <span className="muted small ptabs-empty">No projects in this group yet.</span>}
      <span className="ptabs-new">{after}</span>
    </div>
    <div className="ptabs-right">{right}</div>
  </nav>);
}
