import React, { useEffect, useState } from 'react';
import { useSfx, DEFAULT_PACK } from '../lib/sfx.js';
import { api } from '../lib/api.js';
import { chromiumGpuView, showNvidia, showNvencFinal } from '../lib/hardwareView.js';
import { refreshAgents, useFilesVersion, bumpFiles } from '../lib/hooks.js';
import { toast } from '../lib/notify.jsx';

export default function SettingsPanel({ project, updateSettings }) {
  const [sub, setSub] = useState(() => localStorage.getItem('sf.settingsTab') || 'agents');
  useEffect(() => { localStorage.setItem('sf.settingsTab', sub); }, [sub]);
  return (<div className="panel">
    <div className="tabs sub">{[['agents', 'Agents'], ['brand', 'Brand kit'], ['render', 'Render'], ['hardware', 'Hardware'], ['voice', 'Voice'], ['skills', 'Skills']].map(([k, l]) => <button key={k} className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>{l}</button>)}</div>
    {sub === 'agents' && <><PlanningMode project={project} updateSettings={updateSettings} /><AgentsEditor /></>}
    {sub === 'brand' && <BrandKit />}
    {sub === 'skills' && <SkillPacks />}
    {sub === 'voice' && <VoiceSettings project={project} updateSettings={updateSettings} />}
    {sub === 'render' && <RenderSettings project={project} updateSettings={updateSettings} />}
    {sub === 'hardware' && <HardwareSettings project={project} updateSettings={updateSettings} />}
  </div>);
}

// ---- Visual Design Agent planning mode (per project) ------------------------------------------------------
function PlanningMode({ project, updateSettings }) {
  const on = !!project.settings?.vda?.maxPrecision;
  return (<div className="form">
    <label className="check"><input type="checkbox" checked={on} onChange={(e) => updateSettings({ vda: { ...(project.settings?.vda || {}), maxPrecision: e.target.checked } })} /> <b>Max Visual Perfectness Planning Mode</b></label>
    <div className="muted small">Off by default. The Visual Design Agent then plans every visual and motion exactly: where each element sits in the frame, its shape, colour, text and size, timecodes to a tenth of a second, motion paths, speed and easing in plain words, transitions, camera and sound beats. The plan is much longer and slower and costs more tokens, but the Remotion agent has far less to guess. It applies to the next Generate of each node (this project).</div>
  </div>);
}

// ---- Agents -------------------------------------------------------------------------------------------
const BLANK = { id: '', name: '', version: '1', description: '', stage: 3, enabled: true, models: [{ id: 'sonnet', label: 'Sonnet' }], defaultModel: 'sonnet', allowedTools: ['Read'], permissionMode: 'default', producesScene: false, systemPrompt: '' };
const MODEL_PRESETS = [{ id: 'haiku', label: 'Haiku' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }];

