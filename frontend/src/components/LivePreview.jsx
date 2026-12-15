import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { setPreviewClock, setPreviewPlaying, emitPreviewSettle } from '../lib/previewClock.js';
import * as ReactNS from 'react';
import * as ReactDOM from 'react-dom';
import { createPortal } from 'react-dom';
import * as JSXRuntime from 'react/jsx-runtime';
import * as Remotion from 'remotion';
import { Player } from '@remotion/player';
import * as Transitions from '@remotion/transitions';
import * as Fade from '@remotion/transitions/fade';
import * as Slide from '@remotion/transitions/slide';
import * as Wipe from '@remotion/transitions/wipe';
import * as Flip from '@remotion/transitions/flip';
import * as ClockWipe from '@remotion/transitions/clock-wipe';
import { api, mediaUrl } from '../lib/api.js';
import { setLogProject, clientLog } from '../lib/clientlog.js';
import { setLive, FloatEditCtx } from '../lib/floatLive.js';
import { floatingObjects } from '../lib/floatTargets.js';
import { noSfxMount, useNoSfxMount, isSfxSrc, useAudioTags } from '../lib/previewPrefs.js';

// Settings → Sound effects → "Disable SFX mounting": a sound-effect <Audio> renders nothing (read at render time, so the scenes need no regeneration).
const skipSfx = (A) => (A ? React.forwardRef((props, ref) => (noSfxMount() && isSfxSrc(props.src) ? null : <A ref={ref} {...props} />)) : A);
const RemotionLive = { ...Remotion, Audio: skipSfx(Remotion.Audio), ...(Remotion.Html5Audio ? { Html5Audio: skipSfx(Remotion.Html5Audio) } : {}) };

// The backend bundles the project's composition (scenes + manifest); the page supplies React/Remotion so
// the Player and the scenes share one instance. staticFile() is remapped to the backend's /media route.
const cache = new Map(); // `${projectId}|${key}` -> Promise<{Main, manifest, items, warnings}>
// Last evaluated bundle per project. If a refresh produces byte-identical code we keep the SAME Main component:
// a new component identity makes the Player remount every <video>/<Audio>, which drops the sound mid-playback.
const lastBuilt = new Map(); // projectId -> { code, bundle }
function load(projectId, key, templateId) {
  const k = `${projectId}|${key}|${templateId || ''}`;
  if (!cache.has(k)) {
    for (const old of cache.keys()) if (old.startsWith(`${projectId}|`)) cache.delete(old);
    cache.set(k, api.previewBundle(projectId, templateId).then(({ code, items, warnings }) => {
      const prev = lastBuilt.get(projectId);
      if (prev && prev.code === code) {
        if (JSON.stringify(prev.bundle.items) === JSON.stringify(items) && JSON.stringify(prev.bundle.warnings) === JSON.stringify(warnings)) return prev.bundle;
        return (prev.bundle = { ...prev.bundle, items, warnings });
      }
      const deps = {
        react: ReactNS, 'react-dom': ReactDOM, 'react/jsx-runtime': JSXRuntime, 'react/jsx-dev-runtime': JSXRuntime,
        remotion: { ...RemotionLive, staticFile: (p) => mediaUrl(projectId, String(p).replace(/^\/+/, '')) },
        '@remotion/transitions': Transitions, '@remotion/transitions/fade': Fade, '@remotion/transitions/slide': Slide,
        '@remotion/transitions/wipe': Wipe, '@remotion/transitions/flip': Flip, '@remotion/transitions/clock-wipe': ClockWipe,
      };
      // eslint-disable-next-line no-new-func
      const mod = new Function('__SF_DEPS', `${code}\nreturn __SF_BUNDLE;`)(deps);
      const bundle = { Main: mod.Main, manifest: mod.manifest, items, warnings };
      lastBuilt.set(projectId, { code, bundle });
      return bundle;
    }).catch((e) => { cache.delete(k); throw e; }));
  }
  return cache.get(k);
}

