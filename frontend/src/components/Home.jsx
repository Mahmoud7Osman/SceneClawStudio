import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './home.css';
import Icon from './Icon.jsx';
import Modal, { useEscLayer } from './Modal.jsx';
import ProjectMenu from './ProjectMenu.jsx';
import SharePackageDialog from './SharePackage.jsx';
import { api, importPackage } from '../lib/api.js';
import { toast, NotifyToggle } from '../lib/notify.jsx';
import { videoLink } from '../lib/links.js';
import { usePointerFx, useReveal, useCountUp, useFlip, useIndicator, useStuck, reducedMotion } from '../lib/homeFx.js';
import { useHomeDetails, requestDetails, forgetDetails, hueOf, ago, when, bytesText, getPins, setPins, getRecent, getOpened, getView, setView, openWeb, copyWeb, DAYS } from '../lib/homeData.js';

const UNGROUPED = '__ungrouped';
const SORTS = [['activity', 'Last activity'], ['edited', 'Last edited'], ['name', 'Name A → Z'], ['videos', 'Most videos']];

// ---------- a project's picture: one still frame of its newest preview video (no node drawing) ----------
// Frames are taken one video at a time, only for covers near the screen, drawn small into a JPEG and kept: in memory for this session and in
// localStorage per project, so the next visit shows it at once. A project with no preview video gets a plain coloured cover with a film mark.
const FRAMES = new Map(); const waiting = new Map(); let busy = Promise.resolve();
const frameKey = (c) => (c ? `${c.url}?v=${Math.round(c.v)}` : '');
const stored = (pid, key) => { try { const j = JSON.parse(localStorage.getItem(`hm.thumb.${pid}`) || 'null'); return j?.k === key ? j.d : null; } catch { return null; } };
const store = (pid, key, d) => { try { localStorage.setItem(`hm.thumb.${pid}`, JSON.stringify({ k: key, d })); } catch { /* full: it stays in memory */ } };
function grab(src) {
  return new Promise((done) => {
    const v = document.createElement('video'); let over = false;
    const end = (d) => { if (over) return; over = true; clearTimeout(t); v.removeAttribute('src'); try { v.load(); } catch { /* gone */ } done(d); };
    const t = setTimeout(() => end(null), 15000);
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.onloadedmetadata = () => { try { v.currentTime = v.duration > 1 ? Math.min(v.duration * 0.3, 12) : 0; } catch { end(null); } };
    v.onseeked = () => { try { const w = Math.min(480, v.videoWidth || 480); const h = Math.round(w * ((v.videoHeight || 270) / (v.videoWidth || 480))); const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(v, 0, 0, w, h); end(c.toDataURL('image/jpeg', 0.8)); } catch { end(null); } };
    v.onerror = () => end(null); v.src = src;
  });
}
function frameOf(pid, cover) {
  const key = frameKey(cover); if (!key) return Promise.resolve(null);
  if (FRAMES.has(key)) return Promise.resolve(FRAMES.get(key));
  const kept = stored(pid, key); if (kept) { FRAMES.set(key, kept); return Promise.resolve(kept); }
  if (!waiting.has(key)) waiting.set(key, (busy = busy.then(() => grab(key)).then((d) => { FRAMES.set(key, d); waiting.delete(key); if (d) store(pid, key, d); return d; })));
  return waiting.get(key);
}
function useFrame(ref, pid, cover) {
  const key = frameKey(cover); const [img, setImg] = useState(() => (key ? FRAMES.get(key) || stored(pid, key) : null));
  useEffect(() => {
    if (!key) { setImg(null); return undefined; } const known = FRAMES.get(key) || stored(pid, key); if (known) { setImg(known); return undefined; }
    let live = true; const el = ref.current; if (!el || typeof IntersectionObserver === 'undefined') { frameOf(pid, cover).then((d) => live && setImg(d)); return () => { live = false; }; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); frameOf(pid, cover).then((d) => live && setImg(d)); } }, { rootMargin: '400px' });
    io.observe(el); return () => { live = false; io.disconnect(); };
  }, [key, pid]); // eslint-disable-line react-hooks/exhaustive-deps
  return img;
}
function Thumb({ pid, d, big }) {
  const ref = useRef(); const img = useFrame(ref, pid, d?.cover);
  return (<span ref={ref} className={`hm-thumb ${img ? 'has' : ''}`} aria-hidden="true">
    {img ? <img src={img} alt="" draggable={false} /> : d ? <span className="hm-ph"><Icon name="film" size={big ? 30 : 20} /></span> : <span className="hm-skel hm-cover-skel" />}
  </span>);
}