function AgentsEditor() {
  const [list, setList] = useState([]); const [meta, setMeta] = useState({ tools: [], permissionModes: [] });
  const [edit, setEdit] = useState(null); const [isNew, setIsNew] = useState(false); const [err, setErr] = useState('');
  const load = () => api.agentsFull().then(setList);
  useEffect(() => { load(); api.agentsMeta().then(setMeta); }, []);
  const save = async () => {
    setErr('');
    try { await api.saveAgent(edit); toast('Agent saved', `${edit.name} is available everywhere.`); setEdit(null); load(); refreshAgents(); } catch (e) { setErr(e.message); }
  };
  const remove = async (a) => {
    if (!confirm(a.overridden ? `Reset "${a.name}" to its built-in version?` : `Delete agent "${a.name}"?`)) return;
    try { await api.deleteAgent(a.id); setEdit(null); load(); refreshAgents(); } catch (e) { setErr(e.message); }
  };
  const toggle = async (a) => { await api.saveAgent({ ...a, enabled: !a.enabled }); load(); refreshAgents(); };
  const set = (patch) => setEdit((e) => ({ ...e, ...patch }));

  if (edit) return (<div className="form">
    <div className="row"><button className="ghost" onClick={() => setEdit(null)}>← Agents</button><b className="grow">{isNew ? 'New agent' : edit.name}</b></div>
    {edit.builtIn && <div className="hint info small">Built-in agent: saving stores your version in your SceneFlow data folder (agents/) and overrides it. You can reset it later.</div>}
    <div className="row">
      <label className="grow">ID<input value={edit.id} disabled={!isNew} placeholder="e.g. copywriter" onChange={(e) => set({ id: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} /></label>
      <label style={{ width: 70 }}>Version<input value={edit.version} onChange={(e) => set({ version: e.target.value })} /></label>
      <label style={{ width: 70 }} title="Pipeline order: lower stages run first; same stage = side by side">Stage<input type="number" min="0" max="99" value={edit.stage} onChange={(e) => set({ stage: +e.target.value })} /></label>
    </div>
    <label>Name<input value={edit.name} onChange={(e) => set({ name: e.target.value })} /></label>
    <label>Description<input value={edit.description} onChange={(e) => set({ description: e.target.value })} /></label>
    <h4>Models</h4>
    {edit.models.map((m, i) => (<div key={i} className="row">
      <input className="grow" value={m.id} placeholder="model id / alias" onChange={(e) => set({ models: edit.models.map((x, k) => (k === i ? { ...x, id: e.target.value } : x)) })} />
      <input className="grow" value={m.label} placeholder="label" onChange={(e) => set({ models: edit.models.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })} />
      <label className="check" title="Default"><input type="radio" checked={edit.defaultModel === m.id} onChange={() => set({ defaultModel: m.id })} />default</label>
      <button className="mini ghost" disabled={edit.models.length < 2} onClick={() => set({ models: edit.models.filter((_, k) => k !== i) })}>✕</button>
    </div>))}
    <div className="row">{MODEL_PRESETS.filter((p) => !edit.models.some((m) => m.id === p.id)).map((p) => <button key={p.id} className="mini" onClick={() => set({ models: [...edit.models, p] })}>+ {p.label}</button>)}
      <button className="mini" onClick={() => set({ models: [...edit.models, { id: '', label: '' }] })}>+ custom</button></div>
    <h4>Tools the agent may use</h4>
    <div className="row">{meta.tools.map((t) => <label key={t} className="check"><input type="checkbox" checked={edit.allowedTools.includes(t)} onChange={(e) => set({ allowedTools: e.target.checked ? [...edit.allowedTools, t] : edit.allowedTools.filter((x) => x !== t) })} />{t}</label>)}</div>
    {edit.allowedTools.includes('Bash') && <div className="hint small">Bash lets the agent run shell commands on your machine.</div>}
    <div className="row">
      <label className="grow">Permission mode<select value={edit.permissionMode || 'default'} onChange={(e) => set({ permissionMode: e.target.value })}>{meta.permissionModes.map((p) => <option key={p}>{p}</option>)}</select></label>
      <label title="Global skills (Files → Global, .md) this agent always receives, without attaching a Skill node. The agent reads the linked reference files on demand.">Always-applied skills (comma-separated)
        <input value={(edit.autoSkills || []).join(', ')} placeholder="global/remotion-best-practices.md" onChange={(e) => set({ autoSkills: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
      <label className="check" title="Writes src/scenes/<node>.tsx — compile-checked, versioned, used in the video"><input type="checkbox" checked={!!edit.producesScene} onChange={(e) => set({ producesScene: e.target.checked })} />Produces the scene</label>
      <label className="check"><input type="checkbox" checked={edit.enabled !== false} onChange={(e) => set({ enabled: e.target.checked })} />Enabled</label>
    </div>
    <label>System prompt<textarea rows={12} value={edit.systemPrompt} onChange={(e) => set({ systemPrompt: e.target.value })} /></label>
    {err && <div className="err">{err}</div>}
    <div className="row"><button className="primary grow" onClick={save}>Save agent</button>
      {!isNew && (!edit.builtIn || edit.overridden) && <button className="danger" onClick={() => remove(edit)}>{edit.overridden ? 'Reset to built-in' : 'Delete'}</button>}</div>
  </div>);

  return (<>
    <div className="muted small">Agents run in pipeline order by stage. Every enabled agent gets its own panel on each node.</div>
    <ul className="cards">{list.map((a) => (<li key={a.id}>
      <span className="chip">{a.stage}</span>
      <div className="grow"><b>{a.name}</b> <span className="muted small">{a.key}{a.builtIn ? (a.overridden ? ' · built-in (customized)' : ' · built-in') : ' · custom'}{a.producesScene ? ' · scene' : ''}</span></div>
      <label className="check" title="Enabled"><input type="checkbox" checked={a.enabled !== false} onChange={() => toggle(a)} /></label>
      <button className="mini" onClick={() => { setIsNew(false); setEdit({ ...BLANK, ...a, permissionMode: a.permissionMode || 'default' }); }}>edit</button>
    </li>))}</ul>
    {err && <div className="err">{err}</div>}
    <button onClick={() => { setIsNew(true); setEdit({ ...BLANK }); }}>+ New agent</button>
  </>);
}

// ---- Brand kit ----------------------------------------------------------------------------------------
function BrandKit() {
  const [b, setB] = useState(null); const [images, setImages] = useState([]); const fv = useFilesVersion(); const [dirty, setDirty] = useState(false);
  useEffect(() => { api.brand().then(setB); }, []);
  useEffect(() => { api.files('global').then((f) => setImages(f.filter((x) => /\.(png|jpe?g|svg|webp|gif)$/i.test(x.name)))); }, [fv]);
  if (!b) return <div className="spinner" />;
  const set = (patch) => { setB({ ...b, ...patch }); setDirty(true); };
  const save = async () => { setB(await api.saveBrand(b)); setDirty(false); toast('Brand kit saved', 'Every agent will follow it from now on.'); };
  return (<div className="form">
    <div className="muted small">Shared by all projects and given to every agent. Stored in your SceneFlow data folder (global/brand.json).</div>
    <label className="check"><input type="checkbox" checked={b.enabled} onChange={(e) => set({ enabled: e.target.checked })} />Give the brand kit to agents</label>
    <label>Brand name<input value={b.name} onChange={(e) => set({ name: e.target.value })} /></label>
    <h4>Colors</h4>
    <div className="swatches">{b.colors.map((c, i) => (<div key={i} className="swatch">
      <input type="color" value={c.value} onChange={(e) => set({ colors: b.colors.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)) })} />
      <input value={c.name} placeholder="name" onChange={(e) => set({ colors: b.colors.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} />
      <button className="mini ghost" onClick={() => set({ colors: b.colors.filter((_, k) => k !== i) })}>✕</button>
    </div>))}<button className="mini" onClick={() => set({ colors: [...b.colors, { name: '', value: '#7c5cff' }] })}>+ color</button></div>
    <div className="row">
      <label className="grow">Heading font<input value={b.fonts.heading} placeholder="e.g. Montserrat" onChange={(e) => set({ fonts: { ...b.fonts, heading: e.target.value } })} /></label>
      <label className="grow">Body font<input value={b.fonts.body} placeholder="e.g. Inter" onChange={(e) => set({ fonts: { ...b.fonts, body: e.target.value } })} /></label>
    </div>
    <div className="muted small">Google Fonts names work out of the box.</div>
    <h4>Logo (from Global files)</h4>
    <div className="thumbs">{images.map((f) => (<div key={f.name} className={`thumb ${b.logo === `global/${f.name}` ? 'on' : ''}`} title={f.name} onClick={() => set({ logo: b.logo === `global/${f.name}` ? '' : `global/${f.name}` })}>
      <img src={`/media/global/${f.name}`} /></div>))}{!images.length && <span className="muted small">Upload a logo in Files → Global.</span>}</div>
    <label>Guidelines for agents<textarea rows={4} value={b.notes} placeholder="Tone, do's and don'ts, logo placement, motion style…" onChange={(e) => set({ notes: e.target.value })} /></label>
    <button className="primary" disabled={!dirty} onClick={save}>{dirty ? 'Save brand kit' : 'Saved'}</button>
  </div>);
}

// Sound packs: the default for the whole project (a Sound Pack node on Start or on a node overrides it).
function SfxSettings({ project, updateSettings }) {
  const sfx = useSfx(); const s = { pack: sfx?.defaultPack || DEFAULT_PACK, agents: true, ...(project.settings?.sfx || {}) };
  const set = (patch) => updateSettings({ sfx: { ...s, ...patch } });
  if (!sfx?.available) return <div className="hint small">No sound library found — run <code>node core/sfx/bake-sensory-ui.mjs</code> in the project.</div>;
  const pack = sfx.packs.some((p) => p.id === s.pack) ? s.pack : (s.pack && sfx.packs.some((p) => p.id === `uisfx/${s.pack}`) ? `uisfx/${s.pack}` : sfx.defaultPack);
  return (<>
    <h4>Sound effects</h4>
    <label>Default sound pack<select value={pack} onChange={(e) => set({ pack: e.target.value })}>
      {[...new Set(sfx.packs.map((p) => p.providerLabel))].map((g) => <optgroup key={g} label={g}>{sfx.packs.filter((p) => p.providerLabel === g).map((p) => <option key={p.id} value={p.id}>{p.label} — {p.description}</option>)}</optgroup>)}</select></label>
    <label className="check"><input type="checkbox" checked={s.agents !== false} onChange={(e) => set({ agents: e.target.checked })} /> Let the agents add sound effects from the pack when prompts ask for them</label>
    <div className="muted small">Libraries: <a href="https://www.sensory-ui.com" target="_blank" rel="noreferrer">Sensory UI</a> (default, MIT) and <a href="https://uisfx.com" target="_blank" rel="noreferrer">uisfx</a> (CC0). Add a <b>Sound Pack</b> node to Start to use another pack for everything, or to one node to override it there.</div>
  </>);
}

// ---- Render settings (per project) --------------------------------------------------------------------
const RES = [['', 'Same as source video'], ['3840x2160', '4K UHD 3840×2160'], ['1920x1080', 'Full HD 1920×1080'], ['1280x720', 'HD 1280×720'], ['1080x1920', 'Vertical 1080×1920'], ['1080x1080', 'Square 1080×1080'], ['custom', 'Custom…']];
function RenderSettings({ project, updateSettings }) {
  const r = { width: null, height: null, fps: null, crf: 18, concurrency: null, ...(project.settings?.render || {}) };
  const set = (patch) => updateSettings({ render: { ...r, ...patch } });
  const res = r.width ? (RES.some(([k]) => k === `${r.width}x${r.height}`) ? `${r.width}x${r.height}` : 'custom') : '';
  const [custom, setCustom] = useState(res === 'custom');
  const pick = (v) => { if (v === 'custom') { setCustom(true); set({ width: r.width || 1920, height: r.height || 1080 }); return; } setCustom(false); const [w, h] = v ? v.split('x').map(Number) : [null, null]; set({ width: w, height: h }); };
  const quality = r.crf <= 15 ? 'Very high' : r.crf <= 20 ? 'High' : r.crf <= 25 ? 'Medium' : 'Low';
  return (<div className="form">
    <div className="muted small">Applies to this project's renders (and the live preview). Use “Draft quality” on the Video tab for fast iterations.</div>
    <div className="hint info">Aspect ratio and resolution are set on the <b>Start</b> node (select it on the canvas, “Video format”).{r.width ? ` This project also has a saved size of ${r.width}×${r.height}, used only until Start sets a format.` : ''}</div>
    <label>Frame rate<select value={r.fps || ''} onChange={(e) => set({ fps: e.target.value ? +e.target.value : null })}>
      <option value="">Same as source video</option>{[24, 25, 30, 50, 60].map((f) => <option key={f} value={f}>{f} fps</option>)}</select></label>
    <label>Quality: {quality} (CRF {r.crf})<input type="range" min="12" max="32" value={r.crf} onChange={(e) => set({ crf: +e.target.value })} /></label>
    <div className="muted small">Lower CRF = better quality, bigger file.</div>
    <SfxSettings project={project} updateSettings={updateSettings} />
    <label>Render threads<select value={r.concurrency || ''} onChange={(e) => set({ concurrency: e.target.value ? +e.target.value : null })}>
      <option value="">Automatic</option>{[1, 2, 4, 6, 8, 12, 16].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
  </div>);
}

// ---- Hardware acceleration (per project) -----------------------------------------------------------------
function HardwareSettings({ project, updateSettings }) {
  const h = { gpuChromium: false, gpuEncode: false, nvencFinal: false, ...(project.settings?.hardware || {}) };
  const set = (patch) => updateSettings({ hardware: { ...h, ...patch } });
  const [info, setInfo] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const check = async (refresh) => { setBusy(true); setErr(''); try { setInfo(await fetch(`/api/hardware${refresh ? '?refresh=1' : ''}`).then((r) => r.json())); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const [compat, setCompat] = useState(null); const [prep, setPrep] = useState(false); const [cerr, setCerr] = useState('');
  const loadCompat = () => fetch('/api/hardware/nvenc-compat').then((r) => r.json()).then(setCompat).catch(() => {});
  const prepare = async () => { setPrep(true); setCerr(''); try { const r = await fetch('/api/hardware/nvenc-compat/prepare', { method: 'POST' }); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); setCompat(j); } catch (e) { setCerr(e.message); } finally { setPrep(false); } };
  useEffect(() => { check(false); loadCompat(); }, []);
  const nv = info?.systemFfmpeg?.test?.state === 'ok';
  const view = chromiumGpuView(info); const nvidia = showNvidia(info); const nvFinal = showNvencFinal(info);
  const Row = ({ ok, label, detail }) => (<div className={`hw-row ${ok === true ? 'ok' : ok === false ? 'no' : ''}`}><span className="hw-dot">{ok === true ? '✓' : ok === false ? '✕' : '–'}</span><span><b>{label}</b>{detail && <small>{detail}</small>}</span></div>);
  return (<div className="form">
    <div className="muted small">Settings for this project's renders. All options are <b>off by default</b>: the default path (CPU) is the one that always works.</div>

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
        {compat?.ready && <div className="fhelp">Ready · {compat.ffmpegVersion?.replace(/ Copyright.*/, '')} copied from the system · zscale ✓ · NVENC test ✓{compat.stale ? ' · the system ffmpeg changed since: it is rebuilt before the next NVENC render' : ''}</div>}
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
        {nvidia && <Row ok={nv} label="System ffmpeg · NVENC" detail={info.systemFfmpeg.test.state === 'ok' ? `H.264 ${info.systemFfmpeg.nvenc.h264 ? '✓' : '✕'} · HEVC ${info.systemFfmpeg.nvenc.hevc ? '✓' : '✕'} · AV1 ${info.systemFfmpeg.nvenc.av1 ? '✓' : '✕'} — ${info.systemFfmpeg.test.detail}` : info.systemFfmpeg.test.detail} />}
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

// ---- Voice (ToolBox → VoiceBox) -------------------------------------------------------------------------
function VoiceSettings({ project, updateSettings }) {
  const mode = project.settings?.voice?.mode === 'claude' ? 'claude' : 'direct';
  const set = (m) => updateSettings({ voice: { ...(project.settings?.voice || {}), mode: m } });
  return (<div className="form">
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
      <section key={c.id} className="agent"><header><i>🧩</i><div><b>{c.title}</b> <span className="muted small">{c.repo}</span><div className="muted small">{c.description}</div></div></header>
        {s ? (<>
          <div className="small">Installed {s.entries.length} skills{s.version ? ` · v${s.version}` : ''} · commit <code>{s.sha.slice(0, 7)}</code> · updated {when(s.updatedAt)}</div>
          <div className="small muted">Last checked {when(s.checkedAt)}{s.checkError ? ` — ${s.checkError}` : ''}</div>
          {s.updateAvailable && <div className="hint info">⬆ Update available (<code>{s.latestSha.slice(0, 7)}</code>)</div>}
          <details className="plain"><summary>{s.entries.length} skills in this pack</summary><ul className="cards">{s.entries.map((e) => <li key={e}><span className="grow small">{e}</span></li>)}</ul>{s.skipped?.length > 0 && <div className="muted small">Skipped (name already used by one of your files): {s.skipped.join(', ')}</div>}</details>
          <div className="row"><button className={s.updateAvailable ? 'primary grow' : 'grow'} disabled={!!busy} onClick={() => run(`u-${c.id}`, () => api.installSkillSource(c.id), () => toast('Skills updated', c.title))}>{busy === `u-${c.id}` ? 'Updating…' : s.updateAvailable ? 'Update now' : 'Reinstall'}</button>
            <button className="danger" disabled={!!busy} onClick={() => confirm(`Remove ${c.title}?`) && run(`r-${c.id}`, () => api.removeSkillSource(c.id))}>Remove</button></div>
        </>) : <button className="primary" disabled={!!busy} onClick={() => run(`i-${c.id}`, () => api.installSkillSource(c.id), () => toast('Skills installed', `${c.title} → global skills`))}>{busy === `i-${c.id}` ? 'Downloading…' : 'Install'}</button>}
      </section>); })}
  </div>);
}
