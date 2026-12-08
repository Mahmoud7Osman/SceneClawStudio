import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';
import { api } from '../lib/api.js';
import { toast } from '../lib/notify.jsx';
import { nodeTitle } from '../lib/graph.js';
import './node-presets.css';

// Node presets: a node you configured (settings only, never media) saved in Global, reusable in any project, shareable as .json or .zip.
const size = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b > 0 ? `${Math.max(1, Math.ceil(b / 1e3))} kB` : '');
const TYPE_LABEL = { outwebhook: 'Outgoing Webhook', shellcmd: 'Run Shell Command', delay: 'Delay', startup: 'Startup Trigger', variable: 'Variable', compare: 'Comparison Operator', arithmetic: 'Arithmetic Operator', randomnumber: 'Random Number', setvalue: 'Set Value', inwebhook: 'Incoming Webhook', scriptwriter: 'Script Writer Agent', voicebox: 'VoiceBox', transcribe: 'Transcribe', research: 'Research Agent', autocut: 'Autocut Agent', webcontext: 'Web Context Agent', pptx: 'Presentation Parser', pptemplate: 'Presentation as Template', templategen: 'Template Generator Agent', glbmaker: 'GLB Agent', mediasplit: 'Media Splitter', transcriptsplit: 'Transcript Splitter Agent', mcpserver: 'MCP Server', mcptool: 'MCP Tool', recorder: 'Recorder', video: 'Video node', transition: 'Transition node', media: 'Media', transcript: 'Transcript', prompt: 'Prompt', context: 'Context', examples: 'Examples', assets: 'Assets', skill: 'Skill', music: 'Background Track', sfx: 'Sound Pack', brand: 'Brand', template: 'Template', filter: 'Filter' };
export const presetTypeLabel = (t) => TYPE_LABEL[t] || t;
// "Template · CSACP Intro": the type, then the node's own name (a preset saved as just "Template" still shows the template's name).
const ownName = (d = {}) => String(d.title || d.name || d.clipName || '').trim();
export function presetLabel(p) {
  const t = presetTypeLabel(p.type); const generic = !p.name || p.name === t || p.name.toLowerCase() === String(p.type).toLowerCase();
  const name = generic ? ownName(p.data) : p.name;
  return name && name !== t ? `${t} · ${name}` : t;
}
const download = (token, filename) => { const a = document.createElement('a'); a.href = `/api/presets/download/${token}`; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); };

