// "How SceneClaw Studio works": a motion-graphics film made with Remotion (the same engine SceneClaw renders your videos with).
import Icon from '../Icon.jsx';
// Deterministic by frame (no timers, no Math.random), so it scrubs, loops and exports like any composition.
import React from 'react';
import { AbsoluteFill, Sequence, useCurrentFrame, interpolate, spring, Easing } from 'remotion';

export const FILM = {
  width: 1280, height: 720, fps: 30, duration: 720,
  chapters: [
    { n: 0, label: 'Intro', from: 0 },
    { n: 1, label: 'Compose', from: 105 },
    { n: 2, label: 'Attach', from: 245 },
    { n: 3, label: 'Agents', from: 365 },
    { n: 4, label: 'ToolBox', from: 505 },
    { n: 5, label: 'Render', from: 625 },
  ],
};

const C = { bg: '#0a0d16', panel: '#151a2a', panel2: '#1d2338', acc: '#7c5cff', acc2: '#a78bfa', teal: '#2dd4bf', pink: '#ff5c7a', amber: '#fbbf24', green: '#34d399', blue: '#60a5fa', text: '#e8eaf0', mut: '#8c94aa' };
const FONT = 'Inter, system-ui, -apple-system, Segoe UI, sans-serif';
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' };
const ease = Easing.bezier(0.22, 1, 0.36, 1);
const prog = (f, a, b, e = ease) => interpolate(f, [a, b], [0, 1], { ...clamp, easing: e });
const pop = (f, delay, cfg = {}) => spring({ frame: f - delay, fps: 30, config: { damping: 14, stiffness: 120, mass: 0.7, ...cfg } });
const rnd = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const lerp = (a, b, t) => a + (b - a) * t;

// The SceneClaw logo, inline (no file to load: the same source works in the app's Player and in a standalone render).
const Logo = ({ size, style }) => (<svg width={size} height={size} viewBox="0 0 64 64" style={{ display: 'block', ...style }}>
  <defs>
    <linearGradient id="sf-bg" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#9a7dff" /><stop offset="1" stopColor="#5636e8" /></linearGradient>
    <radialGradient id="sf-glow" cx="18" cy="12" r="34" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#ffffff" stopOpacity=".28" /><stop offset="1" stopColor="#ffffff" stopOpacity="0" /></radialGradient>
  </defs>
  <rect width="64" height="64" rx="16" fill="url(#sf-bg)" /><rect width="64" height="64" rx="16" fill="url(#sf-glow)" />
  <g fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M15.5 32 C18.5 23.5 22 40.5 27 32" /><path d="M41 32 C43.5 25.5 46 38.5 48.5 32" opacity=".7" /><path d="M27.5 22.5 L41 32 L27.5 41.5 Z" fill="#fff" />
  </g>
  <circle cx="11" cy="32" r="3.4" fill="#fff" /><circle cx="53" cy="32" r="3.4" fill="#fff" fillOpacity=".7" />
</svg>);

