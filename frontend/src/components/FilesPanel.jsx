import React, { useEffect, useMemo, useRef, useState } from 'react';
import './files-explorer.css';
import Icon from './Icon.jsx';
import { createPortal } from 'react-dom';
import { api, runsApi, uploadWithProgress, mediaUrl } from '../lib/api.js';
import { bumpFiles } from '../lib/hooks.js';
import { groupFiles, routeFile, isImage, isAudio, isVideo, kindOfFile, moveTargets, ICON } from '../lib/fileGroups.js';
import { refsTo } from '../lib/mediaRefs.js';
import TranscriptBrowser from './TranscriptBrowser.jsx';
import { MdModal } from './Markdown.jsx';
import MediaPreview from './MediaPreview.jsx';
import GlbInspector from './GlbInspector.jsx';
import PresentationViewer, { isDeck } from './PresentationViewer.jsx';
import ClipsList from './ClipsList.jsx';
import { PresetsList } from './NodePresets.jsx';
import { toast } from '../lib/notify.jsx';
import ImportFromProject from './ImportFromProject.jsx';
import { useEscLayer } from './Modal.jsx';

const KINDS = [
  { id: 'videos', label: 'Media', icon: 'media', hint: 'Video or audio sources' },
  { id: 'transcripts', label: 'Transcripts', icon: 'transcript', hint: '.srt .vtt, or word-level .words.srt' },
  { id: 'examples', label: 'Examples', icon: 'image', hint: 'Reference images of the look you want' },
  { id: 'skills', label: 'Skills', icon: 'spark', hint: 'Markdown the agents follow' },
  { id: 'assets', label: 'Assets', icon: 'box', hint: 'Logos, audio, images, 3D for this project' },
  { id: 'global', label: 'Global', icon: 'globe', hint: 'Shared by every project' },
];
const HELP = {
  videos: 'Source media: video (mp4, mov, webm…) or audio-only (mp3, wav, m4a…). Run a tool (e.g. parakeet) on a file to create its transcript.',
  transcripts: '.srt / .vtt / .json give exact timing; .txt is mapped approximately. “.words.srt” has one cue, and so a time, for every word.',
  skills: 'Skill files (.md) the agents follow. Click one to read it. Attach them with a Skill node (on Start to share with every node).',
  examples: 'Reference images of the look you want. Attach them to nodes.',
  assets: 'Logos, audio, images the agents may use in this project.',
  global: 'Your favourite assets, shared by every project (the global/ folder of your SceneClaw data folder).',
};
const pvType = (n) => (isVideo(n) ? 'video' : isAudio(n) ? 'audio' : isImage(n) ? 'image' : null);
const isGlb = (n) => /\.(glb|gltf)$/i.test(n);
const size = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1e3)} kB`);
const stemOf = (n) => n.replace(/\.[^.]+$/, ''); const extOf = (n) => n.match(/\.[^./]+$/)?.[0] || '';
// files and folders are named by their path inside the category: "logos/dark/acme.png"
const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''); const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const store = { get: () => { try { return JSON.parse(localStorage.getItem('sf.files.closed') || '{}'); } catch { return {}; } }, set: (v) => { try { localStorage.setItem('sf.files.closed', JSON.stringify(v)); } catch { /* private mode */ } } };

// Files tab: "+ Files" (browse, or drop anywhere), a compact category row, and tidy collapsible groups.
export default function FilesPanel({ projectId, nodes = [], runs, openRun, appendNodes, onAddClip, onAddPreset, onRenamed, onMoved, onRelocated, incoming }) {
  const [kind, setKind] = useState('videos'); const [files, setFiles] = useState([]); const [counts, setCounts] = useState({});
  const [uploads, setUploads] = useState({}); const [err, setErr] = useState(''); const [drag, setDrag] = useState(false); const [browse, setBrowse] = useState(null); const [mdView, setMdView] = useState(null); const [glb, setGlb] = useState(null); const [pv, setPv] = useState(null); const [deckView, setDeckView] = useState(null);
  const [closed, setClosed] = useState(store.get); const [help, setHelp] = useState(false);
  const [q, setQ] = useState(''); const [sel, setSel] = useState(null); const [sort, setSort] = useState({ key: 'name', dir: 1 });
  const [view, setViewRaw] = useState(() => { try { return localStorage.getItem('sf.files.view') || 'list'; } catch { return 'list'; } });
  const setView = (v) => { setViewRaw(v); try { localStorage.setItem('sf.files.view', v); } catch { /* private mode */ } };
  const [mv, setMv] = useState(null); const [dragFile, setDragFile] = useState(null); const [dropOn, setDropOn] = useState(null); // move menu { name, x, y } / the row being dragged / the category under it
  const [rn, setRn] = useState(null); // rename editor: { name, value, withTr, twins, busy }
  // folders: the open folder of each category, the folders that exist, the "new folder" / folder rename editors, the folder under a drag
  const [dirs, setDirs] = useState([]); const [cwdOf, setCwdOf] = useState({}); const cwd = cwdOf[kind] || ''; const setCwd = (p) => { setCwdOf((m) => ({ ...m, [kind]: p })); setSel(null); };
  const [newDir, setNewDir] = useState(null); const [rnDir, setRnDir] = useState(null); const [dropDir, setDropDir] = useState(null);
  // Global's saved items (node presets, SceneClaw clips, saved templates): not files, but filed into Global's folders by their `folder` field
  const [importing, setImporting] = useState(false); // the Import-from-project dialog
  const [saved, setSaved] = useState({ presets: null, clips: null }); const [smv, setSmv] = useState(null); // smv: move menu for one saved item
  const loadSaved = () => Promise.all([api.presets().catch(() => []), api.clips().catch(() => [])]).then(([presets, clips]) => setSaved({ presets, clips }));
  const scopeOf = (k) => (k === 'global' ? 'global' : projectId); const sub = (k) => (k === 'global' ? 'x' : k);
  // load() reads the category shown NOW (not the one of the render that created it) and drops an answer that arrives after the tab changed
  const kindRef = useRef(kind); kindRef.current = kind;
  const load = () => { const k = kindRef.current; return Promise.all([api.files(scopeOf(k), k === 'global' ? '' : k), api.folders(scopeOf(k), k === 'global' ? '' : k)])
    .then(([f, d]) => { if (kindRef.current !== k) return; setFiles(f); const ds = d.map((x) => x.path); setDirs(ds); setCwdOf((m) => (m[k] && !ds.includes(m[k]) ? { ...m, [k]: '' } : m)); }).catch((e) => setErr(e.message)); };
  const loadCounts = () => Promise.all(KINDS.map((k) => api.files(scopeOf(k.id), k.id === 'global' ? '' : k.id).then((l) => [k.id, l.length]).catch(() => [k.id, 0]))).then((e) => setCounts(Object.fromEntries(e)));
  const refresh = () => { load(); loadCounts(); if (kindRef.current === 'global') loadSaved(); }; // a renamed Global folder takes its saved items along
  useEffect(() => { load(); setRn(null); setSel(null); setQ(''); setNewDir(null); setRnDir(null); if (kind === 'global') loadSaved(); }, [kind, projectId]);
  useEffect(() => { loadCounts(); }, [projectId]);
  const toolSig = runs.filter((r) => r.kind === 'tool').map((r) => r.id + r.status).join();
  useEffect(() => { refresh(); bumpFiles(); }, [toolSig]);
  const picker = useRef(); const pickFor = useRef(null);

  // dest: a category id, or null = sort every file by its type. Files that land in the category on screen go into its open folder (or `dir`).
  const upload = async (list, dest, dir) => {
    setErr(''); const dests = new Set();
    await Promise.all([...list].map(async (f) => {
      const k = dest || routeFile(f.name, kind); dests.add(k);
      try { await uploadWithProgress(scopeOf(k), sub(k), f, (p) => setUploads((u) => ({ ...u, [f.name]: p })), dir ?? (k === kind ? cwd : '')); }
      catch (e) { setErr(`${f.name}: ${e.message}`); }
      finally { setUploads((u) => { const { [f.name]: _, ...rest } = u; return rest; }); }
    }));
    if (dests.size === 1 && !dests.has(kind)) setKind([...dests][0]); else load();
    loadCounts(); bumpFiles();
  };
  // paste images straight from the clipboard (screenshots etc.) while the Files tab is open
  const pasteRef = useRef(); pasteRef.current = (files) => upload(files, ['examples', 'assets', 'global'].includes(kind) ? kind : 'examples');
  useEffect(() => {
    const onPaste = (e) => {
      const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const imgs = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter(Boolean);
      if (!imgs.length) return; e.preventDefault();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      pasteRef.current(imgs.map((f, i) => new File([f], `pasted-${stamp}${imgs.length > 1 ? `-${i + 1}` : ''}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*/, '')}`, { type: f.type })));
    };
    document.addEventListener('paste', onPaste); return () => document.removeEventListener('paste', onPaste);
  }, []);
  const choose = (k) => { pickFor.current = k; picker.current?.click(); };
  useEffect(() => { if (incoming?.files?.length) upload(incoming.files, null); }, [incoming?.n]); // files dropped on the "+ Files" button while the panel was closed

  const remove = async (f) => { if (!confirm(`Delete ${f.name}? This cannot be undone.`)) return; try { await api.remove(scopeOf(kind), sub(kind), f.name); } catch (e) { setErr(e.message); } refresh(); bumpFiles(); };

  // ---- folders ----
  const title = (n) => n.data?.title || n.data?.name || n.type;
  const inside = (d) => files.filter((f) => f.name.startsWith(`${d}/`));
  const makeDir = async () => {
    const name = (newDir || '').trim(); if (!name) { setNewDir(null); return; }
    try { const r = await api.createFolder(scopeOf(kind), sub(kind), cwd, name); setNewDir(null); await load(); setCwd(r.path); } catch (e) { setErr(e.message); }
  };
  // move / rename a file or folder inside this category; the nodes that point at the moved files follow them
  const relocate = async (from, to) => {
    setErr(''); if (!to || to === from) return;
    try { const r = await api.relocate(scopeOf(kind), sub(kind), from, to); if (r.moved?.length) onRelocated?.(r.moved); setSel(null); refresh(); bumpFiles(); return true; }
    catch (e) { setErr(e.message); return false; }
  };
  const moveInto = (src, target) => { const to = [target, baseOf(src)].filter(Boolean).join('/'); if (to !== src && target !== src && !target.startsWith(`${src}/`)) relocate(src, to); };
  const saveDirName = async () => { const r = rnDir; if (!r) return; const v = r.value.trim(); if (!v || v === baseOf(r.path)) { setRnDir(null); return; } if (await relocate(r.path, [parentOf(r.path), v].filter(Boolean).join('/'))) setRnDir(null); };
  const removeDir = async (d) => {
    const list = inside(d); const used = [...new Set(list.flatMap((f) => { const r = refsTo(nodes, kind, f.name); return [...r.linked, ...r.direct].map(title); }))];
    const msg = `Delete the folder “${baseOf(d)}”${list.length ? ` and the ${list.length} file${list.length === 1 ? '' : 's'} in it` : ''}? This cannot be undone.`
      + (used.length ? `\n\nUsed by ${used.slice(0, 4).join(', ')}${used.length > 4 ? '…' : ''}: those nodes will lose their files.` : '') + (kind === 'global' && list.length ? '\n\nGlobal files are shared: other projects that use them lose them too.' : '');
    if (!confirm(msg)) return;
    try { await api.removeFolder(scopeOf(kind), sub(kind), d); if (cwd === d || cwd.startsWith(`${d}/`)) setCwd(parentOf(d)); } catch (e) { setErr(e.message); }
    refresh(); bumpFiles();
  };
  // a drop on a folder (or a breadcrumb): a row dragged from this category moves in, files from the computer upload into it
  const fileSaved = async (item, folder) => {
    setSmv(null); setErr('');
    try { await api.setSavedFolder(item.kind, item.id, folder); await loadSaved(); toast('Moved', `${item.name || 'Item'} → ${folder ? folder.split('/').join(' › ') : 'Global (top)'}`); } catch (e) { setErr(e.message); }
  };
  const dropOnDir = (e, target) => {
    const sv = kind === 'global' && e.dataTransfer.getData('application/x-sf-saved');
    if (sv) { e.preventDefault(); e.stopPropagation(); setDropDir(null); const x = JSON.parse(sv); const it = [...(saved.presets || []).map((p) => ({ ...p, kind: 'preset' })), ...(saved.clips || []).map((c) => ({ ...c, kind: 'clip' }))].find((i) => i.kind === x.kind && i.id === x.id); fileSaved({ ...x, name: it?.name }, target); return; }
    const raw = e.dataTransfer.getData('application/x-sf-file');
    if (raw) { const x = JSON.parse(raw); if (x.from !== kind) return; e.preventDefault(); e.stopPropagation(); setDropDir(null); setDragFile(null); moveInto(x.folder ?? x.name, target); return; }
    if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); setDropDir(null); setDrag(false); upload(e.dataTransfer.files, kind, target); }
  };
  const dirDrag = (target) => ({
    onDragOver: (e) => { const t = e.dataTransfer.types; if (kind === 'global' && t.includes('application/x-sf-saved')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; setDropDir(target); return; } if (t.includes('application/x-sf-file') ? !!dragFile && dragFile !== `d:${target}` && !(dragFile.startsWith('d:') && target.startsWith(`${dragFile.slice(2)}/`)) : t.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = t.includes('Files') ? 'copy' : 'move'; setDropDir(target); } },
    onDragLeave: () => setDropDir((d) => (d === target ? null : d)), onDrop: (e) => dropOnDir(e, target),
  });

  // ---- move to another category (only where the file's type belongs: media never becomes a transcript) ----
  const catLabel = (id) => KINDS.find((k) => k.id === id)?.label || id;
  const doMove = async (name, from, to) => {
    setMv(null); setErr('');
    const { linked, direct } = refsTo(nodes, from, name); const title = (n) => n.data?.title || n.data?.name || n.type;
    if (linked.length || direct.length) {
      const msg = `${name} is used by ${[...linked, ...direct].map(title).slice(0, 4).join(', ')}${linked.length + direct.length > 4 ? '…' : ''}.\n` + (direct.length ? `${direct.length > 1 ? 'Nodes' : 'The node'} holding it directly (${direct.map(title).join(', ')}) will lose the file. ` : '') + (linked.length ? 'Other links will follow the file to its new category. ' : '') + '\nMove it anyway?';
      if (!confirm(msg)) return;
    }
    try { await api.moveFile(projectId, { kind: from, name, to }); onMoved?.({ from, to, name }); setSel(null); refresh(); bumpFiles(); }
    catch (e) { setErr(e.message); }
  };
  const openMove = (e, f, folder = false) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMv((m) => (m?.name === f.name ? null : { name: f.name, folder, x: Math.max(8, Math.min(r.right - 210, window.innerWidth - 220)), y: Math.min(r.bottom + 4, window.innerHeight - 320) })); };
  useEffect(() => { if (!smv) return undefined; const close = () => setSmv(null); window.addEventListener('mousedown', close); return () => window.removeEventListener('mousedown', close); }, [smv]);
  useEffect(() => { if (!mv) return undefined; const close = () => setMv(null); window.addEventListener('mousedown', close); return () => window.removeEventListener('mousedown', close); }, [mv]);
  useEscLayer(() => setSmv(null), !!smv); useEscLayer(() => setMv(null), !!mv); // Esc closes the menu only, not the Files window under it

  // ---- rename (media only) ----
  const startRename = async (f) => {
    setRn({ name: f.name, value: stemOf(baseOf(f.name)), withTr: true, twins: [], busy: false });
    api.mediaTranscripts(projectId, f.name).then((r) => setRn((s) => (s && s.name === f.name ? { ...s, twins: r.transcripts } : s))).catch(() => {});
  };
  const saveRename = async () => {
    if (!rn || !rn.value.trim()) return; setErr(''); setRn({ ...rn, busy: true });
    try {
      const r = await api.renameMedia(projectId, { from: rn.name, to: rn.value, renameTranscripts: rn.withTr && rn.twins.length > 0 });
      if (r.renamed?.length) onRenamed?.(r.renamed);
      setRn(null); refresh(); bumpFiles();
    } catch (e) { setErr(e.message); setRn((s) => s && { ...s, busy: false }); }
  };

  const shown = useMemo(() => { const n = q.trim().toLowerCase(); return n ? files.filter((f) => f.name.toLowerCase().includes(n)) : files.filter((f) => parentOf(f.name) === cwd); }, [files, q, cwd]);
  const shownDirs = useMemo(() => { const n = q.trim().toLowerCase(); return (n ? dirs.filter((d) => d.toLowerCase().includes(n)) : dirs.filter((d) => parentOf(d) === cwd)).sort(natural); }, [dirs, q, cwd]);
  const groups = useMemo(() => {
    const cmp = { name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }), size: (a, b) => a.size - b.size, mtime: (a, b) => (a.mtime || 0) - (b.mtime || 0), type: (a, b) => extOf(a.name).localeCompare(extOf(b.name)) || a.name.localeCompare(b.name) }[sort.key];
    return groupFiles(kind, shown).map((g) => ({ ...g, files: [...g.files].sort((a, b) => cmp(a, b) * sort.dir) }));
  }, [kind, shown, sort]);
  const sortBy = (key) => setSort((s) => (s.key === key ? { key, dir: -s.dir } : { key, dir: key === 'mtime' ? -1 : 1 }));
  const when = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const typeOf = (f) => { const e = extOf(f.name).slice(1).toUpperCase(); return e ? `${e} file` : 'File'; };
  const cur = KINDS.find((k) => k.id === kind); const selFile = files.find((f) => f.name === sel); const label = (n) => (q ? n : baseOf(n)); // a search lists every folder: show the path
  const toggle = (id, n) => { const next = { ...closed, [`${kind}.${id}`]: !isClosed(id, n) }; setClosed(next); store.set(next); };
  const isClosed = (id, n) => { const v = closed[`${kind}.${id}`]; return v === undefined ? (n ?? 0) > 8 : v; }; // big groups start collapsed

  const row = (f, g) => {
    const editing = rn?.name === f.name && kind === 'videos';
    const thumb = isImage(f.name) ? <img className="fx-thumb" loading="lazy" alt="" src={mediaUrl(projectId, kind === 'global' ? `global/${f.name}` : `${kind}/${f.name}`)} /> : <span className="fx-ico"><Icon name={ICON[g.id] || ICON[kindOfFile(f.name)]} size={20} /></span>;
    if (editing) return (<li key={f.name} className="fx-row editing">
      <div className="fx-edit">
        <div className="row"><input autoFocus className="grow" value={rn.value} maxLength={120} onChange={(e) => setRn({ ...rn, value: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRn(null); }} /><span className="muted small">{extOf(f.name)}</span></div>
        <label className="check" title="Keeps media and transcript named identically apart from the extension"><input type="checkbox" checked={rn.withTr && rn.twins.length > 0} disabled={!rn.twins.length} onChange={(e) => setRn({ ...rn, withTr: e.target.checked })} /> Rename corresponding transcript{rn.twins.length ? ` (${rn.twins.join(', ')})` : ' — none found'}</label>
        <div className="row"><button className="primary mini" disabled={rn.busy || !rn.value.trim() || rn.value.trim() + extOf(f.name) === baseOf(f.name)} onClick={saveRename}>{rn.busy ? 'Renaming…' : 'Rename'}</button><button className="mini ghost" onClick={() => setRn(null)}>Cancel</button></div>
      </div></li>);
    const pt = kind !== 'transcripts' && kind !== 'skills' ? pvType(f.name) : null; const preview = () => setPv({ name: f.name, type: pt, url: mediaUrl(projectId, kind === 'global' ? `global/${f.name}` : `${kind}/${f.name}`) });
    const viewDeck = () => setDeckView(f.name); const deck = kind !== 'transcripts' && kind !== 'skills' && isDeck(f.name);
    const open = () => { if (pt) preview(); else if (deck) viewDeck(); else if ((kind === 'assets' || kind === 'global') && isGlb(f.name)) setGlb(f.name); else if (kind === 'transcripts') setBrowse(f.name); else if ((kind === 'skills' || kind === 'global') && /\.md$/i.test(f.name)) setMdView(f.name); };
    return (<li key={f.name} className={`fx-row fe-row ${sel === f.name ? 'sel' : ''} ${dragFile === f.name ? 'dragging' : ''}`} onClick={() => setSel(f.name)} onDoubleClick={open} draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-sf-file', JSON.stringify({ name: f.name, from: kind })); e.dataTransfer.setData('Text', baseOf(f.name)); e.dataTransfer.effectAllowed = 'move'; setDragFile(f.name); }} onDragEnd={() => { setDragFile(null); setDropOn(null); }}>{thumb}
      {kind === 'transcripts' ? <a className="fname" title="Browse cues and create nodes" onClick={() => setBrowse(f.name)}>{label(f.name)}</a> : (kind === 'skills' || kind === 'global') && /\.md$/i.test(f.name) ? <a className="fname" title="Read this file" onClick={() => setMdView(f.name)}>{label(f.name)}</a> : (kind === 'assets' || kind === 'global') && isGlb(f.name) ? <a className="fname" title="Inspect this 3D model" onClick={() => setGlb(f.name)}>{label(f.name)}</a> : pt ? <a className="fname" title="Preview" onClick={preview}>{label(f.name)}</a> : deck ? <a className="fname" title="View the slides" onClick={viewDeck}>{label(f.name)}</a> : <span className="fname" title={f.name}>{label(f.name)}</span>}
      <span className="fe-col fe-type">{typeOf(f)}</span><span className="fe-col fe-size">{size(f.size)}</span><span className="fe-col fe-when">{when(f.mtime)}</span>
      <span className="fe-actions">{pt && <button className="mini" title={pt === 'image' ? 'View' : 'Play'} onClick={preview}><Icon name={pt === 'image' ? 'eye' : 'play'} size={13} /> {pt === 'image' ? 'View' : 'Preview'}</button>}{isGlb(f.name) && (kind === 'assets' || kind === 'global') && <button className="mini" title="Inspect this 3D model" onClick={() => setGlb(f.name)}><Icon name="cube" size={13} /> Inspect</button>}{deck && <button className="mini" title="View the slides and speaker notes" onClick={viewDeck}><Icon name="eye" size={13} /> View</button>}
      {kind === 'videos' && <button className="mini ghost" title="Rename (and keep the transcript's name in sync)" onClick={() => startRename(f)}><Icon name="edit" /></button>}
      <button className={`mini ghost ${mv?.name === f.name ? 'on' : ''}`} title="Move to another category" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => openMove(e, f)}><Icon name="swap" size={13} /></button>
      <button className="mini ghost" title="Delete" onClick={() => remove(f)}><Icon name="x" /></button></span></li>);
  };

  const folderRow = (d) => {
    const n = inside(d).length; const editing = rnDir?.path === d;
    return (<li key={`d:${d}`} className={`fx-row fe-row fe-folder ${sel === `d:${d}` ? 'sel' : ''} ${dropDir === d ? 'drop' : ''} ${dragFile === `d:${d}` ? 'dragging' : ''}`} onClick={() => setSel(`d:${d}`)} onDoubleClick={() => !editing && setCwd(d)}
      draggable={!editing} onDragStart={(e) => { e.dataTransfer.setData('application/x-sf-file', JSON.stringify({ folder: d, from: kind })); e.dataTransfer.effectAllowed = 'move'; setDragFile(`d:${d}`); }} onDragEnd={() => { setDragFile(null); setDropDir(null); }} {...dirDrag(d)}>
      <span className="fx-ico fe-dirico"><Icon name="folder" size={20} /></span>
      {editing ? <input autoFocus className="fe-dirname" value={rnDir.value} maxLength={120} onClick={(e) => e.stopPropagation()} onChange={(e) => setRnDir({ ...rnDir, value: e.target.value })} onFocus={(e) => e.target.select()} onBlur={saveDirName} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setRnDir(null); } }} />
        : <a className="fname" title={`Open ${d}`} onClick={(e) => { e.stopPropagation(); setCwd(d); }}>{label(d)}</a>}
      <span className="fe-col fe-type">Folder</span><span className="fe-col fe-size">{n} file{n === 1 ? '' : 's'}</span><span className="fe-col fe-when" />
      {!editing && <span className="fe-actions"><button className="mini" title="Open" onClick={(e) => { e.stopPropagation(); setCwd(d); }}><Icon name="folder" size={13} /> Open</button>
        <button className="mini ghost" title="Rename folder" onClick={(e) => { e.stopPropagation(); setRnDir({ path: d, value: baseOf(d) }); }}><Icon name="edit" /></button>
        <button className={`mini ghost ${mv?.name === d ? 'on' : ''}`} title="Move into another folder" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => openMove(e, { name: d }, true)}><Icon name="swap" size={13} /></button>
        <button className="mini ghost" title="Delete folder" onClick={(e) => { e.stopPropagation(); removeDir(d); }}><Icon name="x" /></button></span>}
    </li>);
  };
  const crumbs = cwd ? cwd.split('/') : [];
  const Th = ({ k, children, cls }) => (<button className={`fe-th ${cls || ''} ${sort.key === k ? 'on' : ''}`} onClick={() => sortBy(k)}>{children}{sort.key === k && <span className="fe-sortdir">{sort.dir > 0 ? '▴' : '▾'}</span>}</button>);
  const side = (ids) => ids.map((id) => { const k = KINDS.find((x) => x.id === id); return (<button key={k.id} role="tab" aria-selected={kind === k.id} className={`fe-cat ${kind === k.id ? 'on' : ''} ${dragFile && dropOn === k.id ? 'drop' : ''} ${dragFile && (dragFile.startsWith('d:') || !moveTargets(dragFile, kind).includes(k.id)) && k.id !== kind ? 'nodrop' : ''}`} title={k.hint} onClick={() => setKind(k.id)}
    onDragOver={(e) => { if (dragFile && !dragFile.startsWith('d:') && moveTargets(dragFile, kind).includes(k.id)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; setDropOn(k.id); } }} onDragLeave={() => setDropOn((d) => (d === k.id ? null : d))}
    onDrop={(e) => { const raw = e.dataTransfer.getData('application/x-sf-file'); if (!raw) return; e.preventDefault(); e.stopPropagation(); const { name, from, folder } = JSON.parse(raw); setDropOn(null); setDragFile(null); if (!folder && moveTargets(name, from).includes(k.id)) doMove(name, from, k.id); }}><Icon name={k.icon} size={16} /><span className="fe-clab">{k.label}</span>{counts[k.id] ? <em>{counts[k.id]}</em> : null}</button>); });
  const total = shown.length;
  return (<div className={`fe ${drag ? 'dragging' : ''}`}
    onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true); } }}
    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false); }}
    onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files, null); }}>
    <div className="fe-top">
      <div className="fe-crumb"><Icon name="folder" size={15} /><span>{kind === 'global' ? 'Shared' : 'Project'}</span><Icon name="chevron" size={12} className="fe-sep" />
        {[{ p: '', t: cur.label }, ...crumbs.map((t, i) => ({ p: crumbs.slice(0, i + 1).join('/'), t }))].map((c, i, all) => (<React.Fragment key={c.p || '.'}>{i > 0 && <Icon name="chevron" size={12} className="fe-sep" />}
          {i === all.length - 1 ? <b className={`fe-crumbseg ${dropDir === c.p ? 'drop' : ''}`} {...dirDrag(c.p)}>{c.t}</b> : <button className={`ghost fe-crumbseg ${dropDir === c.p ? 'drop' : ''}`} title={c.p ? `Open ${c.p}` : `Back to ${cur.label}`} onClick={() => setCwd(c.p)} {...dirDrag(c.p)}>{c.t}</button>}</React.Fragment>))}
      </div>
      <div className="fe-search"><Icon name="search" size={14} /><input placeholder={`Search ${cur.label}`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); } }} />{q && <button className="ghost mini" title="Clear" onClick={() => setQ('')}><Icon name="x" size={12} /></button>}</div>
      <div className="fe-seg" role="group" aria-label="View"><button className={view === 'list' ? 'on' : ''} title="Details" onClick={() => setView('list')}><Icon name="list" size={15} /></button><button className={view === 'grid' ? 'on' : ''} title="Large icons" onClick={() => setView('grid')}><Icon name="grid" size={15} /></button></div>
      <button className="fe-upload" onClick={() => setNewDir('')} title={`New folder in ${cwd ? baseOf(cwd) : cur.label}`}><Icon name="folder" size={14} /> New folder</button>
      {kind !== 'global' && <button className="fe-upload" onClick={() => setImporting(true)} title="Copy files from another project into this one"><Icon name="download" size={14} /> Import from project</button>}
      <button className="primary fe-upload" onClick={() => choose(kind)} title={HELP[kind]}><Icon name="upload" size={14} /> Upload</button>
      <input ref={picker} type="file" multiple hidden onChange={(e) => { upload(e.target.files, pickFor.current); e.target.value = ''; }} />
    </div>
    <div className="fe-body">
      <nav className="fe-side" role="tablist" aria-label="Categories">
        <div className="fe-sidehead">This project</div>{side(['videos', 'transcripts', 'examples', 'skills', 'assets'])}
        <div className="fe-sidehead">Shared</div>{side(['global'])}
        <div className="fe-sidefoot muted small">Drop files anywhere in this window, or paste an image with Ctrl+V.</div>
      </nav>
      <main className="fe-main">
        <div className="fe-hint muted small">{HELP[kind]}</div>
        {Object.entries(uploads).map(([n, p]) => <div key={n} className="prog"><div style={{ width: `${p * 100}%` }} /><span>{n} · {Math.round(p * 100)}%</span></div>)}
        {err && <div className="err">{err}</div>}
        {view === 'list' && groups.length > 0 && <div className="fe-head"><span className="fe-hico" /><Th k="name" cls="fe-hname">Name</Th><Th k="type" cls="fe-type">Type</Th><Th k="size" cls="fe-size">Size</Th><Th k="mtime" cls="fe-when">Modified</Th></div>}
        <div className={`fe-scroll ${view}`}>
          {(newDir !== null || shownDirs.length > 0) && <ul className="fx-list fe-list fe-dirs">
            {newDir !== null && <li className="fx-row fe-row fe-folder"><span className="fx-ico fe-dirico"><Icon name="folder" size={20} /></span><input autoFocus className="fe-dirname" placeholder="Folder name" value={newDir} maxLength={120} onChange={(e) => setNewDir(e.target.value)} onBlur={makeDir} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setNewDir(null); } }} /></li>}
            {shownDirs.map(folderRow)}
          </ul>}
          {groups.map((g) => { const shut = !q && isClosed(g.id, g.files.length); return (
            <section key={g.id} className="fe-group">
              <button className="fe-ghead" onClick={() => toggle(g.id, g.files.length)} aria-expanded={!shut}><Icon name="chevron" size={11} className={`fe-caret ${shut ? '' : 'open'}`} /><Icon name={g.icon} size={14} /><span>{g.label}</span><em>{g.files.length}</em></button>
              {!shut && <ul className="fx-list fe-list">{g.files.map((f) => row(f, g))}</ul>}
            </section>); })}
          {!groups.length && !shownDirs.length && newDir === null && !(kind === 'global' && cwd && [...(saved.presets || []), ...(saved.clips || [])].some((i) => i.folder === cwd)) && <div className="fx-empty fe-empty">{q ? <>No results for “{q}”.</> : <>This folder is empty.<br /><span className="small">Drop files here, use Upload, or make a New folder.</span></>}</div>}
          {kind === 'global' && !q && (() => {
            const here = (i) => ((i.folder && dirs.includes(i.folder)) ? i.folder : '') === cwd; // a folder that no longer exists = top level
            const ps = (saved.presets || []).filter(here); const cs = (saved.clips || []).filter((c) => !c.template && here(c)); const ts = (saved.clips || []).filter((c) => c.template && here(c));
            const openMove = (e, item) => { const r = e.currentTarget.getBoundingClientRect(); setSmv((m) => (m?.id === item.id ? null : { ...item, x: Math.max(8, Math.min(r.right - 210, window.innerWidth - 220)), y: Math.min(r.bottom + 4, window.innerHeight - 320) })); };
            const common = { projectId, onChanged: loadSaved, onMove: openMove };
            const sec = (show, icon, title, note, list) => show && <section className="fe-group"><div className="fe-ghead static"><Icon name={icon} size={14} /><span>{title}</span></div>{!cwd && <div className="muted small fe-note">{note}</div>}{list}</section>;
            if (!saved.presets || !saved.clips) return null;
            return (<>
              {sec(!cwd || cs.length > 0, 'film', 'SceneClaw clips', 'Scenes saved from nodes (not rendered). Click one to add it to this project’s timeline. Drag one onto a folder to file it there.', <ClipsList {...common} items={cs} onPick={onAddClip} />)}
              {sec(!cwd || ps.length > 0, 'archive', 'Node presets', 'Nodes saved with a right-click → Save to Global (settings only, never media). Click one to add it to this project. Drag one onto a folder to file it there.', <PresetsList {...common} items={ps} onPick={onAddPreset} />)}
              {sec(!cwd || ts.length > 0, 'puzzle', 'Templates', 'Templates saved from Template nodes. Add one from Nodes → Sub-nodes → Saved template. Drag one onto a folder to file it there.', <ClipsList {...common} kind="templates" items={ts} />)}
            </>);
          })()}
        </div>
      </main>
    </div>
    <div className="fe-status"><span>{total} item{total === 1 ? '' : 's'}{q && files.length !== total ? ` of ${files.length}` : ''}</span>{selFile && <span>1 selected · {selFile.name} · {size(selFile.size)}</span>}{kind === 'transcripts' && <span className="grow muted">Double-click a transcript to browse and edit it</span>}{(kind === 'assets' || kind === 'global' || kind === 'videos') && files.length > 0 && <span className="grow muted">Double-click a file to preview it</span>}</div>
    {drag && <div className="fx-drop"><div><b>Drop to add</b><div className="small">{kind === 'global' ? `to Global${cwd ? ` › ${cwd}` : ''}` : `sorted by file type${cwd ? ` (${cur.label} files into ${cwd})` : ''}`}</div></div></div>}
    {mdView && createPortal(<MdModal title={mdView} url={kind === 'global' ? `/media/global/${encPath(mdView)}` : `/media/${projectId}/skills/${encPath(mdView)}`} filename={baseOf(mdView)} onClose={() => setMdView(null)} />, document.body)}
    {mv && createPortal(<div className="fe-movemenu" style={{ left: mv.x, top: mv.y }} onMouseDown={(e) => e.stopPropagation()}><div className="fe-movehead">Move “{baseOf(mv.name).length > 26 ? `${baseOf(mv.name).slice(0, 24)}…` : baseOf(mv.name)}” to</div>
      {!mv.folder && moveTargets(mv.name, kind).map((id) => { const k = KINDS.find((x) => x.id === id); return <button key={id} onClick={() => doMove(mv.name, kind, id)}><Icon name={k.icon} size={14} /><span>{k.label}</span><em>{k.hint}</em></button>; })}
      {(() => { const here = parentOf(mv.name); const opts = ['', ...[...dirs].sort(natural)].filter((d) => d !== here && d !== mv.name && !(mv.folder && d.startsWith(`${mv.name}/`)));
        return opts.length > 0 && <><div className="fe-movehead fe-movesub">A folder in {cur.label}</div><div className="fe-movedirs">{opts.map((d) => <button key={d || '.'} onClick={() => { setMv(null); moveInto(mv.name, d); }}><Icon name="folder" size={14} /><span title={d || cur.label}>{d ? d.split('/').join(' › ') : `${cur.label} (top)`}</span></button>)}</div></>; })()}
    </div>, document.body)}
    {smv && createPortal(<div className="fe-movemenu" style={{ left: smv.x, top: smv.y }} onMouseDown={(e) => e.stopPropagation()}><div className="fe-movehead">Move “{smv.name.length > 26 ? `${smv.name.slice(0, 24)}…` : smv.name}” to</div>
      {(() => { const opts = ['', ...[...dirs].sort(natural)].filter((d) => d !== (dirs.includes(smv.folder) ? smv.folder : ''));
        return opts.length ? <div className="fe-movedirs">{opts.map((d) => <button key={d || '.'} onClick={() => fileSaved(smv, d)}><Icon name="folder" size={14} /><span title={d || 'Global'}>{d ? d.split('/').join(' › ') : 'Global (top)'}</span></button>)}</div> : <div className="muted small" style={{ padding: 8 }}>Make a folder in Global first.</div>; })()}
    </div>, document.body)}
    {importing && <ImportFromProject projectId={projectId} startKind={kind} onDone={refresh} onClose={() => setImporting(false)} />}
    {pv && <MediaPreview {...pv} onClose={() => setPv(null)} />}
    {deckView && <PresentationViewer scope={kind === 'global' ? 'global' : projectId} file={kind === 'global' ? deckView : `${kind}/${deckView}`} name={baseOf(deckView)} onClose={() => setDeckView(null)} />}
    {glb && createPortal(<GlbInspector url={mediaUrl(projectId, kind === 'global' ? `global/${glb}` : `assets/${glb}`)} title={glb} projectId={projectId} file={kind === 'global' ? `global/${glb}` : `assets/${glb}`} onClose={() => setGlb(null)} />, document.body)}
    {browse && createPortal(<TranscriptBrowser projectId={projectId} file={browse} onClose={() => setBrowse(null)} appendNodes={appendNodes} />, document.body)}
  </div>);
}
