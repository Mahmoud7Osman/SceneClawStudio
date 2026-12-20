// The Web Interface's LIVE preview of the whole project: the same Remotion Player and scene bundle the editor uses, nothing is rendered.
// Built on demand by ../player.js (esbuild), served at /webapp/<project>/<node>/player/player.js.
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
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

const token = new URLSearchParams(location.search).get('reverse_proxy') || new URLSearchParams(location.search).get('token') || '';
const only = new URLSearchParams(location.search).get('node'); // a chapter of the Live Nodes tab: play just this video node
const base = location.pathname.replace(/player\/?$/, ''); // /webapp/<project>/<node>/
const q = (extra = '') => `?reverse_proxy=${encodeURIComponent(token)}${extra}`;
const api = (name) => fetch(`${base}api/${name}${q()}`, { cache: 'no-store' }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j; });
// scenes ask for staticFile('x.mp4'): the page serves it from its own token-protected media route
const mediaUrl = (p) => `${base}media/${String(p).replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}${q()}`;

let last = null; // { code, bundle }: byte-identical code keeps the same component, so playing video/audio is not remounted
function evaluate({ code, items, warnings }) {
  if (last && last.code === code) return (last.bundle = { ...last.bundle, items, warnings });
  const deps = {
    react: ReactNS, 'react-dom': ReactDOM, 'react/jsx-runtime': JSXRuntime, 'react/jsx-dev-runtime': JSXRuntime,
    remotion: { ...Remotion, staticFile: mediaUrl },
    '@remotion/transitions': Transitions, '@remotion/transitions/fade': Fade, '@remotion/transitions/slide': Slide,
    '@remotion/transitions/wipe': Wipe, '@remotion/transitions/flip': Flip, '@remotion/transitions/clock-wipe': ClockWipe,
  };
  const mod = new Function('__SF_DEPS', `${code}\nreturn __SF_BUNDLE;`)(deps); // eslint-disable-line no-new-func
  const bundle = { Main: mod.Main, manifest: mod.manifest, items, warnings };
  last = { code, bundle }; return bundle;
}

const crash = ({ error }) => <div className="msg"><b>This scene crashed while playing</b><div>{String(error?.message || error)}</div></div>;

const rangeOf = () => { if (!only || !last) return null; const it = last.bundle.items.find((i) => i.id === only); return it ? [it.from, Math.min(last.bundle.manifest.durationInFrames - 1, it.from + it.duration - 1)] : null; };
function App() {
  const [st, setSt] = useState({ loading: true }); const stamp = useRef(null); const player = useRef(null);
  // the page around this frame reads the playhead ("Use current time")
  // ... and jumps it to a moment ("Fixes made": click a fix to see its frame again). Seconds count from the start of this node when the player shows one node.
  useEffect(() => { window.__sfSeek = (t) => { const p = player.current; const f = last?.bundle?.manifest?.fps; if (!p || !f || !Number.isFinite(+t)) return false; const r = rangeOf(); const lo = r ? r[0] : 0, hi = r ? r[1] : last.bundle.manifest.durationInFrames - 1; p.pause(); p.seekTo(Math.max(lo, Math.min(hi, lo + Math.round(+t * f)))); return true; }; }, []);
  useEffect(() => { window.__sfTime = () => { const p = player.current; const f = last?.bundle?.manifest?.fps; return p && f ? Math.max(0, p.getCurrentFrame() - (rangeOf()?.[0] || 0)) / f : null; }; }, []);
  useEffect(() => {
    let alive = true, timer = null;
    const load = () => api('bundle').then((b) => alive && setSt({ bundle: evaluate(b) }), (e) => alive && setSt((s) => ({ ...s, error: e.message, loading: false })));
    const tick = async () => {
      try { const s = await api('status'); if (alive && s.stamp !== stamp.current && !s.busy) { stamp.current = s.stamp; await load(); } } catch (e) { if (alive && !last) setSt({ error: e.message }); }
      if (alive) timer = setTimeout(tick, 4000);
    };
    tick(); return () => { alive = false; clearTimeout(timer); };
  }, []);
  const { bundle, error } = st;
  if (!bundle) return <div className="msg">{error ? <><b>The preview could not be loaded</b><div>{error}</div></> : <div>Loading the preview…</div>}</div>;
  const m = bundle.manifest; const range = rangeOf();
  if (only && !range) return <div className="msg"><b>This node has no scene yet</b><div>Generate it in SceneClaw, then it appears here.</div></div>;
  try { parent.postMessage({ sfAspect: m.width / m.height }, location.origin); } catch { /* not framed */ }
  return (<>
    <Player ref={player} key={range ? range.join('-') : 'all'} {...(range ? { inFrame: range[0], outFrame: range[1], initialFrame: range[0] } : {})} component={bundle.Main} durationInFrames={m.durationInFrames} fps={m.fps} compositionWidth={m.width} compositionHeight={m.height}
      errorFallback={crash} numberOfSharedAudioTags={128} controls loop clickToPlay doubleClickToFullscreen allowFullscreen showVolumeControls spaceKeyToPlayOrPause={false}
      style={{ width: '100%', height: '100%' }} />
    {error && <div className="note">{error}</div>}
  </>);
}
createRoot(document.getElementById('root')).render(<App />);