// ---------------------------------------------------------------------------------------------------------- backdrop
const Backdrop = () => {
  const f = useCurrentFrame();
  const orbs = [{ c: '#6d4cff', x: 220, y: 160, r: 360, sp: 0.011 }, { c: '#2dd4bf', x: 1060, y: 560, r: 300, sp: 0.014 }, { c: '#ff5c7a', x: 700, y: 60, r: 230, sp: 0.009 }];
  return (<AbsoluteFill style={{ background: `radial-gradient(1200px 760px at 18% 8%, #1b2142 0%, ${C.bg} 62%)` }}>
    <div style={{ position: 'absolute', inset: -80, backgroundImage: 'linear-gradient(#ffffff09 1px, transparent 1px), linear-gradient(90deg, #ffffff09 1px, transparent 1px)', backgroundSize: '64px 64px', transform: `translate(${(f * 0.35) % 64}px, ${(f * 0.22) % 64}px)`, maskImage: 'radial-gradient(ellipse at center, #000 30%, transparent 78%)', WebkitMaskImage: 'radial-gradient(ellipse at center, #000 30%, transparent 78%)' }} />
    {orbs.map((o, i) => (<div key={i} style={{ position: 'absolute', left: o.x + Math.sin(f * o.sp + i * 2) * 70 - o.r / 2, top: o.y + Math.cos(f * o.sp * 1.3 + i) * 50 - o.r / 2, width: o.r, height: o.r, borderRadius: '50%', background: o.c, opacity: 0.16, filter: 'blur(90px)' }} />))}
    {Array.from({ length: 44 }, (_, i) => {
      const sp = 0.25 + rnd(i + 9) * 0.7; const y = (((rnd(i + 50) * 760 - f * sp) % 760) + 760) % 760; const tw = 0.35 + 0.65 * Math.abs(Math.sin(f * 0.04 + i));
      return <div key={i} style={{ position: 'absolute', left: rnd(i) * 1280, top: y - 20, width: 2 + rnd(i + 3) * 3, height: 2 + rnd(i + 3) * 3, borderRadius: '50%', background: '#fff', opacity: 0.1 + tw * 0.28 }} />;
    })}
    <AbsoluteFill style={{ background: 'radial-gradient(ellipse at center, transparent 55%, #000a 100%)' }} />
  </AbsoluteFill>);
};

// ------------------------------------------------------------------------------------------------------- scene shell
const Fade = ({ dur, children }) => {
  const f = useCurrentFrame();
  const o = interpolate(f, [0, 12, dur - 9, dur], [0, 1, 1, 0], clamp); // short fades: scenes barely overlap, so they never look like a pile-up
  return <AbsoluteFill style={{ opacity: o, transform: `scale(${interpolate(f, [0, dur], [1, 1.035])})`, fontFamily: FONT }}>{children}</AbsoluteFill>;
};
const Scene = ({ from, dur, children }) => (<Sequence from={from} durationInFrames={dur}><Fade dur={dur}>{children}</Fade></Sequence>);

const Caption = ({ n, title, text, color = C.acc }) => {
  const f = useCurrentFrame(); const a = prog(f, 8, 30);
  return (<div style={{ position: 'absolute', left: 64, bottom: 52, opacity: a, transform: `translateY(${(1 - a) * 18}px)` }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <div style={{ width: 38, height: 38, borderRadius: 12, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 18, color: '#fff', background: `linear-gradient(135deg, ${color}, ${C.acc})`, boxShadow: `0 0 24px ${color}66` }}>{n}</div>
      <div style={{ fontSize: 34, fontWeight: 750, letterSpacing: -0.6, color: '#fff' }}>{title}</div>
    </div>
    <div style={{ marginTop: 8, marginLeft: 52, fontSize: 19, color: C.mut, maxWidth: 760 }}>{text}</div>
  </div>);
};

const Card = ({ x, y, w, h, color = C.acc, delay = 0, from, children, style }) => {
  const f = useCurrentFrame(); const s = pop(f, delay); const dx = from ? (1 - s) * from[0] : 0; const dy = from ? (1 - s) * from[1] : (1 - s) * 24;
  return (<div style={{ position: 'absolute', left: x - w / 2, top: y - h / 2, width: w, height: h, opacity: Math.min(1, s * 1.5), transform: `translate(${dx}px, ${dy}px) scale(${0.7 + 0.3 * s})`, background: `linear-gradient(180deg, ${C.panel2}, ${C.panel})`, border: `1.5px solid ${color}88`, borderRadius: 18, boxShadow: `0 0 0 1px #ffffff0a, 0 22px 44px #000b, 0 0 ${30 * s}px ${color}30`, color: '#fff', overflow: 'hidden', ...style }}>{children}</div>);
};
const Kind = ({ color, children }) => <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: 1.4, textTransform: 'uppercase', color }}>{children}</div>;
const Line = ({ x1, y1, x2, y2, color = C.acc2, p = 1, dash = false, flow = 0, w = 2.5 }) => {
  const len = Math.hypot(x2 - x1, y2 - y1);
  return (<line x1={x1} y1={y1} x2={lerp(x1, x2, p)} y2={lerp(y1, y2, p)} stroke={color} strokeWidth={w} strokeLinecap="round" strokeOpacity={0.85} {...(dash ? { strokeDasharray: '7 9', strokeDashoffset: -flow } : { strokeDasharray: len, strokeDashoffset: 0 })} />);
};