// ---------- the page background: smooth folds of light that flow and keep changing colour (violet → blue → cyan → magenta) ----------
// Drawn into a tiny canvas (128 x 72) and stretched by the browser, which makes it smooth: a few thousand pixels a frame, about 40 frames a second,
// paused while the tab is hidden. Moving the mouse (no click needed) stirs the fluid: the folds are pushed along the pointer's path and settle back,
// and where it passes the colours shift for a moment (a trail that fades, no added light). With reduced motion it draws one still frame and ignores the pointer.
const SILK = [[262, 80, 62], [228, 85, 60], [190, 90, 55], [292, 80, 60]];
const rgbOf = (h, s, l) => { s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l); const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return [f(0) * 255, f(8) * 255, f(4) * 255]; };
function silkColour(t, v) {
  const p = ((((v + t * 0.18) % 1) + 1) % 1) * SILK.length; const i = Math.floor(p), f = p - i; const a = SILK[i], b = SILK[(i + 1) % SILK.length];
  let d = b[0] - a[0]; if (Math.abs(d) > 180) d -= Math.sign(d) * 360; return rgbOf(a[0] + d * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
}
const HAS_GL = (() => { try { return !!document.createElement('canvas').getContext('webgl'); } catch { return false; } })();
// the same folds as the 2D fallback below, per screen pixel (aN = palette colour N as hue / saturation / lightness)
const SILK_FS = `precision highp float; uniform float uT; uniform vec2 uR; uniform sampler2D uF;
vec3 hsl(float h, float s, float l){ s/=100.; l/=100.; float a=s*min(l,1.-l); vec3 k=mod(vec3(0.,8.,4.)+h/30.,12.); return l-a*max(vec3(-1.),min(min(k-3.,9.-k),vec3(1.))); }
vec3 pal(int i){ if(i==0) return vec3(262.,80.,62.); if(i==1) return vec3(228.,85.,60.); if(i==2) return vec3(190.,90.,55.); return vec3(292.,80.,60.); }
vec3 silk(float t, float v){ float p=fract(v+t*.18)*4.; int i=int(floor(p)); float f=p-float(i); vec3 a=pal(i); vec3 b=pal(i==3?0:i+1); float d=b.x-a.x; if(abs(d)>180.) d-=sign(d)*360.; return hsl(a.x+d*f, mix(a.y,b.y,f), mix(a.z,b.z,f)); }
void main(){ vec2 uv=vec2(gl_FragCoord.x/uR.x, 1.-gl_FragCoord.y/uR.y); vec3 fd=texture2D(uF, uv).rgb; float t=uT;
  float u=uv.x+(fd.r-.5), v=uv.y+(fd.g-.5)*1.4; float hh=fd.b*1.6;
  float w=sin(u*5.2+t*.55+sin(v*3.1-t*.4)*1.6)+sin(v*6.3-t*.35+cos(u*4.2+t*.3)*1.4)*.8;
  float w2=sin(u*8.4-t*.45+w*1.3)*.5+sin((u+v)*5.1+t*.3)*.4;
  float s1=max(0.,sin(w*1.7+t*.25)), s2=max(0.,sin((w+w2)*1.5-t*.2));
  float band=min(1.,s1*s1*(3.-2.*s1)*.85+s2*s2*.55);
  vec3 c=silk(t,(w+2.)/6.+hh*.22); float k=band*(max(0.,1.-v*1.05)*.62+.12);
  vec3 col=vec3(11.,13.,18.)/255.+c*k;
  float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453); // a hair of noise, so the dark gradients never show steps
  gl_FragColor=vec4(col+(n-.5)/255.,1.); }`;
function Silk() {
  const ref = useRef();
  useEffect(() => {
    const c = ref.current; if (!c) return undefined;
    const gl = HAS_GL ? c.getContext('webgl', { antialias: false, alpha: false, depth: false, powerPreference: 'low-power' }) : null; // WebGL: drawn per screen pixel, so it is truly smooth
    const x = gl ? null : c.getContext('2d'); if (!gl && !x) return undefined;
    const W = 128, H = 72; const img = x ? x.createImageData(W, H) : null; let raf = 0, last = 0; const t0 = performance.now();
    // the stir: a displacement field (how far each cell of the fluid is pushed) that the mouse feeds and that fades and spreads out on its own
    let fx = new Float32Array(W * H), fy = new Float32Array(W * H), gx = new Float32Array(W * H), gy = new Float32Array(W * H);
    let hot = new Float32Array(W * H), hot2 = new Float32Array(W * H); // heat: where the mouse has been lately (changes the colour there), fades slowly
    const ptr = { x: 0, y: 0, vx: 0, vy: 0, on: false, px: 0, py: 0, has: false };
    const onMove = (e) => {
      const nx = e.clientX / innerWidth, ny = e.clientY / innerHeight;
      if (ptr.has) { ptr.vx += Math.max(-0.12, Math.min(0.12, nx - ptr.px)); ptr.vy += Math.max(-0.12, Math.min(0.12, ny - ptr.py)); }
      ptr.px = ptr.x = nx; ptr.py = ptr.y = ny; ptr.has = true; ptr.on = true;
    };
    const stir = () => {
      if (ptr.on && (ptr.vx || ptr.vy)) { // push the cells around the pointer the way it moved
        const R = 0.13, asp = W / H;
        for (let j = 0; j < H; j++) { const dv = j / H - ptr.y; if (Math.abs(dv) > R) continue;
          for (let i = 0; i < W; i++) { const du = (i / W - ptr.x) * asp / 1.78; const d2 = (du * du + dv * dv * 0.31) / (R * R); if (d2 > 1.6) continue; const k = Math.exp(-d2 * 2.2) * 1.5; fx[j * W + i] += ptr.vx * k; fy[j * W + i] += ptr.vy * k; hot[j * W + i] = Math.min(1.6, hot[j * W + i] + Math.min(1, Math.hypot(ptr.vx, ptr.vy) * 14) * k * 0.35); } }
      }
      ptr.vx = ptr.vy = 0; ptr.on = false;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { // spread a little (so it swirls softly) and fade (so it settles back)
        const o = j * W + i, l = i ? o - 1 : o, r = i < W - 1 ? o + 1 : o, u = j ? o - W : o, d = j < H - 1 ? o + W : o;
        gx[o] = ((fx[l] + fx[r] + fx[u] + fx[d]) * 0.25 * 0.6 + fx[o] * 0.4) * 0.955; gy[o] = ((fy[l] + fy[r] + fy[u] + fy[d]) * 0.25 * 0.6 + fy[o] * 0.4) * 0.955;
        hot2[o] = ((hot[l] + hot[r] + hot[u] + hot[d]) * 0.25 * 0.7 + hot[o] * 0.3) * 0.975;
      }
      [fx, gx] = [gx, fx]; [fy, gy] = [gy, fy]; [hot, hot2] = [hot2, hot];
    };
    const draw2d = (t) => {
      stir(); let o = 0;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const o2 = j * W + i; const u = i / W + fx[o2], v = j / H + fy[o2] * 1.4;
        const w = Math.sin(u * 5.2 + t * 0.55 + Math.sin(v * 3.1 - t * 0.4) * 1.6) + Math.sin(v * 6.3 - t * 0.35 + Math.cos(u * 4.2 + t * 0.3) * 1.4) * 0.8;
        const w2 = Math.sin(u * 8.4 - t * 0.45 + w * 1.3) * 0.5 + Math.sin((u + v) * 5.1 + t * 0.3) * 0.4; // a second, finer layer of folds
        const s1 = Math.max(0, Math.sin(w * 1.7 + t * 0.25)), s2 = Math.max(0, Math.sin((w + w2) * 1.5 - t * 0.2));
        const band = Math.min(1, s1 * s1 * (3 - 2 * s1) * 0.85 + s2 * s2 * 0.55); // soft, overlapping folds with gentler valleys (smoothstep, not a hard cube)
        const hh = hot[o2], [r, g, b] = silkColour(t, (w + 2) / 6 + hh * 0.22); // where the mouse has been the colours shift along the palette
        const k = band * (Math.max(0, 1 - v * 1.05) * 0.62 + 0.12); // brightness is not touched by the mouse
        img.data[o++] = Math.min(255, 11 + r * k); img.data[o++] = Math.min(255, 13 + g * k); img.data[o++] = Math.min(255, 18 + b * k); img.data[o++] = 255;
      }
      x.putImageData(img, 0, 0);
    };
    let draw = draw2d, cleanupGL = () => {};
    if (gl) {
      const sh = (type, src) => { const q = gl.createShader(type); gl.shaderSource(q, src); gl.compileShader(q); return q; };
      const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }'));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, SILK_FS)); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return undefined;
      gl.useProgram(pr); const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const bytes = new Uint8Array(W * H * 4); const uT = gl.getUniformLocation(pr, 'uT'), uR = gl.getUniformLocation(pr, 'uR');
      let cw = 0, ch = 0;
      draw = (t) => {
        stir(); // the field goes up as a small texture; the GPU smooths it between its cells
        for (let o = 0, q = 0; o < W * H; o++) { bytes[q++] = Math.max(0, Math.min(255, (fx[o] + 0.5) * 255)); bytes[q++] = Math.max(0, Math.min(255, (fy[o] + 0.5) * 255)); bytes[q++] = Math.max(0, Math.min(255, hot[o] / 1.6 * 255)); bytes[q++] = 255; }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        const w = Math.max(2, Math.round(c.clientWidth * 0.6)), h = Math.max(2, Math.round(c.clientHeight * 0.6)); // the folds are soft, so 60% resolution looks the same and is lighter
        if (w !== cw || h !== ch) { cw = c.width = w; ch = c.height = h; gl.viewport(0, 0, w, h); }
        gl.uniform1f(uT, t); gl.uniform2f(uR, w, h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      cleanupGL = () => { gl.deleteTexture(tex); gl.deleteBuffer(buf); gl.deleteProgram(pr); };
    }
    if (reducedMotion()) { draw(4); return cleanupGL; }
    const frame = (now) => { raf = requestAnimationFrame(frame); if (document.hidden || now - last < 24) return; last = now; draw((now - t0) / 1000); };
    raf = requestAnimationFrame(frame);
    addEventListener('pointermove', onMove, { passive: true });
    return () => { cancelAnimationFrame(raf); removeEventListener('pointermove', onMove); cleanupGL(); };
  }, []);
  return <canvas ref={ref} className="hm-silk" width={128} height={72} aria-hidden="true" />;
}

// ---------- a small portal menu (cards scroll and clip, so menus live on <body>) ----------
function Pop({ icon, label, title, className = '', children, align = 'right' }) {
  const [pos, setPos] = useState(null); const btn = useRef(); const pop = useRef(); const open = !!pos;
  useEscLayer(() => setPos(null), open);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!pop.current?.contains(e.target) && !btn.current?.contains(e.target)) setPos(null); }; const close = () => setPos(null);
    window.addEventListener('mousedown', down); window.addEventListener('resize', close); window.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, [open]);
  const toggle = (e) => { e.stopPropagation(); if (open) return setPos(null); const r = btn.current.getBoundingClientRect(); setPos({ top: r.bottom + 6, left: align === 'right' ? Math.max(8, Math.min(r.right - 232, window.innerWidth - 240)) : Math.max(8, Math.min(r.left, window.innerWidth - 240)) }); };
  return (<>
    <button ref={btn} type="button" className={`hm-ic ${className} ${open ? 'on' : ''}`} title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>{icon && <Icon name={icon} size={15} />}{label}</button>
    {open && createPortal(<div ref={pop} className="hm-pop" role="menu" style={{ position: 'fixed', top: pos.top, left: pos.left }} onMouseDown={(e) => e.stopPropagation()}>{children(() => setPos(null))}</div>, document.body)}
  </>);
}