// Memoised (props are all primitives): the video tab re-renders on every node drag, and without this the Player and the whole scene re-rendered with it.
const previewError = ({ error }) => <div className="preview-error"><b><Icon name="alert" /> This scene crashed while rendering</b><div className="small">{String(error?.message || error)}</div><div className="muted small">Use “Suggest changes” to have the agent fix it, or restore an earlier scene version.</div></div>;
const onPlayerError = (e) => clientLog('error', `scene render error: ${e?.stack || e}`);
// Several previews can be open at once: the newest one that offers a clock wins, and closing it hands the clock back to the one before.
const clocks = [];
const pushClock = (fn) => { clocks.push(fn); setPreviewClock(fn); return () => { const i = clocks.indexOf(fn); if (i >= 0) clocks.splice(i, 1); setPreviewClock(clocks[clocks.length - 1] || null); }; };
// Floating Object editor: a thin layer over the Player that finds the floating picture (data-sf-float, drawn by the composition)
// and lets the user drag it (move) and pull its corner (resize). While dragging, the composition reads window.__SF_LIVE_FLOAT
// (instant, no rebuild); on release onFloat saves it. Editor-only: never part of a render.
const round4 = (v) => Math.round(v * 10000) / 10000;

// Fullscreen. "Editing in fullscreen" on: SceneClaw makes the whole preview box (.live-host: the Player AND this editor) fullscreen
// itself, so the editor is simply inside it. Off: the Player's own fullscreen, for watching (no editing).
// Fractions are measured against the composition's on-screen area (the floating box's parent, a full-frame layer), which is
// letterboxed in fullscreen, not against the container.
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const fsInside = (host) => { const fs = fsEl(); return fs && host && (fs === host || host.contains(fs)) ? fs : null; };
const SHAPE_NAMES = { none: 'Rectangle', rounded: 'Rounded rectangle', circle: 'Circle', square: 'Square', triangle: 'Triangle', hexagon: 'Hexagon', diamond: 'Diamond' };
const pct = (v) => `${Math.round(v * 100)}%`;
function FloatEditor({ hostRef, onFloat, scope, fsEdit }) {
  const [boxes, setBoxes] = useState([]); const [dragging, setDragging] = useState(null); const [fs, setFs] = useState(null);
  const [menu, setMenu] = useState(null); const [dlg, setDlg] = useState(null); const ctx = useContext(FloatEditCtx);
  useEffect(() => {
    const h = () => setFs(fsInside(hostRef.current));
    document.addEventListener('fullscreenchange', h); document.addEventListener('webkitfullscreenchange', h);
    return () => { document.removeEventListener('fullscreenchange', h); document.removeEventListener('webkitfullscreenchange', h); };
  }, [hostRef]);
  useEffect(() => {
    let raf = 0; let last = '';
    const tick = () => {
      raf = requestAnimationFrame(tick); const host = hostRef.current; if (!host) return;
      const box0 = (fsInside(host) || host).getBoundingClientRect();
      // every floating object on screen (the narrator and floating assets); topmost last, so it gets the pointer first
      const list = [...host.querySelectorAll('[data-sf-float]')].filter((e) => +getComputedStyle(e).opacity > 0.05 && e.getBoundingClientRect().width > 2).map((el) => {
        const comp = (el.parentElement || host).getBoundingClientRect(); const r = el.getBoundingClientRect(); const ds = el.dataset;
        return { id: ds.sfFloat, kind: ds.sfKind === 'asset' ? 'asset' : 'video', src: ds.sfSrc, asset: ds.sfAsset, own: ds.sfOwn === '1', x: +ds.x, y: +ds.y, w: +ds.w,
          left: r.left - box0.left, top: r.top - box0.top, width: r.width, height: r.height, hw: comp.width, hh: comp.height };
      });
      const key = list.map((b) => [b.id, b.own, b.x, b.y, b.w, ...[b.left, b.top, b.width, b.height, b.hw, b.hh].map(Math.round)].join('|')).join(';');
      if (key !== last) { last = key; setBoxes(list); }
    };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [hostRef]);
  useEffect(() => { if (!menu) return undefined; const close = (e) => { if (!e.target.closest?.('.float-menu')) setMenu(null); }; const esc = (e) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('pointerdown', close, true); window.addEventListener('keydown', esc); return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', esc); }; }, [menu]);
  const inFs = !!fs; const editable = !!onFloat && (!inFs || fsEdit);
  const layer = inFs ? fs : document.body; // menus and dialogs must sit inside the fullscreen element to be seen there
  const start = (b, mode) => (e) => {
    if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
    const sx = e.clientX; const sy = e.clientY; const hPerW = (b.height / b.hh) / b.w; let cur = { x: b.x, y: b.y, w: b.w };
    setDragging(b.id);
    const move = (ev) => {
      const dx = (ev.clientX - sx) / b.hw; const dy = (ev.clientY - sy) / b.hh;
      if (mode === 'move') { const h = b.w * hPerW; cur = { w: b.w, x: Math.min(Math.max(0, b.x + dx), Math.max(0, 1 - b.w)), y: Math.min(Math.max(0, b.y + dy), Math.max(0, 1 - h)) }; }
      else { const want = Math.max(b.w + dx, b.w + dy / hPerW); const w = Math.max(0.03, Math.min(want, 1 - b.x, (1 - b.y) / hPerW)); cur = { x: b.x, y: b.y, w }; }
      setLive(b.id, cur);
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setDragging(null);
      if (cur.x !== b.x || cur.y !== b.y || cur.w !== b.w) onFloat({ kind: b.kind, src: b.src, asset: b.asset, own: scope === 'node' || b.own }, { x: round4(cur.x), y: round4(cur.y), w: round4(cur.w) });
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const openApply = (b) => {
    setMenu(null); if (!ctx?.project) return;
    const nodeOf = b.kind === 'asset' ? b.src : b.id; // the Video node the clicked object is shown in
    const others = floatingObjects(ctx.project).filter((o) => o.node !== nodeOf && !(b.kind === 'video' && o.kind === 'video' && o.src === b.src));
    const srcNode = ctx.project.nodes.find((n) => n.id === b.src); const fl = b.kind === 'video' ? srcNode?.data?.floating || {} : {};
    const attrs = { x: round4(b.x), y: round4(b.y), w: round4(b.w), ...(b.kind === 'video' ? { shape: fl.shape || 'none', ...(Number.isFinite(fl.radius) ? { radius: fl.radius } : {}) } : {}) };
    setDlg({ b, attrs, others, checked: new Set() });
  };
  const apply = () => { const t = dlg.others.filter((o) => dlg.checked.has(o.key)); if (t.length) ctx.applyFloat(t, dlg.attrs); setDlg(null); };
  const stop = (e) => e.stopPropagation(); // never reach the Player (click = play / pause, double click = fullscreen)
  const ui = editable ? boxes.map((b) => { const label = `${b.kind === 'asset' ? (b.asset || '').split('/').pop() : 'narrator'} · ${scope === 'node' || b.own ? 'this node' : 'video-wide'}`;
    return (<div key={b.id} className={`float-edit ${dragging === b.id ? 'dragging' : ''} ${inFs ? 'in-fs' : ''}`} style={{ left: b.left, top: b.top, width: b.width, height: b.height }} onPointerDown={start(b, 'move')}
      onClick={stop} onDoubleClick={stop} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, b }); }}
      title={`Floating Object (${label}): drag to move, pull the corner to resize, right-click for more`}>
      <span className="float-tag">{label}</span><span className="grip" onPointerDown={start(b, 'size')} />
    </div>); }) : null;
  const d = dlg; const groups = d ? [['video', 'Narrators / videos'], ['asset', 'Assets']].map(([k, t]) => [t, d.others.filter((o) => o.kind === k)]).filter(([, l]) => l.length) : [];
  const toggle = (key) => setDlg((x) => { const c = new Set(x.checked); if (c.has(key)) c.delete(key); else c.add(key); return { ...x, checked: c }; });
  const pop = (<>
    {menu && <div className="float-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={stop} onContextMenu={(e) => e.preventDefault()}>
      <button onClick={() => openApply(menu.b)}>Apply attributes to floating objects in other nodes…</button></div>}
    {d && <div className="float-dlg-back" onPointerDown={(e) => { if (e.target === e.currentTarget) setDlg(null); }}><div className="float-dlg" onPointerDown={stop} onClick={stop}>
      <b>Apply to floating objects in other nodes</b>
      <div className="muted small">Copies {d.b.kind === 'video' ? <>shape <b>{SHAPE_NAMES[d.attrs.shape] || d.attrs.shape}</b>{d.attrs.radius !== undefined && <> (corners {Math.round(d.attrs.radius * 200)}%)</>}, </> : ''}size <b>{pct(d.attrs.w)}</b> and position <b>{pct(d.attrs.x)}, {pct(d.attrs.y)}</b> from {d.b.kind === 'asset' ? (d.b.asset || '').split('/').pop() : 'this narrator'}. Assets take the size and position (they have no shape). Each checked object gets them as its own.</div>
      {!d.others.length && <div className="muted small">No floating objects in other nodes yet.</div>}
      {d.others.length > 1 && <label className="check small"><input type="checkbox" checked={d.checked.size === d.others.length} onChange={(e) => setDlg((x) => ({ ...x, checked: new Set(e.target.checked ? x.others.map((o) => o.key) : []) }))} /> Select all</label>}
      <div className="float-dlg-list">{groups.map(([t, l]) => (<div key={t}><div className="muted small">{t}</div>
        {l.map((o) => <label key={o.key} className="check"><input type="checkbox" checked={d.checked.has(o.key)} onChange={() => toggle(o.key)} /> {o.label}</label>)}</div>))}</div>
      <div className="row"><button className="primary" disabled={!d.checked.size} onClick={apply}>Apply to {d.checked.size || ''} object{d.checked.size === 1 ? '' : 's'}</button><button className="ghost" onClick={() => setDlg(null)}>Cancel</button></div>
    </div></div>}
  </>);
  return (<>{ui && (inFs ? createPortal(<>{ui}</>, fs) : ui)}{(menu || d) && createPortal(pop, layer)}</>);
}

export default React.memo(LivePreview);
function LivePreview({ projectId, refreshKey, nodeId, templateId, onFloat, bare }) {
  const audioTagCount = useAudioTags(); // Settings → Sound effects: how many audio tags the player pre-creates
  const noSfx = useNoSfxMount(); // the Player is re-created when this flips, so a scene that crashed on too many audio tags is mounted again
  const [state, setState] = useState({ loading: true }); const [manual, setManual] = useState(0);
  useEffect(() => { setLogProject(projectId); }, [projectId]);
  useEffect(() => {
    let alive = true; setState((s) => ({ ...s, loading: true }));
    const h = setTimeout(() => load(projectId, `${refreshKey}|${manual}`, templateId).then((b) => alive && setState({ bundle: b }),(e) => alive && setState({ error: e.message })), 300);
    return () => { alive = false; clearTimeout(h); };
  }, [projectId, refreshKey, manual, templateId]);
  const { bundle, error, loading } = state; const playerRef = useRef(); const hostRef = useRef();
  const [fsEdit, setFsEditRaw] = useState(() => { try { return localStorage.getItem('sf.fsEdit') === '1'; } catch { return false; } });
  const setFsEdit = (v) => { setFsEditRaw(v); try { localStorage.setItem('sf.fsEdit', v ? '1' : '0'); } catch { /* storage blocked */ } };
  // "Edit floating objects": off = a plain preview (no drag frames, no menu, the Player's own fullscreen); "Editing in fullscreen" depends on it.
  const [floatEdit, setFloatEditRaw] = useState(() => { try { return localStorage.getItem('sf.floatEdit') !== '0'; } catch { return true; } });
  const setFloatEdit = (v) => { setFloatEditRaw(v); try { localStorage.setItem('sf.floatEdit', v ? '1' : '0'); } catch { /* storage blocked */ } };
  useEffect(() => { if (bundle && window.__SF_LIVE_FLOAT && Object.keys(window.__SF_LIVE_FLOAT).length) { window.__SF_LIVE_FLOAT = {}; window.dispatchEvent(new Event('sf-float')); } }, [bundle]); // the rebuilt preview carries the saved position
  const range = useMemo(() => {
    if (!bundle || !nodeId) return null;
    const it = bundle.items.find((i) => i.id === nodeId); if (!it) return null;
    const pad = it.kind === 'transition' ? bundle.manifest.fps : 0;
    return [Math.max(0, it.from - pad), Math.min(bundle.manifest.durationInFrames - 1, it.from + it.duration - 1 + pad)];
  }, [bundle, nodeId]);

  useEffect(() => { // playhead for "suggest a change at this time" (node-relative, or from the start of the whole video)
    if (!bundle || String(templateId || '').startsWith('clip:')) return undefined; // a saved clip's preview has nothing to point "now" at
    // no node / template = the whole video: seconds from its start
    const it = nodeId ? bundle.items.find((i) => i.id === nodeId) : { from: 0, duration: bundle.manifest.durationInFrames }; const fps = bundle.manifest.fps;
    return pushClock(() => { const f = playerRef.current?.getCurrentFrame(); return f == null || !it ? null : Math.min(it.duration / fps, Math.max(0, (f - it.from) / fps)); });
  }, [bundle, nodeId, templateId]);

  useEffect(() => { // panels that follow the playhead (Suggest changes / Auto Fix "follow the preview") hear about it when the video stops, never while it plays
    const p = playerRef.current; if (!bundle || !p?.addEventListener || String(templateId || '').startsWith('clip:')) return undefined;
    setPreviewPlaying(() => p.isPlaying?.());
    let raf = 0; const settle = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!p.isPlaying?.()) emitPreviewSettle(); }); }; // a frame later: getCurrentFrame() has the new position
    for (const e of ['pause', 'seeked', 'ended']) p.addEventListener(e, settle);
    settle(); // a panel that opened before the preview was ready gets the frame it is paused on
    return () => { cancelAnimationFrame(raf); for (const e of ['pause', 'seeked', 'ended']) p.removeEventListener?.(e, settle); setPreviewPlaying(null); };
  }, [bundle, nodeId, templateId, range, noSfx, audioTagCount]);

  if (error) return <div className="err small">Live preview failed: {error} <a onClick={() => setManual((x) => x + 1)}>retry</a></div>;
  if (!bundle) return <div className="preview-box"><div className="spinner" /></div>;
  if (nodeId && !range) return <div className="muted small">This node isn't part of the timeline yet (connect it; transitions must sit between two video nodes).</div>;
  const m = bundle.manifest; const playerStyle = { width: '100%', aspectRatio: `${m.width} / ${m.height}`, background: '#000', borderRadius: 8 };
  const canEdit = !!onFloat && !templateId; const editing = canEdit && floatEdit; const editFs = editing && fsEdit;
  const toggleFs = () => { const host = hostRef.current; if (!host) return; const r = fsEl() ? (document.exitFullscreen || document.webkitExitFullscreen)?.call(document) : (host.requestFullscreen || host.webkitRequestFullscreen)?.call(host); r?.catch?.((e) => clientLog('warn', `fullscreen refused: ${e.message}`)); };
  return (<div className={`live ${loading ? 'stale' : ''}`}>
    <div className={`live-host ${editFs ? 'fs-edit' : ''}`} ref={hostRef} style={{ '--ar': `${m.width / m.height}` }}>
    <Player ref={playerRef} key={`${nodeId}|${templateId}|${range?.join('-')}|${noSfx ? 'nosfx' : ''}|${audioTagCount}`} component={bundle.Main} durationInFrames={m.durationInFrames} fps={m.fps} compositionWidth={m.width} compositionHeight={m.height}
      errorFallback={previewError} onError={onPlayerError}
      numberOfSharedAudioTags={audioTagCount} /* (Settings → Sound effects; 128 unless changed) default is 5: a scene with many sound effects exceeds it and the preview drops the scene (41, then 57 were seen). Every tag is a pre-created, silent <audio> element: cheap, but not unlimited */
      controls loop clickToPlay doubleClickToFullscreen={!editFs} allowFullscreen={!editFs} showVolumeControls spaceKeyToPlayOrPause={false} className="sf-player"
      {...(range ? { inFrame: range[0], outFrame: range[1], initialFrame: range[0] } : {})}
      style={playerStyle} />
    {editing && <FloatEditor hostRef={hostRef} onFloat={onFloat} scope={nodeId ? 'node' : 'video'} fsEdit={editFs} />}
    {editFs && <button className="fs-btn" title="Fullscreen with editing (Esc to leave)" onClick={toggleFs}>⛶</button>}
    </div>
    {!bare && <div className="row small"><span className="muted">{m.width}×{m.height} · {m.fps}fps · {(m.durationInFrames / m.fps).toFixed(1)}s · instant browser preview (no render)</span>
      {canEdit && <label className="check small" title="Show the drag / resize frames and the right-click menu on Floating Objects"><input type="checkbox" checked={floatEdit} onChange={(e) => setFloatEdit(e.target.checked)} /> Edit floating objects</label>}
      {canEdit && <label className={`check small ${floatEdit ? '' : 'dim'}`} title={floatEdit ? 'Drag and resize Floating Objects while the preview is fullscreen (the fullscreen button then opens an editable fullscreen)' : 'Needs “Edit floating objects”'}><input type="checkbox" disabled={!floatEdit} checked={fsEdit} onChange={(e) => setFsEdit(e.target.checked)} /> Editing in fullscreen</label>}
      <a onClick={() => setManual((x) => x + 1)} title="Rebuild preview">↻</a></div>}
    {!bare && bundle.warnings?.map((w, i) => <div key={i} className="hint small">{w}</div>)}
  </div>);
}