// ------------------------------------------------------------------------------------------------------------ 0 intro
const Intro = () => {
  const f = useCurrentFrame(); const logo = pop(f, 4, { damping: 10, stiffness: 90 });
  const word = 'SceneClaw'; const word2 = 'Studio';
  const letter = (ch, i, accent) => { const d = 24 + i * 2.4; const s = pop(f, d, { damping: 16, stiffness: 140 }); const b = interpolate(s, [0, 1], [14, 0], clamp);
    return <span key={i + ch + accent} style={{ display: 'inline-block', transform: `translateY(${(1 - s) * 54}px)`, opacity: Math.min(1, s * 1.6), filter: `blur(${b}px)`, background: accent ? `linear-gradient(90deg, ${C.acc2}, ${C.acc})` : 'none', WebkitBackgroundClip: accent ? 'text' : 'border-box', color: accent ? 'transparent' : '#fff' }}>{ch}</span>; };
  const sweep = interpolate(f, [62, 104], [-300, 1100], clamp);
  return (<AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
    {[0, 1, 2].map((i) => { const t = (((f - 8 - i * 20) % 80) + 80) % 80 / 80; return <div key={i} style={{ position: 'absolute', width: 190, height: 190, borderRadius: 46, border: `2px solid ${C.acc2}`, transform: `translateY(-92px) scale(${0.7 + t * 2.3})`, opacity: f > 8 ? (1 - t) * 0.4 : 0 }} />; })}
    <div style={{ transform: `translateY(-92px) scale(${logo}) rotate(${interpolate(logo, [0, 1], [-16, 0])}deg)`, filter: `drop-shadow(0 0 ${28 * logo}px #7c5cffaa)` }}><Logo size={150} style={{ borderRadius: 36 }} /></div>
    <div style={{ position: 'absolute', top: 360, textAlign: 'center', width: '100%' }}>
      <div style={{ position: 'relative', display: 'inline-block', overflow: 'hidden', fontSize: 104, fontWeight: 800, letterSpacing: -3, lineHeight: 1.05, padding: '4px 18px' }}>
        {[...word].map((c, i) => letter(c, i, false))}<span style={{ display: 'inline-block', width: 22 }} />{[...word2].map((c, i) => letter(c, i + word.length, true))}
        <div style={{ position: 'absolute', top: -10, bottom: -10, left: sweep, width: 220, transform: 'skewX(-22deg)', background: 'linear-gradient(90deg, transparent, #ffffff3a, transparent)', filter: 'blur(10px)', opacity: 0.9 }} />
      </div>
      <div style={{ marginTop: 14, fontSize: 28, color: '#c9cfe6', opacity: prog(f, 66, 90), transform: `translateY(${(1 - prog(f, 66, 90)) * 14}px)` }}>Build videos as a chain of nodes.</div>
      <div style={{ marginTop: 22, display: 'flex', justifyContent: 'center', gap: 12 }}>
        {['Prompt', 'Agents', 'Live preview', 'Render'].map((t, i) => { const a = prog(f, 84 + i * 6, 104 + i * 6); return <div key={t} style={{ opacity: a, transform: `translateY(${(1 - a) * 12}px)`, padding: '7px 16px', borderRadius: 999, fontSize: 16, fontWeight: 600, color: '#d7dcf2', background: '#ffffff0f', border: '1px solid #ffffff1c' }}>{t}</div>; })}
      </div>
    </div>
  </AbsoluteFill>);
};

