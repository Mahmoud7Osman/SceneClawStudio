import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';
import { api } from '../lib/api.js';
import { toast } from '../lib/notify.jsx';
import { nodeTitle } from '../lib/graph.js';
import './node-presets.css';

// Node presets: a node you configured (settings only, never media) saved in Global, reusable in any project, shareable as .json or .zip.
const size = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b > 0 ? `${Math.max(1, Math.ceil(b / 1e3))} kB` : '');
const TYPE_LABEL = { screencast: 'Screencast Scripting Agent', wpm: 'WPM Calculator', vdesktop: 'Virtual Desktop Agent', actionsync: 'Action Sync', transmod: 'Transcript One-Way Modulator', outwebhook: 'Outgoing Webhook', shellcmd: 'Run Shell Command', delay: 'Delay', startup: 'Startup Trigger', variable: 'Variable', compare: 'Comparison Operator', arithmetic: 'Arithmetic Operator', randomnumber: 'Random Number', setvalue: 'Set Value', inwebhook: 'Incoming Webhook', scriptwriter: 'Script Writer Agent', agentnode: 'Agent', voicebox: 'VoiceBox', transcribe: 'Transcribe', research: 'Research Agent', autocut: 'Autocut Agent', webcontext: 'Web Context Agent', pptx: 'Presentation Parser', pptemplate: 'Presentation as Template', templategen: 'Template Generator Agent', glbmaker: 'GLB Agent', mediasplit: 'Media Splitter', transcriptsplit: 'Transcript Splitter Agent', mcpserver: 'MCP Server', mcptool: 'MCP Tool', recorder: 'Recorder', video: 'Video node', transition: 'Transition node', media: 'Media', transcript: 'Transcript', prompt: 'Prompt', context: 'Context', examples: 'Examples', assets: 'Assets', skill: 'Skill', music: 'Background Track', sfx: 'Sound Pack', brand: 'Brand', template: 'Template', filter: 'Filter' };
export const presetTypeLabel = (t) => (t === 'group' ? 'Node group' : TYPE_LABEL[t] || t);
// the second line of a saved node: its kind, how many nodes a group has, how many files it points at
export const presetHint = (p) => `${presetTypeLabel(p.type)}${p.type === 'group' ? ` · ${p.data?.nodes?.length || 0} nodes` : ''}${p.files?.length ? ` · uses ${p.files.length} file${p.files.length === 1 ? '' : 's'}` : ''}`;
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
    toast('Saved to Global', `“${p.name}”${p.files.length ? ` · ${p.files.length} file reference${p.files.length === 1 ? '' : 's'} (the files themselves are not saved)` : ''} — find it in Nodes → Global Nodes.`);
  } catch (e) { toast('Could not save', e.message, 'error'); }
}

