import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { useSfx, DEFAULT_PACK, playPack, packLabel } from '../lib/sfx.js';
import { api } from '../lib/api.js';
import { chromiumGpuView, showNvidia, showNvencFinal } from '../lib/hardwareView.js';
import { refreshAgents, useFilesVersion, bumpFiles, useRenderPrefs } from '../lib/hooks.js';
import { useNoSfxMount, setNoSfxMount, useAudioTags, setAudioTags, AUDIO_TAGS_MIN, AUDIO_TAGS_MAX, AUDIO_TAGS_DEFAULT } from '../lib/previewPrefs.js';
import { toast } from '../lib/notify.jsx';
import { copyText } from '../lib/links.js';

import { createPortal } from 'react-dom';
import './settings-window.css';

// Settings window: a large centred window laid out like Windows Settings (sections on the left, the selected section's settings on the right).
const SECTIONS = [
  { group: 'Generation', items: [
    { id: 'agents', label: 'Agents', icon: 'bot', desc: 'Planning mode and the agents that build your scenes.' },
    { id: 'skills', label: 'Skills', icon: 'spark', desc: 'Skill packs the agents can follow.' },
  ] },
  { group: 'Sound & voice', items: [
    { id: 'sound', label: 'Sound effects', icon: 'volume', desc: 'The sound pack and effects used in this project.' },
    { id: 'voice', label: 'Voice', icon: 'mic', desc: 'Narration and speech settings.' },
  ] },
  { group: 'System', items: [
    { id: 'remote', label: 'Remote rendering', icon: 'plug', desc: 'Render on another machine.' },
  ] },
];
const ALL = SECTIONS.flatMap((g) => g.items);

export default function SettingsPanel({ project, updateSettings, onClose }) {
  const [sub, setSubRaw] = useState(() => { let t = null; try { t = localStorage.getItem('sf.settingsTab'); } catch { /* storage blocked */ } return ALL.some((x) => x.id === t) ? t : 'agents'; }); // Render + Hardware live in the Render dialog
  const [q, setQ] = useState('');
  useEffect(() => { try { localStorage.setItem('sf.settingsTab', sub); } catch { /* storage blocked */ } }, [sub]);
  // an agent being edited with unsaved changes: ask before throwing them away (close, Esc, another section)
  const dirty = useRef(false);
  const guard = () => !dirty.current || confirm('Discard your unsaved changes to this agent?');
  const close = () => { if (guard()) { dirty.current = false; onClose?.(); } };
  const setSub = (id) => { if (id !== sub && guard()) { dirty.current = false; setSubRaw(id); } };
  const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-bg') && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) closeRef.current(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);
  const cur = ALL.find((x) => x.id === sub) || ALL[0];
  const needle = q.trim().toLowerCase();
  const groups = SECTIONS.map((g) => ({ ...g, items: g.items.filter((x) => !needle || `${x.label} ${x.desc}`.toLowerCase().includes(needle)) })).filter((g) => g.items.length);
  return createPortal(<div className="sw-overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
    <div className="sw-window" role="dialog" aria-label="Settings">
      <div className="sw-titlebar"><Icon name="settings" size={16} /><b>Settings</b><span className="grow" /><button className="ghost sw-close" title="Close (Esc)" onClick={close}><Icon name="x" size={14} /></button></div>
      <div className="sw-body">
        <nav className="sw-side" aria-label="Settings sections">
          <div className="sw-search"><Icon name="search" size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a setting" aria-label="Find a setting" /></div>
          {groups.map((g) => <div key={g.group} className="sw-group"><div className="sw-grouphead">{g.group}</div>
            {g.items.map((x) => <button key={x.id} className={`sw-nav ${sub === x.id ? 'on' : ''}`} onClick={() => setSub(x.id)}><span className="sw-navico"><Icon name={x.icon} size={16} /></span>{x.label}</button>)}
          </div>)}
          {!groups.length && <div className="muted small sw-none">No matching section.</div>}
          <div className="sw-sidefoot muted small">Project: <b>{project.name || project.id}</b></div>
        </nav>
        <main className="sw-main">
          <header className="sw-pagehead"><span className="sw-pageico"><Icon name={cur.icon} size={22} /></span><div><h2>{cur.label}</h2><div className="muted">{cur.desc}</div></div></header>
          <div className="sw-content" key={cur.id}>
            {sub === 'agents' && <><PlanningMode project={project} updateSettings={updateSettings} /><TurnLimits /><AgentsEditor onDirty={(d) => { dirty.current = d; }} /></>}
                    {sub === 'skills' && <SkillPacks />}
            {sub === 'remote' && <RemoteRendering />}
            {sub === 'voice' && <VoiceSettings project={project} updateSettings={updateSettings} />}
            {sub === 'sound' && <div className="form"><div className="hint info">Frame rate, quality, file size, format, render threads and GPU options live in the <b>Render video</b> dialog (toolbar).</div><SfxSettings project={project} updateSettings={updateSettings} /></div>}
          </div>
        </main>
      </div>
    </div>
  </div>, document.body);
}