// --------------------------------------------------------------------------------------------------------- 1 compose
const Compose = () => {
  const f = useCurrentFrame();
  const nodes = [{ x: 150, label: 'Start', kind: 'Timeline', c: C.green, w: 150, h: 70 }, { x: 410, label: 'Video Node', kind: 'Video', c: C.acc, w: 190, h: 120, thumb: true },
    { x: 650, label: 'Fade', kind: 'Transition', c: C.blue, w: 120, h: 70 }, { x: 890, label: 'Video Node', kind: 'Video', c: C.acc, w: 190, h: 120, thumb: true }, { x: 1130, label: 'Finish', kind: 'Timeline', c: C.pink, w: 150, h: 70 }];
  const y = 318; const pulseT = ((f - 70) % 96) / 96; const px = lerp(150, 1130, pulseT);
  return (<AbsoluteFill>
    <svg width={1280} height={720} style={{ position: 'absolute', inset: 0 }}>
      {nodes.slice(0, -1).map((n, i) => { const p = prog(f, 22 + i * 14, 46 + i * 14); return <Line key={i} x1={n.x + n.w / 2} y1={y} x2={nodes[i + 1].x - nodes[i + 1].w / 2} y2={y} p={p} color={C.acc2} />; })}
      {f > 70 && <><circle cx={px} cy={y} r={16} fill={C.acc2} opacity={0.18} /><circle cx={px} cy={y} r={7} fill="#fff" /></>}
    </svg>
    {nodes.map((n, i) => (<Card key={i} x={n.x} y={y} w={n.w} h={n.h} color={n.c} delay={8 + i * 14}>
      <div style={{ padding: '12px 16px' }}><Kind color={n.c}>{n.kind}</Kind><div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{n.label}</div></div>
      {n.thumb && <div style={{ position: 'absolute', left: 12, right: 12, bottom: 10, height: 26, borderRadius: 8, overflow: 'hidden', background: '#0c1020' }}>
        <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(90deg, ${C.acc}, ${C.teal}, ${C.pink}, ${C.acc})`, backgroundSize: '300% 100%', backgroundPositionX: `${-f * 3}px`, opacity: 0.85 }} /></div>}
    </Card>))}
    <div style={{ position: 'absolute', left: 110, top: 440, right: 110, display: 'flex', justifyContent: 'space-between', opacity: prog(f, 56, 76) }}>
      {['Start', 'Videos', 'Transitions', 'Finish'].map((t, i) => <div key={t} style={{ fontSize: 15, color: C.mut, fontWeight: 600, transform: `translateY(${Math.sin(f * 0.08 + i) * 3}px)` }}>↑ {t}</div>)}
    </div>
    <Caption n="1" title="Compose" text="Chain nodes from Start to Finish. The order of the chain is your timeline." />
  </AbsoluteFill>);
};

// ---------------------------------------------------------------------------------------------------------- 2 attach
const Attach = () => {
  const f = useCurrentFrame(); const cx = 640, cy = 300;
  const items = [
    { x: 290, y: 150, icon: 'edit', label: 'Prompt', c: C.acc, from: [-260, -160] }, { x: 990, y: 150, icon: 'clipboard', label: 'Context', c: C.amber, from: [260, -160] },
    { x: 200, y: 330, icon: 'music', label: 'Music', c: C.teal, from: [-300, 20], eq: true }, { x: 1080, y: 330, icon: 'spark', label: 'Skill', c: C.pink, from: [300, 20] },
    { x: 400, y: 505, icon: 'volume', label: 'Sound pack', c: C.blue, from: [-200, 220] }, { x: 880, y: 505, icon: 'palette', label: 'Brand', c: C.green, from: [200, 220] },
  ];
  return (<AbsoluteFill>
    <svg width={1280} height={720} style={{ position: 'absolute', inset: 0 }}>
      {items.map((it, i) => <Line key={i} x1={it.x} y1={it.y} x2={cx} y2={cy} color={it.c} p={prog(f, 26 + i * 8, 50 + i * 8)} dash flow={f * 1.4} />)}
    </svg>
    <Card x={cx} y={cy} w={280} h={150} color={C.acc} delay={2}>
      <div style={{ padding: '14px 18px' }}><Kind color={C.acc}>Video</Kind><div style={{ fontSize: 26, fontWeight: 750, marginTop: 4 }}>Video Node</div></div>
      <div style={{ position: 'absolute', left: 16, right: 16, bottom: 14, height: 38, borderRadius: 10, background: `linear-gradient(90deg, ${C.acc}, ${C.pink}, ${C.teal}, ${C.acc})`, backgroundSize: '300% 100%', backgroundPositionX: -f * 4 }} />
    </Card>
    {items.map((it, i) => (<Card key={i} x={it.x} y={it.y} w={216} h={72} color={it.c} delay={16 + i * 8} from={it.from}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, height: '100%', padding: '0 16px' }}>
        <div style={{ width: 38, height: 38, borderRadius: 11, display: 'grid', placeItems: 'center', fontSize: 20, background: `${it.c}26`, border: `1px solid ${it.c}66` }}><Icon name={it.icon} size={20} style={{ margin: 0 }} /></div>
        <div style={{ fontSize: 19, fontWeight: 700 }}>{it.label}</div>
        {it.eq && <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'flex-end', gap: 3, height: 26 }}>{[0, 1, 2, 3, 4].map((b) => <div key={b} style={{ width: 4, borderRadius: 2, background: it.c, height: 6 + 18 * Math.abs(Math.sin(f * 0.22 + b * 1.3)) }} />)}</div>}
      </div></Card>))}
    <Caption n="2" title="Attach" text="Prompts, context, music, skills, sound packs and brand: attach what a node needs, share what every node needs on Start." color={C.teal} />
  </AbsoluteFill>);
};

// ---------------------------------------------------------------------------------------------------------- 3 agents
const Agents = () => {
  const f = useCurrentFrame();
  const agent = (y, name, desc, start, end, color, delay) => {
    const p = prog(f, start, end, Easing.inOut(Easing.quad)); const done = p >= 1;
    return (<Card x={300} y={y} w={470} h={118} color={color} delay={delay}>
      <div style={{ padding: '14px 18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Kind color={color}>Agent</Kind><div style={{ marginLeft: 'auto', fontSize: 13, color: done ? C.green : C.mut, fontWeight: 700 }}>{done ? <><Icon name="check" /> done</> : p > 0 ? `${Math.round(p * 100)}%` : 'waiting'}</div></div>
        <div style={{ fontSize: 22, fontWeight: 750, marginTop: 2 }}>{name}</div><div style={{ fontSize: 14, color: C.mut, marginTop: 1 }}>{desc}</div>
        <div style={{ marginTop: 10, height: 8, borderRadius: 6, background: '#ffffff12', overflow: 'hidden' }}><div style={{ width: `${p * 100}%`, height: '100%', background: `linear-gradient(90deg, ${color}, ${C.acc2})`, borderRadius: 6, boxShadow: `0 0 14px ${color}` }} /></div>
      </div></Card>);
  };
  const reveal = pop(f, 22, { damping: 16, stiffness: 100 }); const filled = prog(f, 104, 128);
  const bars = [0.55, 0.9, 0.4, 0.75, 0.62];
  return (<AbsoluteFill>
    {agent(190, 'Visual Design Agent', 'Imagines how the video flows', 14, 62, C.acc, 4)}
    {agent(340, 'Remotion Agent', 'Writes the scene as React code', 60, 112, C.teal, 12)}
    <svg width={1280} height={720} style={{ position: 'absolute', inset: 0 }}>
      <Line x1={300} y1={250} x2={300} y2={282} color={C.acc2} p={prog(f, 40, 60)} />
      <Line x1={540} y1={340} x2={705} y2={290} color={C.teal} p={prog(f, 100, 120)} dash flow={f * 2} />
    </svg>
    <div style={{ position: 'absolute', left: 80, top: 440, width: 440, opacity: prog(f, 70, 95) }}>
      {['export const Scene = () => {', '  const f = useCurrentFrame();', '  return <Title spring={f} />;'].map((t, i) => <div key={i} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 15, color: '#7f8fd0', opacity: prog(f, 74 + i * 8, 90 + i * 8), whiteSpace: 'pre' }}>{t}</div>)}
    </div>
    {/* live preview */}
    <div style={{ position: 'absolute', left: 710, top: 130, width: 500, transform: `scale(${0.85 + 0.15 * reveal})`, opacity: Math.min(1, reveal * 1.4), transformOrigin: 'left center' }}>
      <div style={{ borderRadius: 18, overflow: 'hidden', border: `1.5px solid ${C.acc}88`, background: '#0b0f1c', boxShadow: `0 24px 60px #000c, 0 0 ${40 * reveal}px #7c5cff40` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: '#12172a' }}><div style={{ width: 9, height: 9, borderRadius: 5, background: C.green }} /><div style={{ fontSize: 13, color: C.mut, fontWeight: 700 }}>Live preview · instant, no render</div></div>
        <div style={{ position: 'relative', height: 281, background: 'radial-gradient(circle at 30% 25%, #2b2f6e, #0e1226 70%)', overflow: 'hidden' }}>
          <div style={{ position: 'absolute', inset: 0, opacity: 1 - filled, background: 'linear-gradient(110deg, #0e1226 30%, #1e2450 50%, #0e1226 70%)', backgroundSize: '250% 100%', backgroundPositionX: `${-f * 6}px` }} />
          <svg width={500} height={281} style={{ position: 'absolute', inset: 0, opacity: filled, transform: `scale(${0.96 + 0.04 * filled})`, transformOrigin: 'center' }}>
            <circle cx={140} cy={140} r={62} fill="none" stroke={C.acc2} strokeWidth={9} strokeLinecap="round" strokeDasharray={390} strokeDashoffset={390 * (1 - ((f * 0.011) % 1))} transform="rotate(-90 140 140)" opacity={0.95} />
            <circle cx={140} cy={140} r={36} fill={C.pink} opacity={0.85} transform={`scale(${1 + 0.06 * Math.sin(f * 0.15)})`} style={{ transformOrigin: '140px 140px' }} />
            {bars.map((b, i) => { const h = 150 * b * (0.55 + 0.45 * Math.abs(Math.sin(f * 0.07 + i))); return <rect key={i} x={270 + i * 42} y={230 - h} width={28} height={h} rx={7} fill={[C.teal, C.blue, C.acc2, C.pink, C.amber][i]} opacity={0.92} />; })}
          </svg>
          <div style={{ position: 'absolute', left: 24, bottom: 18, fontSize: 26, fontWeight: 800, color: '#fff', letterSpacing: -0.5 }}>{'Your idea, in motion'.slice(0, Math.max(0, Math.floor((f - 112) * 0.7)))}<span style={{ opacity: f % 20 < 10 ? 1 : 0 }}>▍</span></div>
        </div>
        <div style={{ padding: '10px 14px', background: '#12172a', display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ fontSize: 15, color: '#fff' }}><Icon name="play" /></div>
          <div style={{ flex: 1, height: 5, borderRadius: 4, background: '#ffffff18', position: 'relative' }}><div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${((f * 0.6) % 100)}%`, background: C.acc2, borderRadius: 4 }} /></div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 18 }}>{Array.from({ length: 14 }, (_, i) => <div key={i} style={{ width: 3, borderRadius: 2, background: C.acc2, height: 4 + 14 * Math.abs(Math.sin(f * 0.2 + i * 0.9)) }} />)}</div>
        </div>
      </div>
    </div>
    <Caption n="3" title="Agents" text="A design agent plans the scene, a Remotion agent writes it. You see the result live, instantly." color={C.acc2} />
  </AbsoluteFill>);
};

// --------------------------------------------------------------------------------------------------------- 4 toolbox
const Tool = ({ i, name, icon, color, children, f }) => (<Card x={180 + i * 306} y={300} w={266} h={330} color={color} delay={4 + i * 9}>
  <div style={{ padding: '16px 18px', height: '100%', display: 'flex', flexDirection: 'column' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><div style={{ width: 40, height: 40, borderRadius: 12, display: 'grid', placeItems: 'center', fontSize: 21, background: `${color}26`, border: `1px solid ${color}66` }}><Icon name={icon} size={21} style={{ margin: 0 }} /></div><div><Kind color={color}>ToolBox</Kind><div style={{ fontSize: 21, fontWeight: 750, marginTop: -1 }}>{name}</div></div></div>
    <div style={{ flex: 1, marginTop: 16, position: 'relative' }}>{children}</div>
  </div></Card>);
const Toolbox = () => {
  const f = useCurrentFrame();
  const words = ['Hello', 'and', 'welcome', 'to', 'SceneClaw']; const active = Math.floor(Math.max(0, f - 30) / 9) % (words.length + 2);
  const cut = prog(f, 56, 82, Easing.inOut(Easing.cubic)); const segs = [{ w: 56, c: C.acc }, { w: 30, c: C.pink, cut: true }, { w: 44, c: C.acc }, { w: 24, c: C.pink, cut: true }, { w: 58, c: C.acc }];
  const ang = f * 0.09;
  return (<AbsoluteFill>
    <Tool i={0} name="VoiceBox" icon="volume" color={C.teal} f={f}>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 3 }}>{Array.from({ length: 19 }, (_, b) => <div key={b} style={{ width: 6, borderRadius: 3, background: `linear-gradient(${C.teal}, ${C.blue})`, height: 14 + 110 * Math.abs(Math.sin(f * 0.13 + b * 0.8) * Math.cos(f * 0.05 + b * 0.3)) }} />)}</div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, fontSize: 13, color: C.mut }}>Script → speech → media</div>
    </Tool>
    <Tool i={1} name="Transcribe" icon="transcript" color={C.blue} f={f}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 8px', alignContent: 'flex-start' }}>{words.map((w, i) => <div key={w} style={{ padding: '5px 10px', borderRadius: 9, fontSize: 17, fontWeight: 650, background: active === i ? `${C.blue}` : '#ffffff0e', color: active === i ? '#06101f' : '#cfd6ee', transform: `scale(${active === i ? 1.08 : 1})`, boxShadow: active === i ? `0 0 18px ${C.blue}` : 'none' }}>{w}</div>)}</div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, fontSize: 13, color: C.mut }}>Every word gets its own timing</div>
    </Tool>
    <Tool i={2} name="Autocut" icon="scissors" color={C.pink} f={f}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 30, display: 'flex', gap: 4, alignItems: 'center' }}>{segs.map((s, i) => <div key={i} style={{ width: s.cut ? s.w * (1 - cut) : s.w, opacity: s.cut ? 1 - cut * 0.6 : 1, height: 34, borderRadius: 8, background: s.c, display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 800, color: '#fff', overflow: 'hidden' }}>{s.cut ? (i === 1 ? 'uh' : 'um') : ''}</div>)}</div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 86, fontSize: 28, transform: `translateX(${lerp(40, 170, cut)}px) rotate(${Math.sin(f * 0.4) * 8}deg)`, opacity: prog(f, 40, 56) * (1 - prog(f, 90, 104) * 0.8) }}><Icon name="scissors" /></div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, fontSize: 13, color: C.mut }}>Fillers removed, you approve first</div>
    </Tool>
    <Tool i={3} name="Research" icon="search" color={C.amber} f={f}>
      <svg width={226} height={190} style={{ position: 'absolute', left: 0, top: -4 }}>
        <circle cx={113} cy={80} r={48} fill="none" stroke={`${C.amber}55`} strokeWidth={2} strokeDasharray="4 7" />
        <g transform={`translate(${113 + Math.cos(ang) * 48} ${80 + Math.sin(ang) * 48})`}><circle r={17} fill="none" stroke={C.amber} strokeWidth={5} /><line x1={12} y1={12} x2={26} y2={26} stroke={C.amber} strokeWidth={5} strokeLinecap="round" /></g>
        {[0, 1, 2].map((i) => <rect key={i} x={20} y={150 + i * 0} width={0} height={0} />)}
      </svg>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 150 }}>{[0.9, 0.7, 0.55].map((w, i) => <div key={i} style={{ height: 8, borderRadius: 5, marginBottom: 8, width: `${w * 100 * prog(f, 40 + i * 12, 64 + i * 12)}%`, background: `linear-gradient(90deg, ${C.amber}, ${C.amber}55)` }} />)}</div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, fontSize: 13, color: C.mut }}>Web notes → a Context node</div>
    </Tool>
    <Caption n="4" title="ToolBox" text="Independent tools with inputs and outputs: speak, transcribe, cut and research." color={C.amber} />
  </AbsoluteFill>);
};

// ---------------------------------------------------------------------------------------------------------- 5 render
const Finale = () => {
  const f = useCurrentFrame();
  const press = interpolate(f, [16, 22, 30], [1, 0.93, 1], clamp); const btnGone = prog(f, 28, 38);
  const p = prog(f, 36, 74, Easing.inOut(Easing.cubic)); const done = p >= 1; const check = prog(f, 74, 88); const R = 74; const circ = 2 * Math.PI * R;
  const t = prog(f, 78, 100);
  return (<AbsoluteFill style={{ alignItems: 'center' }}>
    <div style={{ position: 'absolute', top: 150, width: 300, height: 220, display: 'grid', placeItems: 'center' }}>
      <div style={{ position: 'absolute', transform: `scale(${press * (1 - btnGone * 0.4) * (0.9 + 0.1 * prog(f, 9, 19))})`, opacity: (1 - btnGone) * prog(f, 9, 19), padding: '20px 46px', borderRadius: 999, fontSize: 28, fontWeight: 800, color: '#fff', background: `linear-gradient(180deg, #8b6eff, #6e4cf0)`, boxShadow: '0 18px 44px #6e4cf088, 0 0 0 1px #ffffff22 inset' }}><Icon name="play" /> Render</div>
      {f > 20 && f < 50 && <div style={{ position: 'absolute', width: 150, height: 150, borderRadius: '50%', border: `3px solid ${C.acc2}`, transform: `scale(${0.4 + prog(f, 20, 50) * 2})`, opacity: 1 - prog(f, 20, 50) }} />}
      <svg width={200} height={200} style={{ position: 'absolute', opacity: btnGone }}>
        <circle cx={100} cy={100} r={R} fill="none" stroke="#ffffff14" strokeWidth={10} />
        <circle cx={100} cy={100} r={R} fill="none" stroke={done ? C.green : C.acc2} strokeWidth={10} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - p)} transform="rotate(-90 100 100)" style={{ filter: `drop-shadow(0 0 10px ${done ? C.green : C.acc2})` }} />
        {done ? <path d="M70 102 L92 124 L132 80" fill="none" stroke={C.green} strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={120} strokeDashoffset={120 * (1 - check)} /> : <text x={100} y={112} textAnchor="middle" fontSize={34} fontWeight={800} fill="#fff" fontFamily={FONT}>{Math.round(p * 100)}%</text>}
      </svg>
    </div>
    <div style={{ position: 'absolute', top: 400, textAlign: 'center', width: '100%', opacity: t, transform: `translateY(${(1 - t) * 20}px)` }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 16 }}><Logo size={64} style={{ borderRadius: 16, boxShadow: '0 0 30px #7c5cff88' }} /><div style={{ fontSize: 56, fontWeight: 800, letterSpacing: -1.5, color: '#fff' }}>SceneClaw <span style={{ background: `linear-gradient(90deg, ${C.acc2}, ${C.acc})`, WebkitBackgroundClip: 'text', color: 'transparent' }}>Studio</span></div></div>
      <div style={{ marginTop: 12, fontSize: 22, color: '#c9cfe6' }}>One MP4, straight from your node chain.</div>
      <div style={{ marginTop: 18, fontSize: 16, color: C.mut, opacity: prog(f, 92, 112) }}>Agents powered by Claude Code today · open to more</div>
    </div>
    <Caption n="5" title="Render" text="Preview live while you work. Render the whole timeline to an MP4 when you are happy." color={C.pink} />
  </AbsoluteFill>);
};

export default function StudioFilm() {
  return (<AbsoluteFill style={{ background: C.bg, fontFamily: FONT }}>
    <Backdrop />
    <Scene from={0} dur={112}><Intro /></Scene>
    <Scene from={105} dur={147}><Compose /></Scene>
    <Scene from={245} dur={127}><Attach /></Scene>
    <Scene from={365} dur={147}><Agents /></Scene>
    <Scene from={505} dur={127}><Toolbox /></Scene>
    <Scene from={625} dur={95}><Finale /></Scene>
  </AbsoluteFill>);
}
