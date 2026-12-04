import React, { useEffect, useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';
import { api } from '../lib/api.js';
import { toast } from '../lib/notify.jsx';
import { bumpFiles } from '../lib/hooks.js';

// Files → Import from project: pick a group, then a project, browse its sections and folders (read-only), tick files, Import.
// Each file lands in the same section and folder of THIS project; a media file can bring its matching transcripts along.
const KINDS = [
  { id: 'videos', label: 'Media', icon: 'film' }, { id: 'transcripts', label: 'Transcripts', icon: 'transcript' },
  { id: 'examples', label: 'Examples', icon: 'image' }, { id: 'skills', label: 'Skills', icon: 'spark' }, { id: 'assets', label: 'Assets', icon: 'box' },
];
const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''); const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const size = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.ceil(b / 1e3))} kB`);
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

export default function ImportFromProject({ projectId, startKind = 'videos', onDone, onClose }) {
  const [groups, setGroups] = useState(null); const [projects, setProjects] = useState([]);
  const [group, setGroup] = useState(null); const [from, setFrom] = useState('');
  const [kind, setKind] = useState(KINDS.some((k) => k.id === startKind) ? startKind : 'videos'); const [cwd, setCwd] = useState('');
  const [files, setFiles] = useState({}); const [dirs, setDirs] = useState({}); // per kind, for the chosen project
  const [sel, setSel] = useState(new Map()); // `${kind}/${name}` -> { kind, name, size }
  const [withTr, setWithTr] = useState(true); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');

  useEffect(() => { Promise.all([api.groups(), api.projects()]).then(([g, p]) => {
    setGroups(g); setProjects(p);
    const mine = g.groups.find((x) => x.projects.includes(projectId)); setGroup(mine ? mine.id : '__ungrouped');
  }).catch((e) => setErr(e.message)); }, [projectId]);
  const name = (id) => projects.find((p) => p.id === id)?.name || id;
  const inGroup = useMemo(() => {
    if (!groups) return [];
    const ids = group === '__ungrouped' ? groups.ungrouped || [] : groups.groups.find((g) => g.id === group)?.projects || [];
    return ids.filter((id) => id !== projectId);
  }, [groups, group, projectId]);
  useEffect(() => { setFrom((f) => (inGroup.includes(f) ? f : inGroup[0] || '')); }, [inGroup]);
  useEffect(() => { // load every section of the chosen project (counts on the tabs, and switching tabs is instant)
    setFiles({}); setDirs({}); setSel(new Map()); setCwd(''); if (!from) return;
    let live = true; // a reply for a project that is no longer selected must not land in this one's lists
    const put = (set, id, v) => { if (live) set((m) => ({ ...m, [id]: v })); };
    for (const k of KINDS) {
      api.files(from, k.id).then((l) => put(setFiles, k.id, l)).catch(() => put(setFiles, k.id, []));
      api.folders(from, k.id).then((l) => put(setDirs, k.id, l.map((x) => x.path))).catch(() => put(setDirs, k.id, []));
    }
    return () => { live = false; };
  }, [from]);
  useEffect(() => { setCwd(''); }, [kind]);

  const list = files[kind]; const here = (list || []).filter((f) => parentOf(f.name) === cwd).sort((a, b) => natural(a.name, b.name));
  const subdirs = (dirs[kind] || []).filter((d) => parentOf(d) === cwd).sort(natural);
  const key = (f) => `${kind}/${f.name}`;
  const toggle = (f) => setSel((m) => { const n = new Map(m); if (n.has(key(f))) n.delete(key(f)); else n.set(key(f), { kind, name: f.name, size: f.size }); return n; });
  const allHere = here.length > 0 && here.every((f) => sel.has(key(f)));
  const toggleAll = () => setSel((m) => { const n = new Map(m); for (const f of here) { if (allHere) n.delete(key(f)); else n.set(key(f), { kind, name: f.name, size: f.size }); } return n; });
  const countIn = (k) => [...sel.values()].filter((x) => x.kind === k).length;
  const total = [...sel.values()].reduce((s, x) => s + (x.size || 0), 0);

  const go = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api.importFiles(projectId, { from, files: [...sel.values()].map(({ kind: k, name: n }) => ({ kind: k, name: n })), withTranscripts: withTr });
      const parts = [`${r.imported.length} imported`, r.skipped.length && `${r.skipped.length} already here`, r.renamed.length && `${r.renamed.length} renamed (a different file had the same name)`, r.missing.length && `${r.missing.length} not found`].filter(Boolean);
      toast(`Imported from ${name(from)}`, parts.join(' · ')); bumpFiles(); onDone?.(r); onClose();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (<Modal wide title="Import files from another project" onClose={onClose} className="imp-modal">
    {!groups ? <div className="muted small">Loading…</div> : (<>
      <div className="row imp-pick">
        <label className="inline">Group<select value={group || ''} onChange={(e) => setGroup(e.target.value)}>
          {groups.groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.projects.filter((p) => p !== projectId).length})</option>)}
          <option value="__ungrouped">Ungrouped ({(groups.ungrouped || []).filter((p) => p !== projectId).length})</option></select></label>
        <label className="inline grow">Project<select value={from} disabled={!inGroup.length} onChange={(e) => setFrom(e.target.value)}>
          {!inGroup.length && <option value="">No other project in this group</option>}
          {inGroup.map((id) => <option key={id} value={id}>{name(id)}</option>)}</select></label>
      </div>
      {from && <div className="imp-browser">
        <nav className="imp-cats">{KINDS.map((k) => <button key={k.id} className={`fe-cat ${kind === k.id ? 'on' : ''}`} onClick={() => setKind(k.id)}>
          <Icon name={k.icon} size={16} /><span className="fe-clab">{k.label}</span>{countIn(k.id) ? <em className="imp-selcount">{countIn(k.id)} ✓</em> : files[k.id] ? <em>{files[k.id].length}</em> : null}</button>)}</nav>
        <main className="imp-main">
          <div className="fe-crumb imp-crumb">
            <button className="fe-crumbseg" onClick={() => setCwd('')}><b>{KINDS.find((k) => k.id === kind).label}</b></button>
            {cwd && cwd.split('/').map((seg, i, a) => <React.Fragment key={i}><span className="fe-sep">›</span><button className="fe-crumbseg" onClick={() => setCwd(a.slice(0, i + 1).join('/'))}>{seg}</button></React.Fragment>)}
            {here.length > 0 && <label className="check imp-all"><input type="checkbox" checked={allHere} onChange={toggleAll} /> Select all here</label>}
          </div>
          {!list ? <div className="muted small">Loading…</div> : (<ul className="imp-list">
            {cwd && <li className="imp-row imp-dir" onClick={() => setCwd(parentOf(cwd))}><Icon name="up" size={15} /><span className="grow">..</span></li>}
            {subdirs.map((d) => <li key={d} className="imp-row imp-dir" onClick={() => setCwd(d)}><Icon name="folder" size={15} /><span className="grow">{baseOf(d)}</span>
              {(() => { const n = (list || []).filter((f) => f.name.startsWith(`${d}/`)).length; return <span className="muted small">{n} file{n === 1 ? '' : 's'}</span>; })()}<Icon name="chevron" size={13} /></li>)}
            {here.map((f) => <li key={f.name} className={`imp-row ${sel.has(key(f)) ? 'on' : ''}`} onClick={() => toggle(f)}>
              <input type="checkbox" checked={sel.has(key(f))} readOnly onClick={(e) => e.stopPropagation()} onChange={() => toggle(f)} />
              <span className="grow" title={f.name}>{baseOf(f.name)}</span><span className="muted small">{size(f.size)}</span></li>)}
            {!here.length && !subdirs.length && <li className="muted small imp-empty">{cwd ? 'This folder is empty.' : 'Nothing in this section.'}</li>}
          </ul>)}
        </main>
      </div>}
      {err && <div className="err">{err}</div>}
      <div className="row imp-foot">
        <label className="check" title="A media file brings the transcripts named like it (talk.mp4 → talk.srt, talk.words.srt)"><input type="checkbox" checked={withTr} onChange={(e) => setWithTr(e.target.checked)} /> Also import matching transcripts</label>
        <span className="grow muted small">{sel.size ? `${sel.size} file${sel.size === 1 ? '' : 's'} · ${size(total)} · same sections and folders in this project` : 'Tick the files to import.'}</span>
        {sel.size > 0 && <button className="ghost" onClick={() => setSel(new Map())}>Clear</button>}
        <button className="primary" disabled={!sel.size || busy} onClick={go}><Icon name="download" size={14} /> {busy ? 'Importing…' : `Import${sel.size ? ` ${sel.size}` : ''}`}</button>
      </div>
    </>)}
  </Modal>);
}