// ---- Share: one dialog for a saved preset or a live node. No files → .json. Files → the user decides: settings only (.json) or with the files (.zip).
export function SharePresetDialog({ projectId, source, title, onClose }) {
  const [info, setInfo] = useState(null); const [withFiles, setWithFiles] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { api.inspectPreset(projectId, source).then(setInfo).catch((e) => setErr(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const files = info?.files || []; const here = files.filter((f) => f.exists); const bytes = here.reduce((a, f) => a + f.size, 0);
  const zip = withFiles && here.length > 0;
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api.exportPreset(projectId, { ...source, includeFiles: zip });
      download(r.token, r.filename);
      toast('Ready to share', `${r.filename}${r.kind === 'zip' ? ` · ${r.included.length} file${r.included.length === 1 ? '' : 's'} included` : ' · settings only'}${r.skipped?.length ? ` · ${r.skipped.length} not in this project, left out` : ''}`);
      onClose();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (<Modal title={`Share “${title}”`} onClose={onClose}>
    {!info && !err && <div className="spinner" />}
    {info && <div className="np-share">
      {files.length === 0 ? <div className="np-note ok"><Icon name="check" /> <span>This node needs no files. It is shared as a small <b>.json</b>.</span></div> : <>
        <div className="np-note"><span>This node points at <b>{files.length}</b> project file{files.length === 1 ? '' : 's'}. Media is never part of a preset by itself.</span></div>
        <ul className="np-files">{files.map((f) => <li key={`${f.kind}/${f.name}`} className={f.exists ? '' : 'gone'}><Icon name={f.kind === 'videos' ? 'media' : f.kind === 'transcripts' ? 'transcript' : f.kind === 'examples' ? 'image' : 'file'} size={14} /><span className="grow ellipsis" title={`${f.kind}/${f.name}`}>{f.name}</span><em>{f.kind}</em><span className="muted small">{f.exists ? size(f.size) : 'not in this project'}</span></li>)}</ul>
        <label className="np-check"><input type="checkbox" checked={withFiles} disabled={!here.length} onChange={(e) => setWithFiles(e.target.checked)} /><span><b>Include the files</b>{here.length ? ` (${here.length} · ${size(bytes)})` : ''}<br /><span className="muted small">{!here.length ? 'None of these files are in this project, so only the settings can be shared.' : withFiles ? 'A .zip with the settings and the files. Importing it also puts the files into the importing project.' : 'Only the settings, as a small .json. Whoever imports it is asked to add the files themselves.'}</span></span></label></>}
      {(info.type || source.node?.type || source.type) === 'outwebhook' ? <div className="np-note warn"><Icon name="alert" /> <span>This includes the webhook URL and any headers. If the URL carries a secret key, anyone with the file can use it.</span></div> : null}
      {err && <div className="err">{err}</div>}
      <div className="row"><span className="grow" /><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={go}>{busy ? 'Preparing…' : zip ? 'Share as .zip' : 'Share as .json'}</button></div>
    </div>}
    {!info && err && <div className="err">{err}</div>}
  </Modal>);
}

// ---- save a node to Global (used by the node's right-click menu)
const NO_PRESET = ['start', 'finish', 'scene'];
export const canSavePreset = (node) => !!node && !NO_PRESET.includes(node.type) && !node.data?.clipId;
export async function saveNodePreset(project, node) {
  try {
    const p = await api.savePreset(project.id, { node: { type: node.type, data: node.data }, name: ownName(node.data) || nodeTitle(node) });
    toast('Saved to Global', `“${p.name}”${p.files.length ? ` · ${p.files.length} file reference${p.files.length === 1 ? '' : 's'} (the files themselves are not saved)` : ''} — find it in Files → Global → Node presets, or Nodes → Node preset.`);
  } catch (e) { toast('Could not save', e.message, 'error'); }
}

// ---- the saved presets, listed inside Files → Global (click one to add it to the project)
// items / onChanged: the parent already loaded (and folder-filtered) the presets; onMove(e, item): drag or move a preset into a Global folder
export function PresetsList({ projectId, onPick, version = 0, items, onChanged, onMove }) {
  const [own, setList] = useState(null); const [share, setShare] = useState(null); const list = items || own;
  const load = () => (items ? onChanged?.() : api.presets().then(setList).catch(() => setList([])));
  useEffect(() => { if (!items) load(); }, [version]);
  const rename = async (p) => { const n = prompt('Rename preset', p.name); if (n && n.trim()) { try { await api.renamePreset(p.id, n.trim()); load(); } catch (e) { toast('Could not rename', e.message, 'error'); } } };
  const del = async (p) => { if (!confirm(`Delete the preset “${p.name}”? Nodes already added from it are not affected.`)) return; try { await api.deletePreset(p.id); toast('Preset deleted', p.name); load(); } catch (e) { toast('Could not delete', e.message, 'error'); } };
  if (!list) return <div className="muted small">Loading…</div>;
  if (!list.length) return <div className="muted small">No node presets yet. Right-click a node and choose “Save to Global”.</div>;
  return (<><div className="col" style={{ display: 'grid', gap: 6 }}>{list.map((p) => (
    <div key={p.id} className="clip-row" onClick={() => onPick?.(p)} style={{ cursor: onPick ? 'pointer' : 'default' }} title="Add to this project"
      draggable={!!onMove} onDragStart={(e) => { e.dataTransfer.setData('application/x-sf-saved', JSON.stringify({ kind: 'preset', id: p.id })); e.dataTransfer.effectAllowed = 'move'; }}>
      <span style={{ fontSize: 18 }}><Icon name="archive" size={18} style={{ margin: 0 }} /></span>
      <span className="grow"><b>{presetLabel(p)}</b><br /><span className="muted small">{presetTypeLabel(p.type)}{p.files?.length ? ` · uses ${p.files.length} file${p.files.length === 1 ? '' : 's'}` : ''}</span></span>
      <button className="mini ghost" title="Share as file" onClick={(e) => { e.stopPropagation(); setShare(p); }}><Icon name="upload" /></button>
      {onMove && <button className="mini ghost" title="Move into a folder" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onMove(e, { kind: 'preset', id: p.id, name: presetLabel(p), folder: p.folder || '' }); }}><Icon name="folder" size={13} /></button>}
      <button className="mini ghost" title="Rename" onClick={(e) => { e.stopPropagation(); rename(p); }}><Icon name="edit" /></button>
      <button className="mini ghost" title="Delete" onClick={(e) => { e.stopPropagation(); del(p); }}><Icon name="x" /></button>
    </div>))}</div>
    {share && <SharePresetDialog projectId={projectId} source={{ presetId: share.id }} title={share.name} onClose={() => setShare(null)} />}</>);
}

// ---- the library: add to the project, share, rename, delete, import
export function PresetPicker({ projectId, onAdd, onClose }) {
  const [list, setList] = useState(null); const [q, setQ] = useState(''); const [share, setShare] = useState(null); const [busy, setBusy] = useState(false); const pick = useRef();
  const load = () => api.presets().then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const rename = async (p) => { const n = prompt('Rename preset', p.name); if (n && n.trim()) { try { await api.renamePreset(p.id, n.trim()); load(); } catch (e) { toast('Could not rename', e.message, 'error'); } } };
  const del = async (p) => { if (!confirm(`Delete the preset “${p.name}”? Nodes already added from it are not affected.`)) return; try { await api.deletePreset(p.id); toast('Preset deleted', p.name); load(); } catch (e) { toast('Could not delete', e.message, 'error'); } };
  const doImport = async (file) => {
    if (!file) return; setBusy(true);
    try {
      const r = await api.importPreset(projectId, file); await load();
      toast('Preset imported', `“${r.preset.name}”${r.imported.length ? ` · ${r.imported.length} file${r.imported.length === 1 ? '' : 's'} added to this project` : ''}${r.kept.length ? ` · ${r.kept.length} already here, kept` : ''}${!r.imported.length && r.preset.files.length ? ` · ${r.preset.files.length} file${r.preset.files.length === 1 ? '' : 's'} to add yourself` : ''}`);
      if (r.imported.length) { import('../lib/hooks.js').then((h) => h.bumpFiles()); }
    } catch (e) { toast('Could not import', e.message, 'error'); } finally { setBusy(false); if (pick.current) pick.current.value = ''; }
  };
  const shown = (list || []).filter((p) => !q.trim() || `${presetLabel(p)} ${p.type}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (<Modal wide title="Node presets" onClose={onClose}>
    <div className="np-top"><div className="muted small grow">Nodes you configured and saved to Global. They hold settings only: media is never inside a preset.</div>
      <input ref={pick} type="file" accept=".json,.zip,application/json,application/zip" hidden onChange={(e) => doImport(e.target.files?.[0])} />
      <button disabled={busy} onClick={() => pick.current?.click()}><Icon name="download" /> {busy ? 'Importing…' : 'Import .json / .zip'}</button></div>
    {list && list.length > 4 && <input className="np-search" value={q} placeholder="Search presets" onChange={(e) => setQ(e.target.value)} />}
    {!list ? <div className="spinner" /> : !list.length ? <div className="np-empty"><Icon name="archive" size={28} /><div><b>No presets yet</b></div><div className="muted small">Select a node, open its panel and use “Save to Global”, or import a preset file someone shared.</div></div>
      : <div className="np-list">{shown.map((p) => (<div key={p.id} className="np-row" onClick={() => onAdd(p)} title="Add to this project">
        <span className="np-ico"><Icon name="archive" size={18} /></span>
        <span className="grow"><b>{presetLabel(p)}</b><br /><span className="muted small">{presetTypeLabel(p.type)}{p.files?.length ? ` · uses ${p.files.length} file${p.files.length === 1 ? '' : 's'}` : ''}</span></span>
        <button className="mini primary" onClick={(e) => { e.stopPropagation(); onAdd(p); }}><Icon name="plus" size={12} /> Add</button>
        <button className="mini ghost" title="Share as file" onClick={(e) => { e.stopPropagation(); setShare(p); }}><Icon name="upload" /></button>
        <button className="mini ghost" title="Rename" onClick={(e) => { e.stopPropagation(); rename(p); }}><Icon name="edit" /></button>
        <button className="mini ghost" title="Delete" onClick={(e) => { e.stopPropagation(); del(p); }}><Icon name="trash" /></button></div>))}
        {!shown.length && <div className="muted small">No preset matches.</div>}</div>}
    {share && <SharePresetDialog projectId={projectId} source={{ presetId: share.id }} title={share.name} onClose={() => setShare(null)} />}
  </Modal>);
}

// ---- after adding a preset whose files are not in this project
export function MissingFilesDialog({ info, onOpenFiles, onClose }) {
  return (<Modal title="This preset needs your files" onClose={onClose}>
    <div className="np-share">
      <div className="np-note"><span>“{info.name}” was added, but these files are not in this project. Presets never carry media, so their references were cleared:</span></div>
      <ul className="np-files">{info.missing.map((f) => <li key={`${f.kind}/${f.name}`}><Icon name={f.kind === 'videos' ? 'media' : f.kind === 'transcripts' ? 'transcript' : 'file'} size={14} /><span className="grow ellipsis">{f.name}</span><em>{f.kind}</em></li>)}</ul>
      <div className="muted small">Add them to this project’s Files (browse, or drop them on the Files button), then pick them in the node. If someone shared the preset as a .zip with its files, importing that ZIP adds them for you.</div>
      <div className="row"><span className="grow" /><button onClick={onClose}>Later</button><button className="primary" onClick={onOpenFiles}><Icon name="folder" /> Open Files</button></div>
    </div>
  </Modal>);
}