// ---- Visual Design Agent planning mode (per project) ------------------------------------------------------
function PlanningMode({ project, updateSettings }) {
  const on = !!project.settings?.vda?.maxPrecision;
  return (<div className="form">
    <label className="check"><input type="checkbox" checked={on} onChange={(e) => updateSettings({ vda: { ...(project.settings?.vda || {}), maxPrecision: e.target.checked } })} /> <b>Max Visual Perfectness Planning Mode</b></label>
    <div className="muted small">Off by default. The Visual Design Agent then plans every visual and motion exactly: where each element sits in the frame, its shape, colour, text and size, timecodes to a tenth of a second, motion paths, speed and easing in plain words, transitions, camera and sound beats. The plan is much longer and slower and costs more tokens, but the Remotion agent has far less to guess. It applies to the next Generate of each node (this project).</div>
  </div>);
}

// ---- Agent turn limits (whole app, not per project) -------------------------------------------------------
function TurnLimits() {
  const [lim, setLim] = useState(null); const [text, setText] = useState(''); const [err, setErr] = useState('');
  const call = (opts) => fetch('/api/agent-limits', opts).then((r) => { if (!r.ok) throw new Error(r.status === 404 ? 'Restart the backend to use this setting.' : `HTTP ${r.status}`); return r.json(); })
    .then((j) => { setLim(j); setText(j.turns ? String(j.turns) : ''); setErr(''); }).catch((e) => setErr(e.message));
  useEffect(() => { call(); }, []);
  const save = (patch) => call({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
  const commit = () => { if (lim && text !== (lim.turns ? String(lim.turns) : '')) save({ turns: text === '' ? null : Number(text) }); };
  return (<div className="form">
    <label className="check"><input type="checkbox" checked={!!lim?.off} disabled={!lim} onChange={(e) => save({ off: e.target.checked })} /> <b>Remove agent turn limits</b></label>
    <label>Raise the limit to (turns)
      <input type="number" min="1" max="1000" step="1" value={text} disabled={!lim || lim.off} placeholder="each agent's own limit" onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} /></label>
    <div className="muted small">A turn is one reply from Claude plus the tools it uses. The limit stops an agent stuck in a loop; a long video may need more. A number here only raises an agent's own limit, never lowers it. Without a limit, a stuck agent keeps spending until you cancel the run. Applies to every project, from the next agent run.</div>
    {err && <div className="err">{err}</div>}
  </div>);
}

// ---- Agents -------------------------------------------------------------------------------------------
const BLANK = { id: '', name: '', version: '1', description: '', stage: 3, enabled: true, models: [{ id: 'sonnet', label: 'Sonnet' }], defaultModel: 'sonnet', allowedTools: ['Read'], permissionMode: 'default', producesScene: false, systemPrompt: '' };
const MODEL_PRESETS = [{ id: 'haiku', label: 'Haiku' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }];

function AgentsEditor({ onDirty }) {
  const [list, setList] = useState([]); const [meta, setMeta] = useState({ tools: [], permissionModes: [] });
  const [edit, setEditRaw] = useState(null); const [err, setErr] = useState('');
  const orig = useRef(null); // the agent as it was opened, to tell unsaved edits apart
  const setEdit = (v) => { if (typeof v !== 'function') orig.current = v ? JSON.stringify(v) : null; setEditRaw(v); };
  const dirty = !!edit && JSON.stringify(edit) !== orig.current;
  useEffect(() => { onDirty?.(dirty); }, [dirty]);
  useEffect(() => () => onDirty?.(false), []);
  const load = () => api.agentsFull().then(setList).catch((e) => setErr(e.message));
  useEffect(() => { load(); api.agentsMeta().then(setMeta).catch((e) => setErr(e.message)); }, []);
  const save = async () => {
    setErr('');
    try { await api.saveAgent(edit); toast('Agent saved', `${edit.name} is available everywhere.`); setEdit(null); load(); refreshAgents(); } catch (e) { setErr(e.message); }
  };
  const remove = async (a) => {
    if (!confirm(a.overridden ? `Reset "${a.name}" to its built-in version?` : `Delete agent "${a.name}"?`)) return;
    try { await api.deleteAgent(a.id); setEdit(null); load(); refreshAgents(); } catch (e) { setErr(e.message); }
  };
  const toggle = async (a) => { setErr(''); try { await api.saveAgent({ ...a, enabled: !a.enabled }); load(); refreshAgents(); } catch (e) { setErr(e.message); } };
  const set = (patch) => setEdit((e) => ({ ...e, ...patch }));

  if (edit) return (<div className="form">
    <div className="row"><button className="ghost" onClick={() => (!dirty || confirm('Discard your unsaved changes to this agent?')) && setEdit(null)}>← Agents</button><b className="grow">{edit.name}</b></div>
    {edit.builtIn && <div className="hint info small">Built-in agent: saving stores your version in your SceneClaw data folder (agents/) and overrides it. You can reset it later.</div>}
    <div className="row">
      <label className="grow">ID<input value={edit.id} disabled readOnly /></label>
      <label style={{ width: 70 }}>Version<input value={edit.version} onChange={(e) => set({ version: e.target.value })} /></label>
      <label style={{ width: 70 }} title="Pipeline order: lower stages run first; same stage = side by side">Stage<input type="number" min="0" max="99" value={edit.stage} onChange={(e) => set({ stage: +e.target.value })} /></label>
    </div>
    <label>Name<input value={edit.name} onChange={(e) => set({ name: e.target.value })} /></label>
    <label>Description<input value={edit.description} onChange={(e) => set({ description: e.target.value })} /></label>
    <h4>Models</h4>
    {edit.models.map((m, i) => (<div key={i} className="row">
      <input className="grow" value={m.id} placeholder="model id / alias" onChange={(e) => set({ models: edit.models.map((x, k) => (k === i ? { ...x, id: e.target.value } : x)), ...(edit.defaultModel === m.id ? { defaultModel: e.target.value } : {}) })} />
      <input className="grow" value={m.label} placeholder="label" onChange={(e) => set({ models: edit.models.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })} />
      <label className="check" title="Default"><input type="radio" checked={edit.defaultModel === m.id} onChange={() => set({ defaultModel: m.id })} />default</label>
      <button className="mini ghost" disabled={edit.models.length < 2} onClick={() => set({ models: edit.models.filter((_, k) => k !== i) })}><Icon name="x" /></button>
    </div>))}
    <div className="row">{MODEL_PRESETS.filter((p) => !edit.models.some((m) => m.id === p.id)).map((p) => <button key={p.id} className="mini" onClick={() => set({ models: [...edit.models, p] })}>+ {p.label}</button>)}
      <button className="mini" onClick={() => set({ models: [...edit.models, { id: '', label: '' }] })}>+ custom</button></div>
    <h4>Tools the agent may use</h4>
    <div className="row">{meta.tools.map((t) => <label key={t} className="check"><input type="checkbox" checked={edit.allowedTools.includes(t)} onChange={(e) => set({ allowedTools: e.target.checked ? [...edit.allowedTools, t] : edit.allowedTools.filter((x) => x !== t) })} />{t}</label>)}</div>
    {edit.allowedTools.includes('Bash') && <div className="hint small">Bash lets the agent run shell commands on your machine.</div>}
    <div className="row">
      <label className="grow">Permission mode<select value={edit.permissionMode || 'default'} onChange={(e) => set({ permissionMode: e.target.value })}>{meta.permissionModes.map((p) => <option key={p}>{p}</option>)}</select></label>
      <label title="Global skills (Files → Global, .md) this agent always receives, without attaching a Skill node. The agent reads the linked reference files on demand.">Always-applied skills (comma-separated)
        <ListInput value={edit.autoSkills || []} placeholder="global/remotion-best-practices.md" onChange={(autoSkills) => set({ autoSkills })} /></label>
      <label className="check" title="Writes src/scenes/<node>.tsx — compile-checked, versioned, used in the video"><input type="checkbox" checked={!!edit.producesScene} onChange={(e) => set({ producesScene: e.target.checked })} />Produces the scene</label>
      <label className="check"><input type="checkbox" checked={edit.enabled !== false} onChange={(e) => set({ enabled: e.target.checked })} />Enabled</label>
    </div>
    <label>System prompt<textarea rows={12} value={edit.systemPrompt} onChange={(e) => set({ systemPrompt: e.target.value })} /></label>
    {err && <div className="err">{err}</div>}
    <div className="row"><button className="primary grow" onClick={save}>Save agent</button>
      {(!edit.builtIn || edit.overridden) && <button className="danger" onClick={() => remove(edit)}>{edit.overridden ? 'Reset to built-in' : 'Delete'}</button>}</div>
  </div>);

  return (<>
    <div className="muted small">Agents run in pipeline order by stage. Every enabled agent gets its own panel on each node.</div>
    <ul className="cards">{list.map((a) => (<li key={a.id}>
      <span className="chip">{a.stage}</span>
      <div className="grow"><b>{a.name}</b> <span className="muted small">{a.key}{a.builtIn ? (a.overridden ? ' · built-in (customized)' : ' · built-in') : ' · custom'}{a.producesScene ? ' · scene' : ''}</span></div>
      <label className="check" title="Enabled"><input type="checkbox" checked={a.enabled !== false} onChange={() => toggle(a)} /></label>
      <button className="mini" onClick={() => { setEdit({ ...BLANK, ...a, permissionMode: a.permissionMode || 'default' }); }}>edit</button>
    </li>))}</ul>
    {err && <div className="err">{err}</div>}
  </>);
}

// A comma-separated list field: keeps the typed text (a trailing comma or space) and only re-reads the list when it changes from outside.
const splitList = (t) => t.split(',').map((x) => x.trim()).filter(Boolean);
function ListInput({ value, onChange, ...rest }) {
  const [text, setText] = useState(value.join(', '));
  const key = value.join('\n');
  useEffect(() => { setText((t) => (splitList(t).join('\n') === key ? t : value.join(', '))); }, [key]);
  return <input {...rest} value={text} onChange={(e) => { setText(e.target.value); onChange(splitList(e.target.value)); }} />;
}

// ---- Hardware acceleration (app-wide: the same in every project) -----------------------------------------------------------------
export function HardwareSettings({ project, updateSettings }) {
  const [prefs, savePref] = useRenderPrefs(); // app-wide, not per project
  const h = { gpuChromium: false, gpuEncode: false, nvencFinal: false, ...(prefs?.hardware || {}) };
  const set = (patch) => savePref('hardware', { ...h, ...patch });
  const [info, setInfo] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const check = async (refresh) => { setBusy(true); setErr(''); try { const r = await fetch(`/api/hardware${refresh ? '?refresh=1' : ''}`); const j = await r.json().catch(() => ({})); if (!r.ok || !j.gpu) throw new Error(j.error || r.statusText || `HTTP ${r.status}`); setInfo(j); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const [compat, setCompat] = useState(null); const [prep, setPrep] = useState(false); const [cerr, setCerr] = useState('');
  const loadCompat = () => fetch('/api/hardware/nvenc-compat').then((r) => (r.ok ? r.json() : null)).then((j) => j && setCompat(j)).catch(() => {});
  const prepare = async () => { setPrep(true); setCerr(''); try { const r = await fetch('/api/hardware/nvenc-compat/prepare', { method: 'POST' }); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); setCompat(j); } catch (e) { setCerr(e.message); } finally { setPrep(false); } };
  useEffect(() => { check(false); loadCompat(); }, []);
  const nv = info?.systemFfmpeg?.test?.state === 'ok';
  const view = chromiumGpuView(info); const nvidia = showNvidia(info); const nvFinal = showNvencFinal(info);
  const Row = ({ ok, label, detail }) => (<div className={`hw-row ${ok === true ? 'ok' : ok === false ? 'no' : ''}`}><span className="hw-dot">{ok === true ? <Icon name="check" /> : ok === false ? <Icon name="x" /> : '–'}</span><span><b>{label}</b>{detail && <small>{detail}</small>}</span></div>);
  return (<div className="form">
    <div className="muted small">Settings for every render, in every project (saved once for the whole app). All options are <b>off by default</b>: the default path (CPU) is the one that always works.</div>

    <div className="grp">
      <div className="grp-t">Chromium — drawing the frames</div>
      <label className="check" title={`Remotion draws every frame in headless Chromium. This renders every frame on the GPU${view ? ` through ${view.name}` : ''} instead of on the CPU.`}><input type="checkbox" checked={!!h.gpuChromium} onChange={(e) => set({ gpuChromium: e.target.checked })} /> Launch headless Chromium with GPU flags{view ? <span className="badge-os">{view.name}</span> : null}</label>
      {h.gpuChromium && view && <div className="fhelp">{view.help} It helps 3D / WebGL, blur, shadows and filters.</div>}
      {view?.warn && <div className="hint">{view.warn}</div>}
    </div>

    {info && !nvidia && <div className="grp"><div className="grp-t">ffmpeg — encoding the video</div><div className="fhelp">NVENC is NVIDIA-only and is not available on macOS, so there are no GPU encoding options here.</div></div>}
    {(!info || nvidia) && <div className="grp">
      <div className="grp-t">ffmpeg — encoding the video</div>
      <label className={`check ${!nv ? 'off' : ''}`} title="Node previews are cut out of the full render with your system ffmpeg. This uses the GPU's NVENC encoder for that step."><input type="checkbox" checked={!!h.gpuEncode && nv} disabled={!nv} onChange={(e) => set({ gpuEncode: e.target.checked })} /> Use GPU (NVENC) to cut node previews{!nv && info ? ' — not available here' : ''}</label>
      {nvFinal && <>
      <label className={`check ${!nv ? 'off' : ''}`} title="Remotion encodes the final MP4 with its own CPU-only ffmpeg. This runs it through a private folder (nvenv_compatibility) holding a copy of your system ffmpeg, and rewrites libx264 to h264_nvenc. If anything fails, the render is retried on the CPU automatically."><input type="checkbox" checked={!!h.nvencFinal && nv} disabled={!nv} onChange={(e) => set({ nvencFinal: e.target.checked })} /> Use GPU (NVENC) for the final MP4 <span className="badge-exp">experimental</span></label>
      {h.nvencFinal && nv && <div className="fhelp">Applies to full renders and per-node renders; “Draft render” always stays on the CPU. On any error the render is retried on the CPU, and the log says so.</div>}
      <div className="hw-compat">
        <div className="hw-compat-t"><span>Compatibility folder</span><button className="mini" disabled={prep || !nv} onClick={prepare}>{prep ? 'Preparing…' : compat?.prepared ? '↻ Rebuild' : 'Prepare now'}</button></div>
        <code className="hw-path">{compat?.dir || '…/nvenv_compatibility'}</code>
        {compat?.ready && <div className="fhelp">Ready · {compat.ffmpegVersion?.replace(/ Copyright.*/, '')} copied from the system · zscale OK · libfdk_aac OK · NVENC test OK{compat.stale ? ' · it is re-checked before the next NVENC render (the system ffmpeg changed, or it was prepared by an older version)' : ''}</div>}
        {compat?.prepared && !compat.ready && <div className="err">Not usable: {compat.error || 'verification failed'}</div>}
        {!compat?.prepared && <div className="fhelp">Not built yet. It is built (about a second, 23 MB) automatically before the first NVENC render, or press Prepare now. It holds Remotion's compositor and a <b>copy</b> of the system ffmpeg/ffprobe, so Remotion never touches /usr/bin.</div>}
        {cerr && <div className="err">{cerr}</div>}
      </div>
      </>}
    </div>}

    <div className="grp">
      <div className="grp-t">GPU support check <button className="mini ghost" disabled={busy} onClick={() => check(true)}>{busy ? 'Checking…' : '↻ Check again'}</button></div>
      {err && <div className="err">{err}</div>}
      {!info && !err && <div className="muted small">Checking…</div>}
      {info && <div className="hw">
        {nvidia && <Row ok={info.gpu.found} label={info.gpu.found ? info.gpu.name : 'No NVIDIA GPU found'} detail={info.gpu.found ? `driver ${info.gpu.driver} · ${info.gpu.usedMB ?? '?'} / ${info.gpu.memoryMB ?? '?'} MiB in use` : info.gpu.detail} />}
        {view && <Row ok={view.row.ok} label={view.row.label} detail={view.row.detail} />}
        {nvidia && <Row ok={nv} label="System ffmpeg · NVENC" detail={info.systemFfmpeg.test.state === 'ok' ? `H.264 ${info.systemFfmpeg.nvenc.h264 ? 'yes' : 'no'} · HEVC ${info.systemFfmpeg.nvenc.hevc ? 'yes' : 'no'} · AV1 ${info.systemFfmpeg.nvenc.av1 ? 'yes' : 'no'} — ${info.systemFfmpeg.test.detail}` : info.systemFfmpeg.test.detail} />}
        {nvidia && <Row ok={info.remotionFfmpeg.nvenc} label="Remotion's bundled ffmpeg" detail={info.remotionFfmpeg.nvenc ? 'has NVENC' : `CPU only (${info.remotionFfmpeg.encoders.join(', ') || 'libx264'}), no NVENC`} />}
        {nvidia && <Row ok={info.remotion.nvencSupport} label={`Remotion ${info.remotion.version || '?'} · hardware encoding`} detail={info.remotion.nvencSupport ? 'this version can use NVENC' : 'this version cannot ask for NVENC by itself (newer releases can). The experimental option above works around it with the compatibility folder.'} />}
      </div>}
      {nvidia && <details className="plain"><summary>How to check ffmpeg yourself</summary>
        <div className="muted small">Does your ffmpeg have a GPU encoder?</div>
        <pre className="hw-cmd">ffmpeg -hide_banner -encoders | grep -E "nvenc|vaapi|qsv"</pre>
        <div className="muted small">Does it really work with your driver? (no error and exit 0 = yes)</div>
        <pre className="hw-cmd">{'ffmpeg -f lavfi -i testsrc=duration=2:size=1280x720 -c:v h264_nvenc -f null -'}</pre>
        <div className="muted small">Remotion uses its own ffmpeg:</div>
        <pre className="hw-cmd">cd core &amp;&amp; npx remotion ffmpeg -hide_banner -encoders | grep -E "nvenc|x264"</pre>
        <div className="muted small">Watch the GPU while rendering: <code>nvidia-smi dmon -s u</code> (the “enc” column is the video encoder).</div>
      </details>}
    </div>
  </div>);
}

// ---- Sound effects (per project): the pack agents use when no Sound Pack node chooses one, and whether agents add sounds at all ----
function SfxSettings({ project, updateSettings }) {
  const sfx = useSfx(); const cur = project.settings?.sfx || {}; const noMount = useNoSfxMount(); const savedTags = useAudioTags(); const [tagVal, setTagVal] = React.useState(savedTags); React.useEffect(() => setTagVal(savedTags), [savedTags]);
  const set = (patch) => updateSettings({ sfx: { ...cur, ...patch } });
  const commitTags = () => { if (tagVal !== savedTags) setAudioTags(tagVal); }; // applied when you let go: the preview player is rebuilt, so not on every tick
  const mountToggle = (<>
    <div className="field"><label><b>Audio tags in the preview</b> <span className="muted small">{tagVal}{tagVal === AUDIO_TAGS_DEFAULT ? ' (default)' : ''}</span></label>
      <input type="range" min={AUDIO_TAGS_MIN} max={AUDIO_TAGS_MAX} step="1" value={tagVal} onChange={(e) => setTagVal(+e.target.value)} onPointerUp={commitTags} onKeyUp={commitTags} onBlur={commitTags} />
      <div className="muted small">Live preview only, in this browser: how many sounds the player can play at the same moment (it pre-creates that many silent audio elements). A scene with many sound effects needs a high number, or the preview drops the scene; a lower number starts the preview a little lighter. {AUDIO_TAGS_MIN} is Remotion's default, {AUDIO_TAGS_DEFAULT} is this app's. Changing it restarts the preview player.</div>
      {tagVal !== AUDIO_TAGS_DEFAULT && <button className="mini" onClick={() => { setTagVal(AUDIO_TAGS_DEFAULT); setAudioTags(AUDIO_TAGS_DEFAULT); }}>Reset to {AUDIO_TAGS_DEFAULT}</button>}</div>
    <label className="check"><input type="checkbox" checked={noMount} onChange={(e) => setNoSfxMount(e.target.checked)} /> <b>Disable SFX mounting</b></label>
    <div className="muted small">Live preview only, in this browser: sound effects are not played or mounted in the preview. Turn it on when the preview drops a scene with “Tried to simultaneously mount 129 &lt;Html5Audio /&gt; tags” (the player allows 128 at once, and a scene with a sound on every word or beat exceeds it), or when the preview stutters on a scene with very many effects. Music, voice and the media's own audio keep playing. The final render and the project are not changed, so the effects are still in the exported video. Turn it off to hear them again.</div>
  </>);
  if (!sfx) return <>{mountToggle}<div className="muted small">Loading…</div></>;
  if (!sfx.available) return <>{mountToggle}<div className="muted small">No sound library found. Run <code>node core/sfx/bake-sensory-ui.mjs</code> (Sensory UI) or <code>npm install uisfx</code> in core/.</div></>;
  const pack = cur.pack || DEFAULT_PACK; const groups = [...new Set(sfx.packs.map((p) => p.providerLabel))];
  return (<>
    {mountToggle}
    <label className="check"><input type="checkbox" checked={cur.agents !== false} onChange={(e) => set({ agents: e.target.checked })} /> <b>Let the agents add sound effects</b></label>
    <div className="muted small">The project's default pack. A Sound Pack node on a node (or on Start) overrides it.</div>
    {groups.map((g) => (<div key={g}>
      <div className="menu-group">{g}</div>
      <div className="sfx-list">{sfx.packs.filter((p) => p.providerLabel === g).map((p) => (
        <div key={p.id} className={`skill-row ${pack === p.id ? 'on' : ''}`} onClick={() => set({ pack: p.id })} title={p.bestFor}>
          <button className="mini" title="Listen: tap → success → complete" onClick={(e) => { e.stopPropagation(); playPack(p.id); }}><Icon name="play" /></button>
          <span className="grow"><b>{p.label}</b> <span className="muted small">{p.description}</span></span>{pack === p.id && <span><Icon name="check" /></span>}</div>))}</div>
    </div>))}
    <div className="muted small">Default: {packLabel(sfx, pack)}.</div>
  </>);
}

// ---- Voice (ToolBox → VoiceBox) -------------------------------------------------------------------------
function VoiceSettings({ project, updateSettings }) {
  const mode = project.settings?.voice?.mode === 'claude' ? 'claude' : 'direct';
  const set = (m) => updateSettings({ voice: { ...(project.settings?.voice || {}), mode: m } });
  const [ep, setEp] = useState(null); const [status, setStatus] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api.voiceboxConfig().then(setEp).catch((e) => setStatus(e.message)); }, []);
  const saveTest = async () => {
    setBusy(true); setStatus('');
    try {
      const saved = await api.saveVoiceboxConfig({ host: ep.host, port: ep.port }); setEp((o) => ({ ...o, ...saved }));
      const r = await api.voiceboxProfiles();
      setStatus(r.ok ? `Connected to ${r.url} · ${r.profiles.length} voice profile${r.profiles.length === 1 ? '' : 's'}` : `Saved, but Voicebox is not reachable at ${r.url}: ${r.error}`);
    } catch (e) { setStatus(e.message); } finally { setBusy(false); }
  };
  return (<div className="form">
    {ep && (<section className="agent"><header><i><Icon name="plug" /></i><div><b>Voicebox server</b><div className="muted small">Where Voicebox runs. Applies to every project and takes effect on the next call (no restart). Defaults: {ep.defaults.host}:{ep.defaults.port}. In Docker use host.docker.internal for a Voicebox on the host.</div></div></header>
      <div className="row"><label className="grow">Host<input value={ep.host} placeholder={ep.defaults.host} onChange={(e) => setEp({ ...ep, host: e.target.value })} /></label>
        <label style={{ width: 110 }}>Port<input type="number" min="1" max="65535" value={ep.port} placeholder={String(ep.defaults.port)} onChange={(e) => setEp({ ...ep, port: e.target.value })} /></label></div>
      <div className="row"><button className="primary" disabled={busy} onClick={saveTest}>{busy ? 'Testing…' : 'Save & test'}</button>
        <button disabled={busy} onClick={() => setEp({ ...ep, host: ep.defaults.host, port: ep.defaults.port })}>Reset to default</button></div>
      {status && <div className={`small ${status.startsWith('Connected') ? '' : 'err'}`}>{status}</div>}
    </section>)}
    <div className="muted small">How “Generate Speech in VoiceBox” talks to Voicebox (this project). The audio is imported into your project files either way.</div>
    <label>Import the generated audio into<select value={project.settings?.voice?.importTo === 'assets' ? 'assets' : 'videos'} onChange={(e) => updateSettings({ voice: { ...(project.settings?.voice || {}), importTo: e.target.value } })}>
      <option value="videos">Files → Media (default: usable as a node's source and transcribable)</option><option value="assets">Files → Assets (a file the scenes may use)</option></select></label>
    {[['direct', 'Direct (default)', 'The backend calls the Voicebox MCP server itself. Deterministic: your exact text, instant, no model tokens.'],
      ['claude', 'Through Claude', 'Runs claude -p with the “voicebox” MCP server registered in Claude (claude mcp add …). The tool calls are visible in the Terminal, but it costs a model turn and Claude could in theory alter the text.']].map(([k, t, d]) => (
      <label key={k} className={`skill-row ${mode === k ? 'on' : ''}`} style={{ alignItems: 'flex-start' }}>
        <input type="radio" name="voice-mode" checked={mode === k} onChange={() => set(k)} style={{ width: 'auto', marginTop: 4 }} />
        <span className="grow" style={{ whiteSpace: 'normal' }}><b>{t}</b><br /><span className="muted small">{d}</span></span></label>))}
  </div>);
}

// ---- Downloaded skill packs ------------------------------------------------------------------------------
// Only packs downloaded from the catalog are listed/updated here; skills you created ("Save result as skill") are never touched.
function SkillPacks() {
  const [d, setD] = useState(null); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const load = () => api.skillSources().then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const run = async (key, fn, done) => { setErr(''); setBusy(key); try { const r = await fn(); setD(r); bumpFiles(); done?.(r); } catch (e) { setErr(e.message); } finally { setBusy(''); } };
  const check = () => run('check', api.checkSkillUpdates, (r) => { const n = (r.results || []).filter((x) => x.updateAvailable).length; const bad = (r.results || []).find((x) => x.error);
    toast(bad ? 'Could not check' : n ? `${n} update${n > 1 ? 's' : ''} available` : 'Skills are up to date', bad ? bad.error : n ? 'Press “Update” on the pack.' : 'Nothing newer upstream.', bad ? 'error' : n ? 'info' : 'ok'); });
  const installed = d?.installed || [];
  const when = (t) => (t ? new Date(t).toLocaleString() : '—');
  return (<div className="form">
    <div className="muted small">Skill packs downloaded from GitHub are applied automatically to the agents that use them (Settings → Agents → <i>Always-applied skills</i>); you never attach them by hand, so they are hidden from Files and the Skill picker. “Check for skills update” only looks at these packs, never at skills you created.</div>
    <div className="row"><button className="primary" disabled={!!busy || !installed.length} onClick={check}>{busy === 'check' ? 'Checking…' : 'Check for skills update'}</button></div>
    {err && <div className="err pre">{err}</div>}
    {(d?.catalog || []).map((c) => { const s = installed.find((x) => x.id === c.id); return (
      <section key={c.id} className="agent"><header><i><Icon name="puzzle" /></i><div><b>{c.title}</b> <span className="muted small">{c.repo}</span><div className="muted small">{c.description}</div></div></header>
        {s ? (<>
          <div className="small">Installed {s.entries.length} skills{s.version ? ` · v${s.version}` : ''} · commit <code>{s.sha.slice(0, 7)}</code> · updated {when(s.updatedAt)}</div>
          <div className="small muted">Last checked {when(s.checkedAt)}{s.checkError ? ` — ${s.checkError}` : ''}</div>
          {s.updateAvailable && <div className="hint info"><Icon name="upload" /> Update available (<code>{s.latestSha.slice(0, 7)}</code>)</div>}
          <details className="plain"><summary>{s.entries.length} skills in this pack</summary><ul className="cards">{s.entries.map((e) => <li key={e}><span className="grow small">{e}</span></li>)}</ul>{s.skipped?.length > 0 && <div className="muted small">Skipped (name already used by one of your files): {s.skipped.join(', ')}</div>}</details>
          <div className="row"><button className={s.updateAvailable ? 'primary grow' : 'grow'} disabled={!!busy} onClick={() => run(`u-${c.id}`, () => api.installSkillSource(c.id), () => toast('Skills updated', c.title))}>{busy === `u-${c.id}` ? 'Updating…' : s.updateAvailable ? 'Update now' : 'Reinstall'}</button>
            <button className="danger" disabled={!!busy} onClick={() => confirm(`Remove ${c.title}?`) && run(`r-${c.id}`, () => api.removeSkillSource(c.id))}>Remove</button></div>
        </>) : <button className="primary" disabled={!!busy} onClick={() => run(`i-${c.id}`, () => api.installSkillSource(c.id), () => toast('Skills installed', `${c.title} → global skills`))}>{busy === `i-${c.id}` ? 'Downloading…' : 'Install'}</button>}
      </section>); })}
  </div>);
}

// ---- Remote rendering: let other SceneClaw instances render on THIS computer (their "Remote Rendering" box) ------
function RemoteRendering() {
  const [c, setC] = useState(null); const [err, setErr] = useState(''); const [copied, setCopied] = useState(false);
  const load = () => fetch('/api/remote-render').then((x) => x.json()).then(setC).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const put = async (accept) => { setErr(''); try { const r = await fetch('/api/remote-render', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accept }) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); setC(j); } catch (e) { setErr(e.message); } };
  if (!c) return <div className="form muted small">Loading…</div>;
  return (<div className="form">
    <div className="hint info">Lets another SceneClaw send its project here as a ZIP and have <b>this</b> computer render it (its media, assets and render settings come in the ZIP), then take the finished video back. To use another computer for your own renders, open <b>Render video</b> and tick <b>Remote Rendering</b>.</div>
    <label className="check"><input type="checkbox" checked={!!c.accept.enabled} onChange={(e) => put({ enabled: e.target.checked })} /> <b>Accept remote renders</b> on port {c.port}</label>
    {c.accept.enabled && <>
      <div className="muted small">{c.listening ? <>Listening on port <b>{c.port}</b> on every network interface of this computer. Give the other SceneClaw this computer's address and the token below.</> : c.error ? <span className="err" style={{ margin: 0 }}>Not listening: {c.error}</span> : 'Starting…'}</div>
      <label className="small muted">Access token</label>
      <div className="row"><input readOnly value={c.accept.token} onFocus={(e) => e.target.select()} style={{ fontFamily: 'ui-monospace, Menlo, monospace' }} />
        <button type="button" className="mini" onClick={async () => { if (!(await copyText(c.accept.token))) return toast('Could not copy the token', 'Select it and copy it by hand.', 'error'); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" className="mini" title="Makes the old token stop working" onClick={() => put({ regenerate: true })}>New token</button></div>
      <div className="hint warn">A remote project can contain code (its generated scenes run while rendering) and is sent without encryption. Only share the token with computers you trust, and use this on a private network or through a VPN / SSH tunnel, never open to the internet.</div>
    </>}
    {err && <div className="err">{err}</div>}
  </div>);
}
