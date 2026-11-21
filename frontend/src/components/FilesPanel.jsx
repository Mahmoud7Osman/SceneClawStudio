import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, runsApi, uploadWithProgress, mediaUrl } from '../lib/api.js';
import { bumpFiles } from '../lib/hooks.js';
import { groupFiles, routeFile, isImage, kindOfFile, ICON } from '../lib/fileGroups.js';
import TranscriptBrowser from './TranscriptBrowser.jsx';
import { MdModal } from './Markdown.jsx';
import ClipsList from './ClipsList.jsx';

const KINDS = [
  { id: 'videos', label: 'Media', icon: '🎞', hint: 'Video or audio sources' },
  { id: 'transcripts', label: 'Transcripts', icon: '📝', hint: '.srt .vtt, or word-level .json' },
  { id: 'examples', label: 'Examples', icon: '🖼', hint: 'Reference images of the look you want' },
  { id: 'skills', label: 'Skills', icon: '🧠', hint: 'Markdown the agents follow' },
  { id: 'assets', label: 'Assets', icon: '📦', hint: 'Logos, audio, images, 3D for this project' },
  { id: 'global', label: 'Global', icon: '🌐', hint: 'Shared by every project' },
];
const HELP = {
  videos: 'Source media: video (mp4, mov, webm…) or audio-only (mp3, wav, m4a…). Run a tool (e.g. parakeet) on a file to create its transcript.',
  transcripts: '.srt / .vtt / .json give exact timing; .txt is mapped approximately. “.words.json” has a time for every word.',
  skills: 'Skill files (.md) the agents follow. Click one to read it. Attach them with a Skill node (on Start to share with every node).',
  examples: 'Reference images of the look you want. Attach them to nodes.',
  assets: 'Logos, audio, images the agents may use in this project.',
  global: 'Your favourite assets, shared by every project (the global/ folder of your SceneFlow data folder).',
};
const size = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1e3)} kB`);
const stemOf = (n) => n.replace(/\.[^.]+$/, ''); const extOf = (n) => n.match(/\.[^.]+$/)?.[0] || '';
const store = { get: () => { try { return JSON.parse(localStorage.getItem('sf.files.closed') || '{}'); } catch { return {}; } }, set: (v) => { try { localStorage.setItem('sf.files.closed', JSON.stringify(v)); } catch { /* private mode */ } } };

// Files tab: "+ Files" (browse, or drop anywhere), a compact category row, and tidy collapsible groups.
export default function FilesPanel({ projectId, runs, openRun, appendNodes, onAddClip, onRenamed, incoming }) {
  const [kind, setKind] = useState('videos'); const [files, setFiles] = useState([]); const [counts, setCounts] = useState({}); const [tools, setTools] = useState([]);
  const [uploads, setUploads] = useState({}); const [err, setErr] = useState(''); const [drag, setDrag] = useState(false); const [browse, setBrowse] = useState(null); const [mdView, setMdView] = useState(null);
  const [closed, setClosed] = useState(store.get); const [help, setHelp] = useState(false);
  const [rn, setRn] = useState(null); // rename editor: { name, value, withTr, twins, busy }
  const scopeOf = (k) => (k === 'global' ? 'global' : projectId); const sub = (k) => (k === 'global' ? 'x' : k);
  const load = () => api.files(scopeOf(kind), kind === 'global' ? '' : kind).then(setFiles).catch((e) => setErr(e.message));
  const loadCounts = () => Promise.all(KINDS.map((k) => api.files(scopeOf(k.id), k.id === 'global' ? '' : k.id).then((l) => [k.id, l.length]).catch(() => [k.id, 0]))).then((e) => setCounts(Object.fromEntries(e)));
  const refresh = () => { load(); loadCounts(); };
  useEffect(() => { load(); setRn(null); }, [kind, projectId]);
  useEffect(() => { loadCounts(); }, [projectId]);
  useEffect(() => { api.tools().then(setTools).catch(() => {}); }, []);
  const toolSig = runs.filter((r) => r.kind === 'tool').map((r) => r.id + r.status).join();
  useEffect(() => { refresh(); bumpFiles(); }, [toolSig]);
  const picker = useRef(); const pickFor = useRef(null);

  // dest: a category id, or null = sort every file by its type.
  const upload = async (list, dest) => {
    setErr(''); const dests = new Set();
    await Promise.all([...list].map(async (f) => {
      const k = dest || routeFile(f.name, kind); dests.add(k);
      try { await uploadWithProgress(scopeOf(k), sub(k), f, (p) => setUploads((u) => ({ ...u, [f.name]: p }))); }
      catch (e) { setErr(`${f.name}: ${e.message}`); }
      finally { setUploads((u) => { const { [f.name]: _, ...rest } = u; return rest; }); }
    }));
    if (dests.size === 1 && !dests.has(kind)) setKind([...dests][0]); else load();
    loadCounts(); bumpFiles();
  };
  const choose = (k) => { pickFor.current = k; picker.current?.click(); };
  useEffect(() => { if (incoming?.files?.length) upload(incoming.files, null); }, [incoming?.n]); // files dropped on the "+ Files" button while the panel was closed

  const runTool = async (tool, f) => {
    setErr('');
    const transcribes = tool.id === 'parakeet' || /transcri/i.test(tool.description);
    const out = tool.id === 'parakeet-words' ? `${stemOf(f.name)}.words.json` : transcribes ? `${stemOf(f.name)}.srt` : undefined;
    try { openRun((await runsApi.start(projectId, { kind: 'tool', tool: tool.id, file: `${kind}/${f.name}`, saveAs: out })).id); }
    catch (e) { setErr(e.message); }
  };
  const remove = async (f) => { if (!confirm(`Delete ${f.name}? This cannot be undone.`)) return; await api.remove(scopeOf(kind), sub(kind), f.name); refresh(); bumpFiles(); };
  const busy = (f) => runs.some((r) => r.kind === 'tool' && r.status === 'running' && r.label?.includes(f.name));

  // ---- rename (media only) ----
  const startRename = async (f) => {
    setRn({ name: f.name, value: stemOf(f.name), withTr: true, twins: [], busy: false });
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

  const groups = useMemo(() => groupFiles(kind, files), [kind, files]);
  const toggle = (id, n) => { const next = { ...closed, [`${kind}.${id}`]: !isClosed(id, n) }; setClosed(next); store.set(next); };
  const isClosed = (id, n) => { const v = closed[`${kind}.${id}`]; return v === undefined ? (n ?? 0) > 8 : v; }; // big groups start collapsed

  const row = (f, g) => {
    const editing = rn?.name === f.name && kind === 'videos';
    const thumb = isImage(f.name) ? <img className="fx-thumb" loading="lazy" alt="" src={mediaUrl(projectId, kind === 'global' ? `global/${f.name}` : `${kind}/${f.name}`)} /> : <span className="fx-ico">{ICON[g.id] || ICON[kindOfFile(f.name)]}</span>;
    if (editing) return (<li key={f.name} className="fx-row editing">
      <div className="fx-edit">
        <div className="row"><input autoFocus className="grow" value={rn.value} maxLength={120} onChange={(e) => setRn({ ...rn, value: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRn(null); }} /><span className="muted small">{extOf(f.name)}</span></div>
        <label className="check" title="Keeps media and transcript named identically apart from the extension"><input type="checkbox" checked={rn.withTr && rn.twins.length > 0} disabled={!rn.twins.length} onChange={(e) => setRn({ ...rn, withTr: e.target.checked })} /> Rename corresponding transcript{rn.twins.length ? ` (${rn.twins.join(', ')})` : ' — none found'}</label>
        <div className="row"><button className="primary mini" disabled={rn.busy || !rn.value.trim() || rn.value.trim() + extOf(f.name) === f.name} onClick={saveRename}>{rn.busy ? 'Renaming…' : 'Rename'}</button><button className="mini ghost" onClick={() => setRn(null)}>Cancel</button></div>
      </div></li>);
    return (<li key={f.name} className="fx-row">{thumb}
      {kind === 'transcripts' ? <a className="fname" title="Browse cues and create nodes" onClick={() => setBrowse(f.name)}>{f.name}</a> : (kind === 'skills' || kind === 'global') && /\.md$/i.test(f.name) ? <a className="fname" title="Read this file" onClick={() => setMdView(f.name)}>{f.name}</a> : <span className="fname" title={f.name}>{f.name}</span>}
      <span className="muted small fx-size">{size(f.size)}</span>
      {kind === 'videos' && tools.map((t) => <button key={t.id} className="mini" disabled={busy(f)} title={t.description} onClick={() => runTool(t, f)}>{busy(f) ? `${t.id}…` : t.id}</button>)}
      {kind === 'videos' && <button className="mini ghost" title="Rename (and keep the transcript's name in sync)" onClick={() => startRename(f)}>✎</button>}
      <button className="mini ghost" title="Delete" onClick={() => remove(f)}>✕</button></li>);
  };

  return (<div className={`panel fx ${drag ? 'dragging' : ''}`}
    onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true); } }}
    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false); }}
    onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files, null); }}>
    <div className="fx-bar">
      <button className="primary" onClick={() => choose(kind)} title="Choose files to add to this category. Or drop files anywhere here: they are sorted by type.">⬆ Upload to {KINDS.find((k) => k.id === kind).label}</button>
      <span className="muted small grow">or drop files here</span>
      <button className="ghost mini" title={HELP[kind]} onClick={() => setHelp(!help)}>?</button>
      <input ref={picker} type="file" multiple hidden onChange={(e) => { upload(e.target.files, pickFor.current); e.target.value = ''; }} />
    </div>
    <div className="fx-cats" role="tablist">{KINDS.map((k) => (<button key={k.id} role="tab" aria-selected={kind === k.id} className={kind === k.id ? 'on' : ''} title={k.hint} onClick={() => setKind(k.id)}>{k.label}{counts[k.id] ? <em>{counts[k.id]}</em> : null}</button>))}</div>
    {help && <div className="muted small fx-help">{HELP[kind]}</div>}
    {Object.entries(uploads).map(([n, p]) => <div key={n} className="prog"><div style={{ width: `${p * 100}%` }} /><span>{n} · {Math.round(p * 100)}%</span></div>)}
    {err && <div className="err">{err}</div>}
    {groups.map((g) => { const shut = isClosed(g.id, g.files.length); return (
      <section key={g.id} className="fx-group">
        <button className="fx-ghead" onClick={() => toggle(g.id, g.files.length)} aria-expanded={!shut}><span className="fx-caret">{shut ? '▸' : '▾'}</span><span>{g.icon} {g.label}</span><em>{g.files.length}</em></button>
        {!shut && <ul className="fx-list">{g.files.map((f) => row(f, g))}</ul>}
      </section>); })}
    {!groups.length && <div className="fx-empty"><div>No {KINDS.find((k) => k.id === kind).label.toLowerCase()} files yet.</div><div className="muted small">Click <b>+ Files</b> or drop files here.</div></div>}
    {kind === 'global' && <section className="fx-group"><div className="fx-ghead static"><span>🎬 SceneFlow clips</span></div><div className="muted small">Scenes saved from nodes (not rendered). Click one to add it to this project’s timeline.</div><ClipsList onPick={onAddClip} /></section>}
    {kind === 'transcripts' && files.length > 0 && <div className="muted small">Click a transcript to browse its cues and create nodes from them.</div>}
    {drag && <div className="fx-drop"><div><b>Drop to add</b><div className="small">{kind === 'global' ? 'to Global' : 'sorted by file type'}</div></div></div>}
    {mdView && createPortal(<MdModal title={mdView} url={kind === 'global' ? `/media/global/${encodeURIComponent(mdView)}` : `/media/${projectId}/skills/${encodeURIComponent(mdView)}`} filename={mdView} onClose={() => setMdView(null)} />, document.body)}
    {browse && createPortal(<TranscriptBrowser projectId={projectId} file={browse} onClose={() => setBrowse(null)} appendNodes={appendNodes} />, document.body)}
  </div>);
}