// ---- a GROUP of nodes: the selection (2+ savable nodes) and the wires between them
export const selectedGroup = (project) => {
  const sel = project.nodes.filter((n) => n.selected && canSavePreset(n)); if (sel.length < 2) return null; const ids = new Set(sel.map((n) => n.id));
  return { nodes: sel.map((n) => ({ id: n.id, type: n.type, position: n.position, data: n.data })), edges: project.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
};
export async function saveGroupPreset(project, group) {
  const name = prompt('Name this node group', `Group of ${group.nodes.length} nodes`); if (name === null) return;
  try {
    const p = await api.savePreset(project.id, { group, name: name.trim() || undefined });
    toast('Group saved to Global', `“${p.name}” · ${p.data.nodes.length} nodes, ${p.data.edges.length} wire${p.data.edges.length === 1 ? '' : 's'}${p.files.length ? ` · ${p.files.length} file reference${p.files.length === 1 ? '' : 's'} (the files themselves are not saved)` : ''} — find it in Nodes → Global Nodes.`);
  } catch (e) { toast('Could not save the group', e.message, 'error'); }
}

// ---- Global nodes: the ONE place to manage what you saved to Global (node presets, node groups, SceneClaw clips, saved templates):
// add to the project, share (presets and groups), rename, delete, import a shared .json / .zip
export function PresetPicker({ projectId, onAdd, onAddClip, onAddTemplate, onClose }) {
  const [data, setData] = useState(null); const [q, setQ] = useState(''); const [share, setShare] = useState(null); const [busy, setBusy] = useState(false); const pick = useRef();
  const load = () => Promise.all([api.presets().catch(() => []), api.clips().catch(() => [])]).then(([presets, clips]) => setData({ presets, clips }));
  useEffect(() => { load(); }, []);
  const items = data ? [
    ...data.presets.map((p) => ({ key: `p${p.id}`, kind: 'preset', raw: p, name: presetLabel(p), sub: presetHint(p), icon: p.type === 'group' ? 'copy' : 'archive', add: () => onAdd(p) })),
    ...data.clips.filter((c) => !c.template).map((c) => ({ key: `c${c.id}`, kind: 'clip', raw: c, name: c.name, sub: `SceneClaw clip · ${c.type} · ${c.durationSec}s`, icon: 'film', add: () => onAddClip?.(c) })),
    ...data.clips.filter((c) => c.template).map((c) => ({ key: `t${c.id}`, kind: 'clip', raw: c, name: c.name, sub: c.static ? 'Saved template · static' : `Saved template · ${c.durationSec}s`, icon: 'puzzle', add: () => onAddTemplate?.(c) })),
  ] : [];
  const rename = async (it) => { const n = prompt('Rename', it.raw.name); if (n && n.trim()) { try { await (it.kind === 'preset' ? api.renamePreset(it.raw.id, n.trim()) : api.renameClip(it.raw.id, n.trim())); load(); } catch (e) { toast('Could not rename', e.message, 'error'); } } };
  const del = async (it) => { if (!confirm(`Delete “${it.name}” from Global? Nodes already added from it are not affected.`)) return; try { await (it.kind === 'preset' ? api.deletePreset(it.raw.id) : api.deleteClip(it.raw.id)); toast('Deleted', it.name); load(); } catch (e) { toast('Could not delete', e.message, 'error'); } };
  const doImport = async (file) => {
    if (!file) return; setBusy(true);
    try {
      const r = await api.importPreset(projectId, file); await load();
      toast(r.preset.type === 'group' ? 'Node group imported' : 'Preset imported', `“${r.preset.name}”${r.imported.length ? ` · ${r.imported.length} file${r.imported.length === 1 ? '' : 's'} added to this project` : ''}${r.kept.length ? ` · ${r.kept.length} already here, kept` : ''}${!r.imported.length && r.preset.files.length ? ` · ${r.preset.files.length} file${r.preset.files.length === 1 ? '' : 's'} not included: add them in Files` : ''}`);
      if (r.imported.length) { import('../lib/hooks.js').then((h) => h.bumpFiles()); }
    } catch (e) { toast('Could not import', e.message, 'error'); } finally { setBusy(false); if (pick.current) pick.current.value = ''; }
  };
  const shown = items.filter((it) => !q.trim() || `${it.name} ${it.sub}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (<Modal wide title="Global nodes" onClose={onClose}>
    <div className="np-top"><div className="muted small grow">Everything you saved to Global: nodes and node groups (settings only, never media), SceneClaw clips and templates. Manage them here, and add them from Nodes → Global Nodes. To save several nodes at once, select them, right-click one and choose “Save N nodes to Global”.</div>
      <input ref={pick} type="file" accept=".json,.zip,application/json,application/zip" hidden onChange={(e) => doImport(e.target.files?.[0])} />
      <button disabled={busy} onClick={() => pick.current?.click()}><Icon name="download" /> {busy ? 'Importing…' : 'Import .json / .zip'}</button></div>
    {items.length > 4 && <input className="np-search" value={q} placeholder="Search" onChange={(e) => setQ(e.target.value)} />}
    {!data ? <div className="spinner" /> : !items.length ? <div className="np-empty"><Icon name="archive" size={28} /><div><b>Nothing saved to Global yet</b></div><div className="muted small">Right-click a node (or a selection of nodes) and choose “Save to Global”, or import a file someone shared.</div></div>
      : <div className="np-list">{shown.map((it) => (<div key={it.key} className="np-row" onClick={it.add} title="Add to this project">
        <span className="np-ico"><Icon name={it.icon} size={18} /></span>
        <span className="grow"><b>{it.name}</b><br /><span className="muted small">{it.sub}</span></span>
        <button className="mini primary" onClick={(e) => { e.stopPropagation(); it.add(); }}><Icon name="plus" size={12} /> Add</button>
        {it.kind === 'preset' && <button className="mini ghost" title="Share as file" onClick={(e) => { e.stopPropagation(); setShare(it.raw); }}><Icon name="upload" /></button>}
        <button className="mini ghost" title="Rename" onClick={(e) => { e.stopPropagation(); rename(it); }}><Icon name="edit" /></button>
        <button className="mini ghost" title="Delete" onClick={(e) => { e.stopPropagation(); del(it); }}><Icon name="trash" /></button></div>))}
        {!shown.length && <div className="muted small">Nothing matches.</div>}</div>}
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