// the light that follows the pointer: a bright spot that shows only on the 1px rim (moved with transform)
const Fx = () => <i className="hm-rim" aria-hidden="true"><span /></i>; // only the bright spot on the 1px rim: no light circle inside the card
const webTitle = (w, p) => w.appName || p.name;
async function downloadLatest(p) {
  const url = videoLink(p.id, 'latest');
  try { const r = await fetch(url, { method: 'HEAD' }); if (!r.ok) throw new Error(); const a = document.createElement('a'); a.href = url; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); toast('Downloading the latest video', p.name); }
  catch { toast('That video is no longer in the project folder', 'It was downloaded and removed, or cleaned up. Render again to get a new one.', 'error'); }
}
const clickKey = (fn) => (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fn(); } };

// ---------- one project ----------
function Cover({ p, d, hue, hov }) { // the preview video only exists while the card is hovered or focused: the files are big and a page full of videos made the tab freeze
  const [ready, setReady] = useState(false);
  useEffect(() => { if (!hov) setReady(false); }, [hov]);
  return (<div className="hm-cover" style={{ '--h': hue }}>
    <div className="hm-cover-bg" />
    <Thumb pid={p.id} d={d} />
    {hov && d?.cover && <video className={`hm-vid ${ready ? 'on' : ''}`} src={`${d.cover.url}?v=${Math.round(d.cover.v)}`} muted loop playsInline autoPlay preload="metadata" tabIndex={-1}
      onLoadedMetadata={(e) => { try { const v = e.currentTarget; if (v.duration > 1) v.currentTime = Math.min(v.duration * 0.3, 12); } catch { /* not seekable yet */ } }} onPlaying={() => setReady(true)} />}
    <div className="hm-cover-fade" />
  </div>);
}

function Card({ p, d, i, list, big, pinned, group, groups, label, onOpen, onPin, onMove, onChanged, onDeleted, onDup }) {
  const [hov, setHov] = useState(false); const hue = hueOf(p.name);
  const down = (e) => { e.stopPropagation(); downloadLatest(p); };
  const webs = d?.webs || [];
  const edited = ago(p.updatedAt);
  return (<article className={`hm-card rv ${list ? 'list' : ''} ${big ? 'big' : ''} ${d?.running ? 'run' : ''}`} data-fx="glow" data-flip={p.id} style={{ '--i': Math.min(i, 14), '--h': hue }} tabIndex={0} role="link" aria-label={`Open ${p.name}`}
    onClick={(e) => { if (e.currentTarget.contains(e.target)) onOpen(p.id); }} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(p.id); } }}
    onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)} onFocus={() => setHov(true)} onBlur={() => setHov(false)}>
    <Fx />
    <Cover p={p} d={d} hue={hue} hov={hov} />
    <div className="hm-chips">
      {label && <span className="hm-chip cont"><Icon name="play" size={10} /> {label}</span>}
      {d?.running > 0 && <span className="hm-chip live" title={d.runningNow?.text || ''}><i />Running{d.running > 1 ? ` · ${d.running}` : ''}</span>}
      {webs.length > 0 && <span className="hm-chip web" title={webs.map((w) => webTitle(w, p)).join('\n')}><Icon name="globe" size={11} />{webs.length > 1 ? `${webs.length} web interfaces` : 'Web interface'}</span>}
      {d?.ratio && <span className="hm-chip">{d.ratio}{d.size ? ` · ${d.size}p` : ''}</span>}
    </div>
    <div className="hm-acts" onClick={(e) => e.stopPropagation()}>
      {webs.length === 1 && <button type="button" className="hm-ic web" title={webs[0].on ? `Open the web interface “${webTitle(webs[0], p)}”` : 'This web interface is switched off'} aria-label="Open the web interface" disabled={!webs[0].on} onClick={(e) => { e.stopPropagation(); openWeb(p.id, webs[0].id, webTitle(webs[0], p)); }}><Icon name="globe" size={15} /></button>}
      {webs.length > 1 && <Pop icon="globe" className="web" title="Open a web interface">{(close) => (<>
        <div className="hm-pop-h">Web interfaces</div>
        {webs.map((w, k) => <button key={w.id} className="menu-item" role="menuitem" disabled={!w.on} onClick={() => { close(); openWeb(p.id, w.id, webTitle(w, p)); }}>{webTitle(w, p)}{webs.filter((x) => webTitle(x, p) === webTitle(w, p)).length > 1 ? ` (${k + 1})` : ''}<span className="hm-ext">{w.on ? 'open ↗' : 'off'}</span></button>)}
      </>)}</Pop>}
      <button type="button" className={`hm-ic star ${pinned ? 'on' : ''}`} title={pinned ? 'Unpin' : 'Pin to the top'} aria-label={pinned ? 'Unpin' : 'Pin to the top'} aria-pressed={pinned} onClick={(e) => { e.stopPropagation(); onPin(p.id); }}><Icon name="star" size={15} /></button>
      <Pop icon="moveto" title="Move to a group">{(close) => (<>
        <div className="hm-pop-h">Move to group</div>
        {groups.map((g) => <button key={g.id} className={`menu-item ${g.id === group ? 'active' : ''}`} role="menuitem" onClick={() => { close(); onMove(p.id, g.id); }}>{g.name}{g.id === group && <Icon name="check" size={13} />}</button>)}
        <button className={`menu-item ${!group ? 'active' : ''}`} role="menuitem" onClick={() => { close(); onMove(p.id, null); }}>Ungrouped{!group && <Icon name="check" size={13} />}</button>
      </>)}</Pop>
      {d?.lastRender && <button type="button" className="hm-ic" title={`Download the latest video (rendered ${ago(d.lastRender.at)}${d.lastRender.bytes ? `, ${bytesText(d.lastRender.bytes)}` : ''})`} aria-label="Download the latest video" onClick={down}><Icon name="download" size={15} /></button>}
      <span className="hm-more"><ProjectMenu project={p} onChanged={onChanged} onDeleted={onDeleted} onOpen={onDup} /></span>
    </div>
    <div className="hm-body">
      <div className="hm-title" title={p.name}>{p.name}</div>
      <div className="hm-sub"><span title={when(p.updatedAt)}>{edited ? `Edited ${edited}` : 'Not edited yet'}</span>{groups.length > 0 && <><b>·</b><span className="hm-grp"><Icon name="folder" size={12} />{group ? groups.find((g) => g.id === group)?.name || 'Group' : 'Ungrouped'}</span></>}</div>
      <div className="hm-stats">
        {d ? (<>
          <span title="Nodes on the canvas"><Icon name="grid" size={12} />{d.nodeCount}<em>nodes</em></span>
          {d.scenes > 0 && <span title="Video nodes (scenes)"><Icon name="film" size={12} />{d.scenes}<em>{d.scenes === 1 ? 'scene' : 'scenes'}</em></span>}
          {d.renders > 0 && <span title={d.lastRender ? `Last render ${when(d.lastRender.at)}` : 'Finished renders'}><Icon name="play" size={11} />{d.renders}<em>{d.renders === 1 ? 'video' : 'videos'}</em></span>}
          {d.agentRuns > 0 && <span title="Agent runs"><Icon name="bot" size={12} />{d.agentRuns}<em>runs</em></span>}
          {d.failed && <span className="warn">couldn’t read details</span>}
        </>) : <><span className="hm-skel w1" /><span className="hm-skel w2" /></>}
      </div>
      {d?.running > 0 && <div className="hm-prog" title={d.runningNow?.text || d.runningNow?.label}><i style={{ width: `${Math.max(6, Math.round((d.runningNow?.progress || 0) * 100))}%` }} /></div>}
    </div>
    <span className="hm-open" aria-hidden="true">Open <Icon name="chevron" size={12} /></span>
  </article>);
}

