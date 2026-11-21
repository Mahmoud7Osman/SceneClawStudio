import React, { useEffect, useMemo, useRef, useState } from 'react';
import { setPreviewClock } from '../lib/previewClock.js';
import * as ReactNS from 'react';
import * as ReactDOM from 'react-dom';
import * as JSXRuntime from 'react/jsx-runtime';
import * as Remotion from 'remotion';
import { Player } from '@remotion/player';
import * as Transitions from '@remotion/transitions';
import * as Fade from '@remotion/transitions/fade';
import * as Slide from '@remotion/transitions/slide';
import * as Wipe from '@remotion/transitions/wipe';
import * as Flip from '@remotion/transitions/flip';
import * as ClockWipe from '@remotion/transitions/clock-wipe';
import { api } from '../lib/api.js';
import { setLogProject, clientLog } from '../lib/clientlog.js';

// The backend bundles the project's composition (scenes + manifest); the page supplies React/Remotion so
// the Player and the scenes share one instance. staticFile() is remapped to the backend's /media route.
const cache = new Map(); // `${projectId}|${key}` -> Promise<{Main, manifest, items, warnings}>
// Last evaluated bundle per project. If a refresh produces byte-identical code we keep the SAME Main component:
// a new component identity makes the Player remount every <video>/<Audio>, which drops the sound mid-playback.
const lastBuilt = new Map(); // projectId -> { code, bundle }
function load(projectId, key) {
  const k = `${projectId}|${key}`;
  if (!cache.has(k)) {
    for (const old of cache.keys()) if (old.startsWith(`${projectId}|`)) cache.delete(old);
    cache.set(k, api.previewBundle(projectId).then(({ code, items, warnings }) => {
      const prev = lastBuilt.get(projectId);
      if (prev && prev.code === code) {
        if (JSON.stringify(prev.bundle.items) === JSON.stringify(items) && JSON.stringify(prev.bundle.warnings) === JSON.stringify(warnings)) return prev.bundle;
        return (prev.bundle = { ...prev.bundle, items, warnings });
      }
      const deps = {
        react: ReactNS, 'react-dom': ReactDOM, 'react/jsx-runtime': JSXRuntime, 'react/jsx-dev-runtime': JSXRuntime,
        remotion: { ...Remotion, staticFile: (p) => { const r = String(p).replace(/^\/+/, ''); return r.startsWith('sfx/') ? `/api/sfx/file/${r.slice(4)}` : r.startsWith('global/') ? `/media/${r}` : `/media/${projectId}/${r}`; } },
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

export default function LivePreview({ projectId, refreshKey, nodeId }) {
  const [state, setState] = useState({ loading: true }); const [manual, setManual] = useState(0);
  useEffect(() => { setLogProject(projectId); }, [projectId]);
  useEffect(() => {
    let alive = true; setState((s) => ({ ...s, loading: true }));
    const h = setTimeout(() => load(projectId, `${refreshKey}|${manual}`).then((b) => alive && setState({ bundle: b }),(e) => alive && setState({ error: e.message })), 300);
    return () => { alive = false; clearTimeout(h); };
  }, [projectId, refreshKey, manual]);
  const { bundle, error, loading } = state; const playerRef = useRef();
  const range = useMemo(() => {
    if (!bundle || !nodeId) return null;
    const it = bundle.items.find((i) => i.id === nodeId); if (!it) return null;
    const pad = it.kind === 'transition' ? bundle.manifest.fps : 0;
    return [Math.max(0, it.from - pad), Math.min(bundle.manifest.durationInFrames - 1, it.from + it.duration - 1 + pad)];
  }, [bundle, nodeId]);

  useEffect(() => { // node-relative playhead for "suggest a change at this time"
    if (!bundle || !nodeId) return undefined;
    const it = bundle.items.find((i) => i.id === nodeId); const fps = bundle.manifest.fps;
    setPreviewClock(() => { const f = playerRef.current?.getCurrentFrame(); return f == null || !it ? null : Math.min(it.duration / fps, Math.max(0, (f - it.from) / fps)); });
    return () => setPreviewClock(null);
  }, [bundle, nodeId]);

  if (error) return <div className="err small">Live preview failed: {error} <a onClick={() => setManual((x) => x + 1)}>retry</a></div>;
  if (!bundle) return <div className="preview-box"><div className="spinner" /></div>;
  if (nodeId && !range) return <div className="muted small">This node isn't part of the timeline yet (connect it; transitions must sit between two video nodes).</div>;
  const m = bundle.manifest;
  return (<div className={`live ${loading ? 'stale' : ''}`}>
    <Player ref={playerRef} key={`${nodeId}|${range?.join('-')}`} component={bundle.Main} durationInFrames={m.durationInFrames} fps={m.fps} compositionWidth={m.width} compositionHeight={m.height}
      errorFallback={({ error }) => <div className="preview-error"><b>⚠ This scene crashed while rendering</b><div className="small">{String(error?.message || error)}</div><div className="muted small">Use “Suggest changes” to have the agent fix it, or restore an earlier scene version.</div></div>}
      onError={(e) => clientLog('error', `scene render error: ${e?.stack || e}`)}
      numberOfSharedAudioTags={128} /* default is 5: a scene with many sound effects exceeds it and the preview drops the scene (41, then 57 were seen). Every tag is a pre-created, silent <audio> element: cheap, but not unlimited */
      controls loop clickToPlay doubleClickToFullscreen allowFullscreen showVolumeControls spaceKeyToPlayOrPause={false}
      {...(range ? { inFrame: range[0], outFrame: range[1], initialFrame: range[0] } : {})}
      style={{ width: '100%', aspectRatio: `${m.width} / ${m.height}`, background: '#000', borderRadius: 8 }} />
    <div className="row small"><span className="muted">{m.width}×{m.height} · {m.fps}fps · {(m.durationInFrames / m.fps).toFixed(1)}s · instant browser preview (no render)</span>
      <a onClick={() => setManual((x) => x + 1)} title="Rebuild preview">↻</a></div>
    {bundle.warnings?.map((w, i) => <div key={i} className="hint small">{w}</div>)}
  </div>);
}
