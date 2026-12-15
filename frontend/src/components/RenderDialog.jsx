import React, { useEffect, useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';
import { HardwareSettings } from './SettingsPanel.jsx';
import { useRenderPrefs } from '../lib/hooks.js';
import { EXPORT_DEFAULTS, PRESETS, presetOf, relativeSize } from '../lib/exportOpts.js';

const FPS = [24, 25, 30, 50, 60];
const HEIGHTS = [[null, 'Same as the timeline'], [2160, '2160p (4K)'], [1440, '1440p'], [1080, '1080p'], [720, '720p'], [480, '480p']];
const SPEEDS = [['fast', 'Fast'], ['medium', 'Balanced'], ['slow', 'Slow — smaller file'], ['veryslow', 'Very slow — smallest file']];
const crfOf = (f, q) => (f?.range ? Math.round(f.range[1] - (q / 100) * (f.range[1] - f.range[0])) : null);
const Sw = ({ checked, onChange, title, children }) => (<label className="rd-sw"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{title}{children && <small>{children}</small>}</span></label>);

// The one place every render / export control lives. mode 'render' = render the timeline (then encode); mode 'export' = re-encode a finished
// render into another format or size without rendering again (ffmpeg only).
export default function RenderDialog(props) {
  const [prefs, savePref] = useRenderPrefs(); // app-wide, not per project: loaded first so the dialog opens with the saved choices
  if (!prefs) return null;
  return <RenderDialogBody {...props} prefs={prefs} savePref={savePref} />;
}
function RenderDialogBody({ project, mode = 'render', sourceRun, prefs, savePref, updateSettings, onClose, onStart }) {
  const isExport = mode === 'export';
  const saved = prefs.export || {};
  const [o, setO] = useState(() => ({ ...EXPORT_DEFAULTS, ...saved, draft: isExport ? false : !!saved.draft }));
  const set = (patch) => setO((x) => ({ ...x, ...patch }));
  const [caps, setCaps] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [aim, setAim] = useState(!!saved.targetMB);
  const first = React.useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return undefined; } if (isExport) return undefined; const h = setTimeout(() => savePref('export', { ...o, targetMB: aim && o.targetMB ? Number(o.targetMB) : null }), 300); return () => clearTimeout(h); }, [o, aim]); // eslint-disable-line -- every change is kept at once, not only when Render is pressed
  const [rc, setRc] = useState({ url: '', token: '' }); const [rtest, setRtest] = useState(null); // the other SceneClaw (kept in the app, not in the project: it holds a token)
  useEffect(() => { fetch('/api/remote-render').then((x) => x.json()).then((c) => setRc({ url: c.client?.url || '', token: c.client?.token || '' })).catch(() => {}); }, []);
  const testRemote = async () => { setRtest({ testing: true }); try { const r = await (await fetch('/api/remote-render/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rc) })).json(); setRtest(r); } catch (e) { setRtest({ ok: false, error: e.message }); } };
  const own = project?.settings?.render?.fps; const hasOwn = own !== undefined && own !== null && own !== ''; // frame rate: this project's own choice (0 = same as source), else the app-wide default
  const r = { fps: null, concurrency: null, ...(prefs.render || {}), ...(hasOwn ? { fps: +own || null } : {}) };
  const setR = (patch) => { const { fps, ...rest } = patch; if (fps !== undefined) updateSettings?.({ render: { ...(project?.settings?.render || {}), fps: fps || 0 } }); if (Object.keys(rest).length) savePref('render', { ...(prefs.render || {}), ...rest }); };
  useEffect(() => { fetch('/api/export/capabilities').then((x) => x.json()).then(setCaps).catch(() => setCaps({ formats: [] })); }, []);
  const fmt = caps?.formats.find((f) => f.id === o.format);
  const kind = fmt?.kind || 'video';
  const crf = crfOf(fmt, o.quality);
  useEffect(() => { if (caps && fmt && !fmt.ok) set({ format: 'mp4' }); }, [caps]); // eslint-disable-line -- a saved format this computer cannot encode falls back to MP4
  const preset = presetOf(o);
  const rel = useMemo(() => relativeSize(o), [o]);
  const draft = o.draft && !isExport;
  // what the backend really uses: "film" is MP4-only, HEVC only knows "animation"; audio formats have no size target
  const tune = o.format === 'mp4' ? o.tune : o.format === 'hevc' && o.tune === 'animation' ? 'animation' : 'auto';
  const aimOn = aim && kind !== 'audio';
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const { draft: d, remote: rem, ...ex } = o; ex.targetMB = aimOn && ex.targetMB ? Number(ex.targetMB) : null; ex.tune = tune; const remote = !isExport && !!rem;
      if (remote) { const r = await fetch('/api/remote-render', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client: rc }) }); if (!r.ok) throw new Error((await r.json()).error || 'could not save the server address'); setRc((await r.json()).client); }
      if (!isExport) savePref('export', { ...o, targetMB: aim && o.targetMB ? Number(o.targetMB) : null }); // remembered for next time, in every project (an export of a finished render does not overwrite them)
      await onStart(draft ? { draft: true, remote } : { export: ex, remote });
      onClose();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  const tile = (f) => { const [a, b] = f.label.split(' · '); return (
    <button key={f.id} type="button" className={`rd-tile ${o.format === f.id ? 'on' : ''}`} disabled={!f.ok} title={f.ok ? f.note : f.why} onClick={() => set({ format: f.id })}>
      <b>{b ? a : f.label}</b><span>{b || ''}{!f.ok ? ' · unavailable' : ''}</span></button>); };

  return (<Modal title={isExport ? 'Export a copy' : 'Render video'} onClose={onClose} className="rd-modal">
    <div className="rd-body">
      {isExport && <div className="hint info" style={{ margin: 0 }}>Re-encodes the render of {new Date(sourceRun.startedAt).toLocaleString()} into another format or size. Nothing is rendered again.{sourceRun.master ? ' The kept near-lossless master is used, so no quality is lost.' : ' No master was kept, so this re-encodes the already compressed file (a second lossy step). Tick “Keep a near-lossless master” when rendering to avoid that.'}</div>}

      <div>
        <div className="rd-seg">{PRESETS.filter((p) => !(isExport && p.id === 'draft')).map((p) => (
          <button key={p.id} type="button" className={preset === p.id ? 'on' : ''} title={p.hint}
            onClick={() => (p.id === 'draft' ? set({ draft: true }) : set({ draft: false, quality: p.q, speed: p.speed }))}>{p.label}</button>))}</div>
        <p className="rd-help" style={{ marginTop: 8 }}>{draft ? PRESETS[0].hint : PRESETS.find((p) => p.id === preset)?.hint || 'Custom settings.'}</p>
      </div>

      {!draft && <>
        <section className="rd-card">
          <div className="rd-h">Format</div>
          <div className="rd-tiles">{(caps?.formats || [{ id: 'mp4', label: 'MP4 · H.264', ok: true }]).map(tile)}</div>
          {fmt && <p className="rd-help">{fmt.ok ? fmt.note : fmt.why}</p>}
        </section>

        {fmt?.range && <section className="rd-card">
          <div className="rd-h">Quality <small>CRF {crf} · {o.quality >= 85 ? 'near lossless' : o.quality >= 60 ? 'high' : o.quality >= 45 ? 'balanced' : 'small file'}</small></div>
          <div className="rd-q"><span className="val">{o.quality}<small>/ 100</small></span></div>
          <input type="range" className="rd-range" min="0" max="100" value={o.quality} style={{ '--p': `${o.quality}%` }} onChange={(e) => set({ quality: +e.target.value })} />
          <div className="rd-q"><div className="ends" style={{ width: '100%' }}><span>Smaller file</span><span>Closer to the original</span></div></div>
          <div className="rd-est">{o.targetMB && aimOn ? <span>Aiming for <b>{o.targetMB} MB</b> <span className="muted">(the quality slider is ignored)</span></span>
            : rel != null ? <span>Estimated size <b>{Math.round(rel * 100)}%</b> <span className="muted">of MP4 · H.264 · quality 70. A rough guide: flat graphics compress far better than footage.</span></span> : null}</div>
        </section>}

        {kind === 'video' && <section className="rd-card">
          <div className="rd-h">Size</div>
          <label className="rd-field">Largest output height
            <select value={o.maxHeight || ''} onChange={(e) => set({ maxHeight: e.target.value ? +e.target.value : null })}>{HEIGHTS.map(([v, l]) => <option key={l} value={v || ''}>{l}</option>)}</select></label>
          <p className="rd-help">Only ever shrinks, never enlarges. The timeline's own size is set on the Start node. <b>720p</b> is plenty for most social posts and about halves the file.</p>
          <Sw checked={aim} onChange={(v) => { setAim(v); if (v && !o.targetMB) set({ targetMB: 25 }); }} title="Aim for a file size">Two-pass encode that lands just under a target, good for upload limits.</Sw>
          {aim && <label className="rd-field">Target size (MB)<input type="number" min="0.2" step="0.5" value={o.targetMB || ''} onChange={(e) => set({ targetMB: e.target.value })} /></label>}
        </section>}

        {kind === 'gif' && <section className="rd-card">
          <div className="rd-h">GIF</div>
          <div className="rd-three">
            <label className="rd-field">Width (px)<input type="number" min="160" max="1920" step="10" value={o.gifWidth} onChange={(e) => set({ gifWidth: +e.target.value })} /></label>
            <label className="rd-field">Frames / second<input type="number" min="5" max="30" value={o.gifFps} onChange={(e) => set({ gifFps: +e.target.value })} /></label>
            <label className="rd-field">Colours<select value={o.gifColors} onChange={(e) => set({ gifColors: +e.target.value })}>{[256, 128, 64, 32].map((c) => <option key={c}>{c}</option>)}</select></label>
          </div>
          <Sw checked={aim} onChange={(v) => { setAim(v); if (v && !o.targetMB) set({ targetMB: 8 }); }} title="Cap the file size">If the first try is too big, width and frame rate are lowered step by step until it fits.</Sw>
          {aim && <label className="rd-field">Largest size (MB)<input type="number" min="0.2" step="0.5" value={o.targetMB || ''} onChange={(e) => set({ targetMB: e.target.value })} /></label>}
        </section>}

        {kind !== 'gif' && <section className="rd-card">
          <div className="rd-h">Audio</div>
          <label className="rd-field">Bitrate
            <select value={o.audioKbps} onChange={(e) => set({ audioKbps: +e.target.value })}>{[64, 96, 128, 160, 192, 256, 320].map((k) => <option key={k} value={k}>{k} kbps{k === 128 ? ' — fine for speech' : ''}</option>)}</select></label>
          <Sw checked={o.mono} onChange={(v) => set({ mono: v })} title="Mono">Halves the audio size. Fine for a single voice.</Sw>
          <Sw checked={o.loudnorm} onChange={(v) => set({ loudnorm: v })} title="Even out the loudness">Normalises to −16 LUFS, the level most platforms use.</Sw>
        </section>}

        {fmt?.range && <details className="rd-acc"><summary>Encoder details<small>{SPEEDS.find(([v]) => v === o.speed)?.[1].split(' —')[0]}{tune !== 'auto' ? ` · ${tune}` : ''}</small></summary>
          <div className="rd-acc-body">
            <label className="rd-field">Encoder speed<select value={o.speed} onChange={(e) => set({ speed: e.target.value })}>{SPEEDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <p className="rd-help">A slower encoder searches harder for savings: the same look in a smaller file, for more encoding time. It does not slow the rendering itself.</p>
            {o.format !== 'webm' && o.format !== 'av1' && <label className="rd-field">Tune for<select value={tune} onChange={(e) => set({ tune: e.target.value })}>
              <option value="auto">Automatic</option><option value="animation">Animation — flat colours, text, graphics</option>{o.format === 'mp4' && <option value="film">Film — real footage</option>}</select></label>}
          </div></details>}
      </>}

      {!isExport && <details className="rd-acc"><summary>Render engine<small>{r.fps ? `${r.fps} fps` : 'source fps'} · {r.concurrency ? `${r.concurrency} threads` : 'auto threads'}</small></summary>
        <div className="rd-acc-body">
          <div className="rd-two">
            <label className="rd-field" title="Saved in this project. Scenes are written for one frame rate, so changing it makes them stale and they are made again.">Frame rate (this project)<select value={r.fps || ''} onChange={(e) => setR({ fps: e.target.value ? +e.target.value : null })}><option value="">Same as source video</option>{FPS.map((f) => <option key={f} value={f}>{f} fps</option>)}</select></label>
            <label className="rd-field">Render threads<select value={r.concurrency || ''} onChange={(e) => setR({ concurrency: e.target.value ? +e.target.value : null })}><option value="">Automatic</option>{[1, 2, 4, 6, 8, 12, 16].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
          </div>
          <p className="rd-help">The frame rate also drives the live preview. Fewer frames per second means fewer frames to render and a smaller file (24 fps is fine for most explainers). Size and aspect ratio are set on the Start node.</p>
        </div></details>}
      {!isExport && !draft && <details className="rd-acc"><summary>Hardware acceleration<small>GPU</small></summary><div className="rd-acc-body"><HardwareSettings /></div></details>}

      {!isExport && <section className="rd-card">
        <Sw checked={!!o.remote} onChange={(v) => set({ remote: v })} title="Remote Rendering">Sends this project (media, assets, everything it uses) as a ZIP with your settings to another SceneClaw that accepts remote renders, renders there, and brings the finished video back. When it is back, everything that follows a render (Finish node, webhooks) happens here exactly as after a local render.</Sw>
        {o.remote && <>
          <label className="rd-field">Server<input value={rc.url} placeholder="192.168.1.20  (port 9988 is assumed)" spellCheck={false} onChange={(e) => { setRc({ ...rc, url: e.target.value }); setRtest(null); }} /></label>
          <label className="rd-field">Access token<input type="text" name="remote-render-token" style={{ WebkitTextSecurity: 'disc' }} value={rc.token} placeholder="shown in the other SceneClaw: Settings → Remote rendering" spellCheck={false} autoComplete="off" onChange={(e) => { setRc({ ...rc, token: e.target.value }); setRtest(null); }} /></label>
          <div className="row small"><button type="button" className="mini" disabled={!rc.url || rtest?.testing} onClick={testRemote}>{rtest?.testing ? 'Testing…' : 'Test connection'}</button>
            {rtest && !rtest.testing && (rtest.ok ? <span className="muted">Connected to <b>{rtest.host}</b> ({rtest.platform}){rtest.busy ? `, busy (${rtest.busy} job${rtest.busy === 1 ? '' : 's'})` : rtest.busy === 0 ? ', idle' : ''}</span> : <span className="err" style={{ margin: 0 }}>{rtest.error}</span>)}</div>
          <p className="rd-help">The other server renders with its own computer: your GPU options and render threads are not sent. A per-node preview is always rendered here.</p>
        </>}
      </section>}
      {!isExport && !draft && <section className="rd-card">
        <Sw checked={o.keepMaster} onChange={(v) => set({ keepMaster: v })} title="Keep a near-lossless master">Big file, but “Export a copy…” can then try other formats and sizes later without rendering again.</Sw>
      </section>}

      {err && <div className="err">{err}</div>}
    </div>
    <div className="rd-foot">
      <span className="sum">{draft ? 'Draft · half resolution MP4' : fmt ? `${fmt.label}${kind === 'video' && o.maxHeight ? ` · up to ${o.maxHeight}p` : ''}${aimOn && o.targetMB ? ` · ~${o.targetMB} MB` : ''}` : ''}</span>
      <button type="button" onClick={onClose}>Cancel</button>
      <button type="button" className="primary" disabled={busy || !caps || (!isExport && o.remote && !rc.url.trim())} onClick={go}>{busy ? 'Starting…' : isExport ? 'Export' : <><Icon name="play" /> {o.remote ? 'Render remotely' : 'Render'}</>}</button>
    </div>
  </Modal>);
}