// ---------- a web interface: a poster in the project's colour (name, description, what it holds), so you know what is behind the click ----------
function WebCard({ p, w, i, idx, total, running, onOpenProject }) {
  const hue = hueOf(p.name); const title = webTitle(w, p);
  const empty = !w.buttons.length && !w.fields.length && !w.shows.length;
  const open = () => { if (!w.on) return toast('This web interface is switched off', 'Open the project and turn on “Serve this web interface” in the node’s side panel.'); openWeb(p.id, w.id, title); };
  return (<article className={`hm-web rv ${w.on ? '' : 'off'} ${running ? 'run' : ''}`} data-fx="glow" data-flip={`${p.id}/${w.id}`} style={{ '--h': hue, '--i': Math.min(i, 10) }} tabIndex={0} role="link" aria-label={`Open the web interface ${title} of ${p.name}`}
    onClick={(e) => { if (e.currentTarget.contains(e.target)) open(); }} onKeyDown={clickKey(open)}>
    <Fx />
    <div className="hm-web-top">
      <span className="hm-web-proj" title={p.name}><Icon name="folder" size={12} /><span>{p.name}</span>{total > 1 && <em title={`Web interface ${idx + 1} of ${total} in this project`}>{idx + 1}/{total}</em>}</span>
      {running && <span className="hm-web-state run"><i />Running</span>}
      <span className={`hm-web-state ${w.on ? 'on' : ''}`}><i />{w.on ? 'Serving' : 'Off'}</span>
    </div>
    <div className="hm-win" aria-hidden="true">
      <div className="hm-win-art"><i /><i /><i /></div>
      <span className="hm-win-mark"><Icon name="globe" size={150} /></span>
      <div className="hm-win-top"><span className="hm-win-url"><Icon name="globe" size={11} />{location.host}/webapp/{p.id}</span></div>
      <div className="hm-win-main">
        <div className="hm-win-h">{title}</div>
        {w.description && <div className="hm-win-d">{w.description}</div>}
      </div>
      <div className="hm-win-chips">
        {empty ? <span className="hm-win-chip">Nothing wired yet</span> : <>
          {w.fields.length > 0 && <span className="hm-win-chip"><Icon name="type" size={12} />{plural(w.fields.length, 'input')}</span>}
          {w.buttons.length > 0 && <span className="hm-win-chip"><Icon name="play" size={12} />{plural(w.buttons.length, 'action')}</span>}
          {w.shows.length > 0 && <span className="hm-win-chip"><Icon name="eye" size={12} />{plural(w.shows.length, 'output')}</span>}
        </>}
      </div>
    </div>
    <div className="hm-web-foot" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="hm-web-go" data-fx="magnet" disabled={!w.on} onClick={open} title={w.on ? `Open “${title}” in a new tab` : 'Switched off'}>{w.on ? 'Open interface' : 'Switched off'}<Icon name="chevron" size={13} /></button>
      <button type="button" className="hm-ic solid" title="Copy the link to this web interface" aria-label="Copy the link" disabled={!w.on} onClick={() => copyWeb(p.id, w.id, title)}><Icon name="link" size={15} /></button>
      <button type="button" className="hm-ic solid" title={`Open the project “${p.name}” on the canvas`} aria-label="Open the project on the canvas" onClick={() => onOpenProject(p.id)}><Icon name="grid" size={15} /></button>
    </div>
  </article>);
}

// ---------- the project you touched last, large ----------
function Featured({ p, d, why, at, group, pinned, onOpen, onPin }) {
  const hue = hueOf(p.name); const [hov, setHov] = useState(false); const [ready, setReady] = useState(false); const webs = d?.webs || [];
  useEffect(() => { if (!hov) setReady(false); }, [hov]);
  const stats = d ? [d.nodeCount ? [<Icon name="grid" size={13} key="i" />, d.nodeCount, 'nodes'] : null, d.scenes ? [<Icon name="film" size={13} key="i" />, d.scenes, d.scenes === 1 ? 'scene' : 'scenes'] : null, d.renders ? [<Icon name="play" size={12} key="i" />, d.renders, d.renders === 1 ? 'video' : 'videos'] : null, d.agentRuns ? [<Icon name="bot" size={13} key="i" />, d.agentRuns, 'agent runs'] : null].filter(Boolean) : [];
  return (<article className={`hm-feat ${d?.running ? 'run' : ''}`} data-fx="glow tilt" style={{ '--h': hue }} tabIndex={0} role="link" aria-label={`Open ${p.name}, the project you touched last`}
    onClick={(e) => { if (e.currentTarget.contains(e.target)) onOpen(p.id); }} onKeyDown={clickKey(() => onOpen(p.id))}
    onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)} onFocus={() => setHov(true)} onBlur={() => setHov(false)}>
    <Fx /><i className="hm-hud tl" aria-hidden="true" /><i className="hm-hud tr" aria-hidden="true" /><i className="hm-hud bl" aria-hidden="true" /><i className="hm-hud br" aria-hidden="true" />
    <div className="hm-feat-cover"><div className="hm-cover-bg" /><Thumb pid={p.id} d={d} big />
      {hov && d?.cover && <video className={`hm-vid ${ready ? 'on' : ''}`} src={`${d.cover.url}?v=${Math.round(d.cover.v)}`} muted loop playsInline autoPlay preload="metadata" tabIndex={-1}
        onLoadedMetadata={(e) => { try { const v = e.currentTarget; if (v.duration > 1) v.currentTime = Math.min(v.duration * 0.3, 12); } catch { /* not seekable yet */ } }} onPlaying={() => setReady(true)} />}
      <div className="hm-feat-fade" /></div>
    <div className="hm-feat-acts" onClick={(e) => e.stopPropagation()}>
      <button type="button" className={`hm-ic star ${pinned ? 'on' : ''}`} title={pinned ? 'Unpin' : 'Pin to the top'} aria-label={pinned ? 'Unpin' : 'Pin to the top'} aria-pressed={pinned} onClick={() => onPin(p.id)}><Icon name="star" size={15} /></button>
      {d?.lastRender && <button type="button" className="hm-ic" title={`Download the latest video (rendered ${ago(d.lastRender.at)})`} aria-label="Download the latest video" onClick={() => downloadLatest(p)}><Icon name="download" size={15} /></button>}
    </div>
    <div className="hm-feat-main">
      <div className="hm-feat-eyebrow"><span className="hm-chip cont"><Icon name="clock" size={10} /> Latest</span>
        {d?.running > 0 && <span className="hm-chip live" title={d.runningNow?.text || ''}><i />Running{d.running > 1 ? ` · ${d.running}` : ''}</span>}
        <span className="hm-feat-when" title={when(at)}>{why} {ago(at)}</span></div>
      <h3 title={p.name}>{p.name}</h3>
      <div className="hm-feat-meta">{group && <span className="hm-grp"><Icon name="folder" size={13} />{group}</span>}{d?.ratio && <span>{d.ratio}{d.size ? ` · ${d.size}p` : ''}</span>}
        {stats.map(([ic, n, l], k) => <span key={k}>{ic}<b>{n}</b><em>{l}</em></span>)}{d && !stats.length && <span><em>Empty canvas</em></span>}</div>
      {d?.running > 0 && <div className="hm-prog" title={d.runningNow?.text || d.runningNow?.label}><i style={{ width: `${Math.max(6, Math.round((d.runningNow?.progress || 0) * 100))}%` }} /></div>}
      <div className="hm-feat-cta" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="hm-btn primary" data-fx="magnet" onClick={() => onOpen(p.id)}>Open canvas<Icon name="chevron" size={14} /></button>
        {webs.slice(0, 3).map((w) => <button type="button" key={w.id} className="hm-feat-web" disabled={!w.on} title={w.on ? `Open the web interface “${webTitle(w, p)}” in a new tab` : 'Switched off'} onClick={() => openWeb(p.id, w.id, webTitle(w, p))}><Icon name="globe" size={14} /><span>{webTitle(w, p)}</span><em>↗</em></button>)}
        {webs.length > 3 && <span className="hm-feat-more">+{webs.length - 3} more below</span>}
      </div>
    </div>
  </article>);
}

