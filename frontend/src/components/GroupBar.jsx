import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { api, importPackage } from '../lib/api.js';
import SharePackageDialog from './SharePackage.jsx';
import Modal from './Modal.jsx';
import { toast } from '../lib/notify.jsx';

export const NONE = '__ungrouped';

// Group picker (header) + group actions menu.  Data lives in the backend's group_config.json.
export function GroupPicker({ data, active, setActive, projectId, onChanged, onImported }) {
  const [open, setOpen] = useState(false); const [dlg, setDlg] = useState(null); const ref = useRef(); const pick = useRef(); const [pct, setPct] = useState(null);
  useEffect(() => { const h = (e) => !ref.current?.contains(e.target) && setOpen(false); window.addEventListener('mousedown', h); return () => window.removeEventListener('mousedown', h); }, []);
  const groups = data?.groups || []; const cur = groups.find((g) => g.id === active);
  const item = (label, fn, cls = '') => <button className={`menu-item ${cls}`} onClick={() => { setOpen(false); fn(); }}>{label}</button>;
  const save = async (next, msg) => { try { await api.saveGroups(next); await onChanged(); if (msg) toast(msg); } catch (e) { toast('Group error', e.message, 'error'); } };
  const move = async (g) => { try { await api.assignProject(projectId, g); await onChanged(); setActive(g ?? NONE); } catch (e) { toast('Group error', e.message, 'error'); } };
  // a ZIP made by "Share as ZIP": a group arrives as a new group, a project joins the group that is open
  const doImport = async (file) => {
    if (!file) return; setPct(0);
    try {
      const r = await importPackage(file, setPct, active && active !== NONE ? active : ''); await onChanged();
      if (r.group) setActive(r.group.id);
      toast(r.kind === 'group' ? 'Group imported' : 'Project imported', `${r.projects.map((p) => p.name).join(', ')}${r.addedGlobal.length ? ` · ${r.addedGlobal.length} Global file${r.addedGlobal.length === 1 ? '' : 's'} added` : ''}${r.addedClips?.length ? ` · ${r.addedClips.length} SceneClaw clip${r.addedClips.length === 1 ? '' : 's'} added` : ''}`);
      if (r.missingFiles?.length) toast('Some files are not in this ZIP', `${r.missingFiles.length} node setting${r.missingFiles.length === 1 ? '' : 's'} point at files that were left out (${[...new Set(r.missingFiles.map((m) => m.name))].slice(0, 4).join(', ')}${new Set(r.missingFiles.map((m) => m.name)).size > 4 ? ', …' : ''}). Add them in Files and pick them in the nodes.`, 'error');
      else if (r.left?.length) toast('Imported without', `${r.left.join(', ')}: the nodes that used them are empty slots, pick your own files.`);
      onImported?.(r);
    } catch (e) { toast('Could not import the ZIP', e.message, 'error'); } finally { setPct(null); if (pick.current) pick.current.value = ''; }
  };
  return (<div className="menu" ref={ref}>
    <input ref={pick} type="file" accept=".zip,application/zip" hidden onChange={(e) => doImport(e.target.files?.[0])} />
    <select value={active || NONE} title="Project group" onChange={(e) => setActive(e.target.value)}>
      {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      <option value={NONE}>Ungrouped{data?.ungrouped?.length ? ` (${data.ungrouped.length})` : ''}</option>
    </select>
    {cur && <button className="ghost grp-manage" title="Rename this group" aria-label="Rename group" onClick={() => setDlg('rename')}><Icon name="edit" /></button>}
    <button className="ghost grp-manage" title="Create, rename, delete groups · move this project · share / import ZIPs" onClick={() => setOpen(!open)}>{pct != null ? `Importing ${Math.round(pct * 100)}%` : 'Manage'}</button>
    {open && <div className="menu-pop">
      {item('New group…', () => setDlg('new'))}
      {cur && item('Rename group…', () => setDlg('rename'))}
      {cur && item('Share group as ZIP…', () => setDlg('share'))}
      {item('Import project / group ZIP…', () => pick.current?.click())}
      {cur && item('Delete group (keeps projects)', () => save({ groups: groups.filter((g) => g.id !== cur.id) }, 'Group deleted').then(() => setActive(NONE)), 'danger-text')}
      {projectId && <div className="menu-group">Move current project to</div>}
      {projectId && groups.map((g) => <button key={g.id} className={`menu-item ${g.projects.includes(projectId) ? 'active' : ''}`} onClick={() => { setOpen(false); move(g.id); }}>{g.name}</button>)}
      {projectId && item('Ungrouped', () => move(null))}
    </div>}
    {dlg === 'share' && cur && <SharePackageDialog kind="group" id={cur.id} name={cur.name} onClose={() => setDlg(null)} />}
    {(dlg === 'new' || dlg === 'rename') && <NameDlg title={dlg === 'new' ? 'New group' : 'Rename group'} initial={dlg === 'new' ? '' : cur.name} onClose={() => setDlg(null)}
      onSubmit={async (name) => {
        if (dlg === 'new') { // the server picks the id (its own slug rule): select the group it reports back, not a guess
          const old = new Set(groups.map((g) => g.id)); const out = await api.saveGroups([...groups, { name, projects: [] }]); await onChanged();
          const made = (out?.groups || []).find((g) => !old.has(g.id)); if (made) setActive(made.id); }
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
export function ProjectTabs({ projects, activeId, onSelect, onRename, after, right, more }) {
  const list = useRef(); const [edit, setEdit] = useState(null); // { id, value }
  const cancelled = useRef(false); // Esc: the blur that follows must not save
  const commit = async () => { const e = edit; setEdit(null); if (cancelled.current) { cancelled.current = false; return; } const p = projects.find((x) => x.id === e?.id); const name = e?.value.trim(); if (p && name && name !== p.name) { try { await onRename(p.id, name); } catch (x) { toast('Rename failed', x.message, 'error'); } } };
  // bring the active tab into view; the sticky "+ New project" button covers the strip's right end, so keep the tab left of it
  useEffect(() => {
    const l = list.current; const b = l?.querySelector('.ptab.on'); if (!b) return;
    const lr = l.getBoundingClientRect(), br = b.getBoundingClientRect(); const nr = l.querySelector('.ptabs-new')?.getBoundingClientRect();
    const right = nr && nr.left > lr.left ? Math.min(lr.right, nr.left) : lr.right;
    if (br.right > right) l.scrollLeft += br.right - right + 8; else if (br.left < lr.left) l.scrollLeft -= lr.left - br.left + 8;
  }, [activeId, projects.length]);
  return (<nav className="ptabs">
    <div className="ptabs-list" ref={list}>
      {projects.map((p) => (edit?.id === p.id
        ? <input key={p.id} className="ptab-edit" autoFocus value={edit.value} maxLength={80} onChange={(e) => setEdit({ ...edit, value: e.target.value })} onFocus={(e) => e.target.select()}
            onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { cancelled.current = true; setEdit(null); } }} />
        : <div key={p.id} className={`ptab ${p.id === activeId ? 'on' : ''}`}>
            <button className="ptab-main" title={`${p.name} — double-click to rename`} onClick={() => onSelect(p.id)} onDoubleClick={() => { if (onRename) { cancelled.current = false; setEdit({ id: p.id, value: p.name }); } }}>{p.name}</button>
            {more && more(p)}
          </div>))}
      {!projects.length && <span className="muted small ptabs-empty">No projects in this group yet.</span>}
      <span className="ptabs-new">{after}</span>
    </div>
    {right && <div className="ptabs-right">{right}</div>}
  </nav>);
}