// ---------- the next few projects, small ----------
function Mini({ p, d, at, i = 0, onOpen }) {
  const n = d?.webs?.length || 0;
  return (<button type="button" className={`hm-mini rv ${d?.running ? 'run' : ''}`} data-fx="glow" style={{ '--h': hueOf(p.name), '--i': i }} onClick={() => onOpen(p.id)} title={`Open ${p.name}`}>
    <Fx /><span className="hm-mini-th"><span className="hm-cover-bg" /><Thumb pid={p.id} d={d} /></span>
    <span className="hm-mini-t"><b>{p.name}</b><small>{ago(at) ? `Touched ${ago(at)}` : 'Not touched yet'}{d?.running > 0 ? ' · running' : ''}</small></span>
    {n > 0 && <span className="hm-mini-w" title={`${n} web ${n === 1 ? 'interface' : 'interfaces'}`}><Icon name="globe" size={12} />{n}</span>}
    <Icon name="chevron" size={14} />
  </button>);
}

// ---------- dialogs ----------
function NewProjectDialog({ groups, initialGroup, onCreate, onClose }) {
  const [name, setName] = useState(''); const [group, setGroup] = useState(initialGroup || ''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const go = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await onCreate(name.trim(), group || null); onClose(); } catch (x) { setErr(x.message); setBusy(false); } };
  return (<Modal title="New project" onClose={onClose}><form onSubmit={go} className="form">
    <input autoFocus placeholder="Project name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="Project name" />
    {groups.length > 0 && <div className="hm-dgroups" role="radiogroup" aria-label="Group">
      <button type="button" role="radio" aria-checked={!group} className={!group ? 'on' : ''} onClick={() => setGroup('')}>Ungrouped</button>
      {groups.map((g) => <button type="button" role="radio" aria-checked={group === g.id} key={g.id} className={group === g.id ? 'on' : ''} onClick={() => setGroup(g.id)}>{g.name}</button>)}
    </div>}
    {err && <div className="err">{err}</div>}
    <button className="primary" disabled={!name.trim() || busy}>{busy ? 'Creating…' : 'Create and open'}</button></form></Modal>);
}
function GroupNameDialog({ title, initial, onSubmit, onClose }) {
  const [name, setName] = useState(initial || ''); const [err, setErr] = useState('');
  const go = async (e) => { e.preventDefault(); try { await onSubmit(name.trim()); onClose(); } catch (x) { setErr(x.message); } };
  return (<Modal title={title} onClose={onClose}><form onSubmit={go} className="form">
    <input autoFocus placeholder="Group name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Group name" />
    {err && <div className="err">{err}</div>}<button className="primary" disabled={!name.trim()}>Save</button></form></Modal>);
}

const greeting = (h) => (h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---------- Ctrl/⌘ + K: jump to a project, open a web interface, run an action ----------
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
const subseq = (t, n) => { let k = 0; for (const ch of t) if (ch === n[k]) k += 1; return k === n.length; };
const fuzzy = (title, sub, needle) => { if (!needle) return 1; const t = title.toLowerCase(); const i = t.indexOf(needle); if (i === 0) return 5; if (i > 0) return t[i - 1] === ' ' ? 4 : 3; if ((sub || '').toLowerCase().includes(needle)) return 2; return needle.length >= 3 && t.length <= 48 && subseq(t, needle) ? 1 : 0; }; // title first, then the line under it; letters in order only inside a short title
function Palette({ items, onClose }) {
  const [q, setQ] = useState(''); const [cur, setCur] = useState(0); const box = useRef(); useEscLayer(onClose, true);
  const needle = q.trim().toLowerCase();
  const rows = useMemo(() => {
    const out = []; const LIM = { Actions: [6, 6], Projects: [5, 8], 'Web interfaces': [4, 6] }; // [shown when nothing is typed, shown when searching]
    const sect = (label, list) => { const hit = list.map((it) => ({ it, sc: fuzzy(it.title, it.sub, needle) })).filter((x) => x.sc > 0).sort((a, b) => b.sc - a.sc || (b.it.at || 0) - (a.it.at || 0)).slice(0, LIM[label][needle ? 1 : 0]); if (hit.length) { out.push({ head: label }); hit.forEach((x) => out.push(x.it)); } };
    sect('Actions', items.filter((x) => x.kind === 'action')); sect('Projects', items.filter((x) => x.kind === 'project')); sect('Web interfaces', items.filter((x) => x.kind === 'web'));
    return out;
  }, [items, needle]);
  const picks = rows.filter((r) => !r.head); const at = Math.min(cur, Math.max(0, picks.length - 1));
  useEffect(() => { setCur(0); }, [needle]);
  useEffect(() => { box.current?.querySelector('.hm-pal-it.on')?.scrollIntoView({ block: 'nearest' }); }, [at, needle]);
  const run = (it) => { onClose(); setTimeout(() => it.run(), 0); };
  const key = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCur((at + 1) % (picks.length || 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCur((at - 1 + (picks.length || 1)) % (picks.length || 1)); }
    else if (e.key === 'Enter' && picks[at]) { e.preventDefault(); run(picks[at]); }
  };
  let n = -1;
  return createPortal(<div className="hm-pal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className="hm-pal" role="dialog" aria-label="Jump to" aria-modal="true">
      <div className="hm-pal-in"><Icon name="search" size={18} /><input autoFocus value={q} placeholder="Jump to a project, a web interface or an action…" aria-label="Jump to" spellCheck={false} onChange={(e) => setQ(e.target.value)} onKeyDown={key} /><kbd>esc</kbd></div>
      <div className="hm-pal-list" ref={box} role="listbox">
        {rows.length === 0 && <div className="hm-pal-none">Nothing matches “{q}”.</div>}
        {rows.map((r, k) => { if (r.head) return <div className="hm-pal-h" key={`h${k}`}>{r.head}</div>; n += 1; const idx = n; return (
          <button type="button" key={r.key} role="option" aria-selected={idx === at} className={`hm-pal-it ${idx === at ? 'on' : ''}`} onMouseMove={() => idx !== at && setCur(idx)} onClick={() => run(r)}>
            <span className={`hm-pal-ic ${r.kind}`}><Icon name={r.icon} size={15} /></span><span className="hm-pal-t"><b dir="auto">{r.title}</b>{r.sub && <small dir="auto">{r.sub}</small>}</span>{r.hint && <em>{r.hint}</em>}<Icon name="chevron" size={13} />
          </button>); })}
      </div>
      <div className="hm-pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span></div>
    </div>
  </div>, document.body);
}

// ---------- overview: numbers that count up, and what the studio did over the last two weeks ----------
function Stat({ cls, icon, value, plus, label, live }) {
  const v = useCountUp(value);
  return (<div className={`hm-stat rv ${live ? 'live' : ''}`} data-fx="glow"><Fx /><span className={`ico ${cls}`}><Icon name={icon} size={17} /></span><div><b>{v}{plus && <em>+</em>}</b><small>{label}</small></div></div>);
}
function Activity({ days }) {
  const total = days.reduce((a, n) => a + n, 0); const max = Math.max(1, ...days); const today = new Date();
  return (<div className="hm-actp rv" data-fx="glow"><Fx />
    <div className="hm-actp-h"><span>Activity</span><small>{total ? `${total} ${total === 1 ? 'run' : 'runs'} in ${DAYS} days` : `No runs in the last ${DAYS} days`}</small></div>
    <div className="hm-bars" role="img" aria-label={`Runs per day over the last ${DAYS} days`}>{days.map((n, k) => { const d = new Date(today); d.setDate(today.getDate() - (DAYS - 1 - k));
      return <i key={k} className={k === DAYS - 1 ? 'now' : ''} style={{ '--v': Math.max(0.07, n / max), '--k': k }} title={`${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}: ${n} ${n === 1 ? 'run' : 'runs'}`} />; })}</div>
    <div className="hm-actp-f"><span>{DAYS} days ago</span><span>Today</span></div></div>);
}


// ---------- the page ----------
export default function Home({ projects, gdata, onAbout, onOpen, onChanged, onDeleted, onCreated }) {
  const details = useHomeDetails(); const searchRef = useRef(); const pick = useRef();
  const [view, setViewState] = useState(getView); const [q, setQ] = useState(''); const [pins, setPinsState] = useState(getPins); const [dlg, setDlg] = useState(null); const [pct, setPct] = useState(null);
  const [tick, setTick] = useState(0); // re-renders the "x minutes ago" labels
  const [webAll, setWebAll] = useState(false); const [pal, setPal] = useState(false); const [leaving, setLeaving] = useState(false);
  const rootRef = useRef(); const sentinel = useRef(); const gridRef = useRef(); const webRef = useRef(); const filtersRef = useRef(); const segRef = useRef();
  const setV = (patch) => setViewState((v) => { const n = { ...v, ...patch }; setView(n); return n; });
  const list = projects || []; const groups = gdata?.groups || [];
  const groupOf = useMemo(() => { const m = {}; groups.forEach((g) => g.projects.forEach((id) => { m[id] = g.id; })); return m; }, [gdata]); // eslint-disable-line react-hooks/exhaustive-deps

  // details load in the background, most recently edited first; running projects refresh quickly, the rest now and then
  const order = useMemo(() => [...list].sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0)).map((p) => p.id), [list]);
  useEffect(() => { requestDetails(order); }, [order]);
  useEffect(() => {
    const t = setInterval(() => { if (document.hidden) return; setTick((x) => x + 1); const run = order.filter((id) => details.get(id)?.running); requestDetails(run, 3500); requestDetails(order, 90000); }, 6000);
    const vis = () => { if (!document.hidden) { requestDetails(order, 20000); setTick((x) => x + 1); } }; document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [order]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // "/" jumps to the search box, Ctrl/⌘ + K opens the jump palette
    const k = (e) => {
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey) && !e.altKey && !document.querySelector('.modal-bg')) { e.preventDefault(); setPal((v) => !v); return; }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && !document.querySelector('.modal-bg, .hm-pal-bg')) { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);

  const byId = useMemo(() => Object.fromEntries(list.map((p) => [p.id, p])), [list]);
  const opened = useMemo(() => getOpened(), [list]); // eslint-disable-line react-hooks/exhaustive-deps -- when each project was last opened in this browser
  const touch = (p) => { const e = Date.parse(p.updatedAt || 0) || 0, r = details.get(p.id)?.lastRun || 0, o = +opened[p.id] || 0; const at = Math.max(e, r, o); return { at, why: !at ? '' : at === o ? 'Opened' : at === r && r > e ? 'Agent ran' : 'Edited' }; };
  const activity = (p) => touch(p).at;
  const sorters = { activity: (a, b) => activity(b) - activity(a), edited: (a, b) => (Date.parse(b.updatedAt || 0) || 0) - (Date.parse(a.updatedAt || 0) || 0), name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }), videos: (a, b) => (details.get(b.id)?.renders || 0) - (details.get(a.id)?.renders || 0) || activity(b) - activity(a) };
  const filter = view.filter === 'all' || view.filter === UNGROUPED || groups.some((g) => g.id === view.filter) ? view.filter : 'all';
  const needle = q.trim().toLowerCase(); const gname = (id) => groups.find((g) => g.id === groupOf[id])?.name || '';
  const shown = list.filter((p) => (filter === 'all' || (filter === UNGROUPED ? !groupOf[p.id] : groupOf[p.id] === filter)) && (!needle || `${p.name} ${p.id} ${gname(p.id)} ${(details.get(p.id)?.webs || []).map((w) => w.appName).join(' ')}`.toLowerCase().includes(needle))).sort(sorters[view.sort] || sorters.activity);
  const pinned = shown.filter((p) => pins.includes(p.id)); const rest = needle || filter !== 'all' ? shown : shown.filter((p) => !pins.includes(p.id));
  const flat = needle || filter !== 'all'; const ordered = flat ? [...pinned, ...shown.filter((p) => !pins.includes(p.id))] : rest;
  const byAct = [...list].sort(sorters.activity); const feat = byAct[0] || null; // the project touched last (edited, run or opened), large at the top
  const side = (() => { const ids = [...getRecent().filter((id) => byId[id]), ...byAct.map((x) => x.id)]; return [...new Set(ids)].filter((id) => id !== feat?.id).slice(0, 4).map((id) => byId[id]); })(); // then the ones opened last here, filled up by activity
  const webItems = [...shown].sort(sorters.activity).flatMap((p) => (details.get(p.id)?.webs || []).map((w, idx, all) => ({ p, w, idx, total: all.length })));
  const webTotal = list.reduce((a, p) => a + (details.get(p.id)?.webs?.length || 0), 0); const webOn = list.reduce((a, p) => a + (details.get(p.id)?.webs || []).filter((w) => w.on).length, 0);
  const WEB_FIRST = 6; const webShown = webAll ? webItems : webItems.slice(0, WEB_FIRST);

  const counts = { all: list.length, [UNGROUPED]: list.filter((p) => !groupOf[p.id]).length }; groups.forEach((g) => { counts[g.id] = g.projects.filter((id) => byId[id]).length; });
  const loaded = list.filter((p) => details.has(p.id)).length; const done = loaded >= list.length;
  const sum = (f) => list.reduce((a, p) => a + (f(details.get(p.id)) || 0), 0);
  const week = list.filter((p) => Date.now() - activity(p) < 7 * 86400000).length; const runningNow = sum((d) => d?.running);
  void tick;

  const togglePin = (id) => setPinsState((cur) => { const n = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur]; setPins(n); return n; });
  const move = async (id, g) => { try { await api.assignProject(id, g); await onChanged(); toast('Moved', `${byId[id]?.name || id} → ${g ? groups.find((x) => x.id === g)?.name : 'Ungrouped'}`); } catch (e) { toast('Could not move it', e.message, 'error'); } };
  const changed = (id) => { forgetDetails(id); onChanged(); };
  const create = async (name, group) => { const p = await api.createProject(name); if (group) await api.assignProject(p.id, group).catch(() => {}); await onChanged(); onCreated(p); };
  const dupOf = (id) => async (nid) => { if (groupOf[id]) await api.assignProject(nid, groupOf[id], id).catch(() => {}); await onChanged(); onOpen(nid); };
  const doImport = async (file) => {
    if (!file) return; setPct(0);
    try { const r = await importPackage(file, setPct, filter !== 'all' && filter !== UNGROUPED ? filter : ''); await onChanged(); toast(r.kind === 'group' ? 'Group imported' : 'Project imported', r.projects.map((p) => p.name).join(', ')); }
    catch (e) { toast('Could not import the ZIP', e.message, 'error'); } finally { setPct(null); if (pick.current) pick.current.value = ''; }
  };
  const open = (id) => { if (leaving) return; if (reducedMotion()) return onOpen(id); setLeaving(true); setTimeout(() => onOpen(id), 190); setTimeout(() => setLeaving(false), 1600); }; // a short ease-out, then the canvas
  const cur = groups.find((g) => g.id === filter);
  const saveGroups = async (next) => { try { await api.saveGroups(next); await onChanged(); } catch (e) { toast('Group error', e.message, 'error'); throw e; } };

  const card = (p, i, opts = {}) => <Card key={`${opts.key || ''}${p.id}`} p={p} d={details.get(p.id)} i={i} list={view.mode === 'list' && !opts.big} big={opts.big} label={opts.label} pinned={pins.includes(p.id)} group={groupOf[p.id] || null} groups={groups}
    onOpen={open} onPin={togglePin} onMove={move} onChanged={changed} onDeleted={(id) => { setPinsState((c) => { const n = c.filter((x) => x !== id); setPins(n); return n; }); forgetDetails(id); onDeleted(id); }} onDup={dupOf(p.id)} />;

  // ---- motion ----
  usePointerFx(rootRef); useReveal(rootRef);
  const stuck = useStuck(rootRef, sentinel);
  useFlip(gridRef, `${ordered.map((x) => x.id).join(',')}|${view.mode}`); useFlip(webRef, webShown.map((x) => `${x.p.id}/${x.w.id}`).join(','));
  useIndicator(filtersRef, `${filter}|${groups.map((g) => g.id).join(',')}|${list.length}`); useIndicator(segRef, view.mode);
  const days = (() => { const out = Array(DAYS).fill(0); list.forEach((p) => (details.get(p.id)?.days || []).forEach((n, k) => { out[k] += n; })); return out; })(); // not memoised: the details arrive after the first render

  // ---- what the jump palette offers ----
  const palItems = [
    { key: 'a-new', kind: 'action', icon: 'plus', title: 'New project', sub: 'Create a project and open its canvas', run: () => setDlg({ kind: 'new' }) },
    { key: 'a-imp', kind: 'action', icon: 'upload', title: 'Import a ZIP', sub: 'A project or group made by “Share as ZIP”', run: () => pick.current?.click() },
    { key: 'a-mode', kind: 'action', icon: view.mode === 'grid' ? 'list' : 'grid', title: view.mode === 'grid' ? 'Show projects as a list' : 'Show projects as a grid', run: () => setV({ mode: view.mode === 'grid' ? 'list' : 'grid' }) },
    { key: 'a-grp', kind: 'action', icon: 'folder', title: 'New group', sub: 'Group projects together', run: () => setDlg({ kind: 'group' }) },
    ...[...list].sort(sorters.activity).map((p) => ({ key: `p-${p.id}`, kind: 'project', icon: 'film', title: p.name, sub: [gname(p.id), touch(p).at ? `${touch(p).why} ${ago(touch(p).at)}` : ''].filter(Boolean).join(' · '), at: touch(p).at, hint: pins.includes(p.id) ? 'pinned' : '', run: () => open(p.id) })),
    ...[...list].sort(sorters.activity).flatMap((p) => (details.get(p.id)?.webs || []).filter((w) => w.on).map((w) => ({ key: `w-${p.id}-${w.id}`, kind: 'web', icon: 'globe', title: webTitle(w, p), sub: `Web interface · ${p.name}`, at: touch(p).at, hint: 'opens in a tab', run: () => openWeb(p.id, w.id, webTitle(w, p)) }))),
  ];

  const hour = new Date().getHours(); const dateText = new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const loading = projects === null;
  const total = (f) => list.reduce((a, p) => a + (f(details.get(p.id)) || 0), 0);
  return (<div className={`hm ${leaving ? 'leaving' : ''}`} data-testid="home" ref={rootRef}>
    <input ref={pick} type="file" accept=".zip,application/zip" hidden onChange={(e) => doImport(e.target.files?.[0])} />
    <div className="hm-wrap">
      <div className="hm-bg" aria-hidden="true"><Silk /><div className="hm-gridlines" /><div className="hm-grain" /></div>
      <section className="hm-hero">
        <div className="hm-hero-copy">
          <div className="hm-eyebrow"><i className="hm-dot" /><b>Home</b><em>{dateText}</em></div>
          <div className="hm-brandrow">
            <button type="button" className="hm-logo" onClick={onAbout} title="What is SceneClaw Studio? Click for a short animated tour" aria-label="About SceneClaw Studio"><img src="/logo.svg" alt="" width="64" height="64" /></button>
            <h1 aria-label="SceneClaw Studio">{['SceneClaw', 'Studio'].map((w, k) => <span className="hm-w" key={k} aria-hidden="true"><span style={{ '--k': k }}>{w}</span></span>)}</h1>
          </div>
          <div className="hm-greet">{greeting(hour)}<i>.</i></div>
          <p>{loading ? 'Loading your projects…' : list.length ? <>{plural(list.length, 'project')}{groups.length ? ` in ${plural(groups.length, 'group')}` : ''}{runningNow > 0 ? <> · <b className="hm-live">{runningNow} running right now</b></> : week > 0 && done ? ` · ${week} touched this week` : ''}.</> : 'Nothing here yet. Your projects will live on this page.'}</p>
        </div>
        <div className="hm-hero-act">
          <span className="hm-bell"><NotifyToggle /></span>
          <button type="button" className="hm-btn" data-fx="magnet" onClick={() => pick.current?.click()} disabled={pct != null} title="Import a project or group ZIP made by “Share as ZIP”"><Icon name="upload" size={15} />{pct != null ? `Importing ${Math.round(pct * 100)}%` : 'Import ZIP'}</button>
          <button type="button" className="hm-btn primary" data-fx="magnet" onClick={() => setDlg({ kind: 'new' })}><Icon name="plus" size={15} />New project</button>
        </div>
      </section>

      <div ref={sentinel} className="hm-sentinel" aria-hidden="true" />
      <div className={`hm-searchrow ${stuck ? 'stuck' : ''}`}>
        <div className="hm-search" role="search"><Icon name="search" size={17} />
          <input ref={searchRef} value={q} placeholder="Search projects and groups…" aria-label="Search projects" spellCheck={false} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { if (q) setQ(''); else e.currentTarget.blur(); } if (e.key === 'Enter' && ordered[0]) open(ordered[0].id); }} />
          {q ? <button type="button" className="hm-clear" onClick={() => { setQ(''); searchRef.current?.focus(); }} aria-label="Clear search"><Icon name="x" size={13} /></button> : <kbd>/</kbd>}
        </div>
        <button type="button" className="hm-jump" onClick={() => setPal(true)} title="Jump to a project, a web interface or an action"><Icon name="spark" size={15} /><span>Jump to…</span><kbd>{IS_MAC ? '⌘' : 'Ctrl'}</kbd><kbd>K</kbd></button>
      </div>

      {/* the groups, right under the search: pick one without scrolling past the web interfaces */}
      {list.length > 0 && <div className="hm-filters hm-filters-top hm-slide" role="tablist" aria-label="Groups" ref={filtersRef}>
        <button type="button" role="tab" aria-selected={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setV({ filter: 'all' })}>All<em>{counts.all}</em></button>
        {groups.map((g) => <button type="button" role="tab" aria-selected={filter === g.id} key={g.id} className={filter === g.id ? 'on' : ''} onClick={() => setV({ filter: g.id })}>{g.name}<em>{counts[g.id]}</em></button>)}
        <button type="button" role="tab" aria-selected={filter === UNGROUPED} className={filter === UNGROUPED ? 'on' : ''} onClick={() => setV({ filter: UNGROUPED })}>Ungrouped<em>{counts[UNGROUPED]}</em></button>
        <span className="grow" />
        <button type="button" className="hm-chipbtn" onClick={() => setDlg({ kind: 'group' })}><Icon name="plus" size={13} />New group</button>
        {cur && <Pop icon="settings" label="Group options" title={`Options for the group “${cur.name}”`} className="txt">{(close) => (<>
          <button className="menu-item" role="menuitem" onClick={() => { close(); setDlg({ kind: 'rename', g: cur }); }}>Rename group…</button>
          <button className="menu-item" role="menuitem" onClick={() => { close(); setDlg({ kind: 'share', g: cur }); }}>Share group as ZIP…</button>
          <button className="menu-item danger-text" role="menuitem" onClick={() => { close(); setDlg({ kind: 'delgroup', g: cur }); }}>Delete group (keeps projects)</button>
        </>)}</Pop>}
      </div>}


      {feat && !flat && <div className={`hm-top rv ${side.length ? '' : 'solo'}`}>
        <Featured p={feat} d={details.get(feat.id)} why={touch(feat).why} at={touch(feat).at} group={gname(feat.id)} pinned={pins.includes(feat.id)} onOpen={open} onPin={togglePin} />
        {side.length > 0 && <div className="hm-side" role="region" aria-label="Jump back in"><h2><Icon name="clock" size={15} />Jump back in</h2>{side.map((x, k) => <Mini key={x.id} i={k} p={x} d={details.get(x.id)} at={touch(x).at} onOpen={open} />)}</div>}
      </div>}

      {webItems.length > 0 && <section className="hm-sec rv" aria-label="Web interfaces">
        <div className="hm-tools"><h2><Icon name="globe" size={15} />Web interfaces<span className="hm-count">{webItems.length}</span></h2><span className="hm-hint">Open a project’s page without opening its canvas</span></div>
        <div className="hm-webs" ref={webRef}>{webShown.map((x, i) => <WebCard key={`${x.p.id}/${x.w.id}`} {...x} i={i} running={details.get(x.p.id)?.running > 0} onOpenProject={open} />)}</div>
        {webItems.length > WEB_FIRST && <div className="hm-webs-more"><button type="button" className="hm-btn" aria-expanded={webAll} onClick={() => setWebAll((v) => !v)}>{webAll ? 'Show fewer' : `Show all ${webItems.length} web interfaces`}</button></div>}
      </section>}

      {list.length > 0 && <section className="hm-stats-row" aria-label="Overview">
        <div className="hm-tiles">
          <Stat cls="a" icon="grid" value={list.length} label="Projects" />
          <Stat cls="b" icon="clock" value={week} label="Active this week" />
          <Stat cls="c" icon="play" value={total((d) => d?.renders)} plus={!done} label="Videos rendered" />
          {webTotal > 0 && <Stat cls="e" icon="globe" value={webTotal} label={webOn === webTotal ? 'Web interfaces' : `Web interfaces · ${webOn} serving`} />}
          <Stat cls="d" icon="spark" value={runningNow} live={runningNow > 0} label={runningNow ? 'Running now' : 'Nothing running'} />
        </div>
        <Activity days={days} />
      </section>}

      {pinned.length > 0 && !flat && <section className="hm-sec rv">
        <h2><Icon name="star" size={15} />Pinned</h2>
        <div className={`hm-grid ${view.mode}`}>{pinned.map((p, i) => card(p, i, { key: 'p-' }))}</div>
      </section>}

      <section className="hm-sec">
        {list.length > 0 && <div className="hm-tools">
          <h2><Icon name="folder" size={15} />{flat ? (needle ? 'Results' : cur ? cur.name : filter === UNGROUPED ? 'Ungrouped' : 'Projects') : pinned.length ? 'Everything else' : 'All projects'}<span className="hm-count">{flat ? shown.length : rest.length}</span></h2>
          <span className="grow" />
          <div className="hm-sort"><span>Sort</span><select value={view.sort} onChange={(e) => setV({ sort: e.target.value })} aria-label="Sort projects">{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div className="hm-seg hm-slide" role="group" aria-label="Layout" ref={segRef}>
            <button type="button" className={view.mode === 'grid' ? 'on' : ''} title="Grid" aria-label="Grid" aria-pressed={view.mode === 'grid'} onClick={() => setV({ mode: 'grid' })}><Icon name="grid" size={15} /></button>
            <button type="button" className={view.mode === 'list' ? 'on' : ''} title="List" aria-label="List" aria-pressed={view.mode === 'list'} onClick={() => setV({ mode: 'list' })}><Icon name="list" size={15} /></button>
          </div>
        </div>}
        {loading ? <div className={`hm-grid ${view.mode}`}>{[0, 1, 2, 3, 4, 5].map((k) => <div key={k} className="hm-card ghost" style={{ '--i': k }}><div className="hm-cover"><div className="hm-skel hm-cover-skel" /></div><div className="hm-body"><span className="hm-skel w3" /><span className="hm-skel w1" /></div></div>)}</div>
          : ordered.length ? <div className={`hm-grid ${view.mode}`} ref={gridRef}>{ordered.map((p, i) => card(p, i))}</div>
          : list.length === 0 ? (<div className="hm-empty">
              <svg viewBox="0 0 320 120" aria-hidden="true"><path d="M70,60 C120,60 130,30 170,30" className="hm-sk-edge draw" /><path d="M170,30 C210,30 220,60 262,60" className="hm-sk-edge draw" /><path d="M170,30 C190,80 130,90 170,92" className="hm-sk-edge draw" />
                <rect className="pop" style={{ '--k': 0 }} x="30" y="44" width="52" height="32" rx="9" fill="#34d399" fillOpacity=".85" /><rect className="pop" style={{ '--k': 1 }} x="146" y="14" width="56" height="32" rx="9" fill="#8b6cff" fillOpacity=".9" /><rect className="pop" style={{ '--k': 2 }} x="146" y="76" width="56" height="32" rx="9" fill="#38bdf8" fillOpacity=".8" /><rect className="pop" style={{ '--k': 3 }} x="238" y="44" width="52" height="32" rx="9" fill="#fb7185" fillOpacity=".85" /></svg>
              <h3>Start your first video</h3><p>A project is a canvas of nodes: media, prompts, agents and tools that end in a finished video.</p>
              <button type="button" className="hm-btn primary" onClick={() => setDlg({ kind: 'new' })}><Icon name="plus" size={15} />Create a project</button></div>)
          : (<div className="hm-empty slim"><h3>{needle ? <>No project matches “{q}”</> : 'This group has no projects yet'}</h3><p>{needle ? 'Search looks at project names, group names and web interface names.' : 'Move a project here from its card, or create a new one.'}</p>
              <div className="row" style={{ justifyContent: 'center' }}>{(needle || filter !== 'all') && <button type="button" className="hm-btn" onClick={() => { setQ(''); setV({ filter: 'all' }); }}>Show all projects</button>}<button type="button" className="hm-btn primary" onClick={() => setDlg({ kind: 'new' })}><Icon name="plus" size={15} />New project</button></div></div>)}
      </section>
    </div>

    {pal && <Palette items={palItems} onClose={() => setPal(false)} />}
    {dlg?.kind === 'new' && <NewProjectDialog groups={groups} initialGroup={cur?.id} onCreate={create} onClose={() => setDlg(null)} />}
    {dlg?.kind === 'group' && <GroupNameDialog title="New group" onClose={() => setDlg(null)} onSubmit={async (name) => { const old = new Set(groups.map((g) => g.id)); const out = await api.saveGroups([...groups, { name, projects: [] }]); await onChanged(); const made = (out?.groups || []).find((g) => !old.has(g.id)); if (made) setV({ filter: made.id }); }} />}
    {dlg?.kind === 'rename' && <GroupNameDialog title="Rename group" initial={dlg.g.name} onClose={() => setDlg(null)} onSubmit={(name) => saveGroups(groups.map((g) => (g.id === dlg.g.id ? { ...g, name } : g)))} />}
    {dlg?.kind === 'share' && <SharePackageDialog kind="group" id={dlg.g.id} name={dlg.g.name} onClose={() => setDlg(null)} />}
    {dlg?.kind === 'delgroup' && <Modal title="Delete group" onClose={() => setDlg(null)}><div className="form"><div>Delete the group <b>{dlg.g.name}</b>? Its {plural(counts[dlg.g.id] || 0, 'project')} will not be deleted, they move to Ungrouped.</div>
      <div className="row"><button className="danger" onClick={async () => { try { await saveGroups(groups.filter((g) => g.id !== dlg.g.id)); setV({ filter: 'all' }); toast('Group deleted', dlg.g.name); setDlg(null); } catch { /* shown */ } }}>Delete group</button><button className="ghost" onClick={() => setDlg(null)}>Cancel</button></div></div></Modal>}
  </div>);
}
