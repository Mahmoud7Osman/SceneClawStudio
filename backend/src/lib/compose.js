// Turns the node graph into a Remotion timeline. Platform-owned files (Root/Main/manifest) are regenerated
// on every compose; agents only ever write src/scenes/<nodeId>.tsx.
//
// Node types: "video" (a window of a source video, optionally with an agent-written overlay scene)
//             "transition" (sits between two video nodes: preset style + optional agent-written overlay)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { config } from '../config.js';
import { ensureDir } from './fsx.js';
import { sfxAvailable, sfxPacks, sfxFile, providerRoot, packFor, normPack } from './sfx.js';
import { projectDir } from './storage.js';
import { isTransition, isTerminal, isMain, isTool, isAttachment, mainNodes, mainEdges, attachmentsOf, effective, refPath, nodeTitle, PARENTS, ATTACH_LABEL } from './graph.js';
export { isTransition, isTerminal };

// The timeline must be ONE chain: Start → … → Finish, containing every node and at least one video node.
// Returns a list of human-readable problems (empty = valid). Full-video generation is refused otherwise.
export function validateChain(project) {
  const nodes = mainNodes(project); const edges = mainEdges(project); const title = (n) => `"${nodeTitle(n)}"`;
  const starts = nodes.filter((n) => n.type === 'start'); const fins = nodes.filter((n) => n.type === 'finish');
  const problems = [];
  if (!starts.length) problems.push('Add a Start node at the beginning of the timeline.');
  if (starts.length > 1) problems.push('Only one Start node is allowed.');
  if (!fins.length) problems.push('Add a Finish node at the end of the timeline.');
  if (fins.length > 1) problems.push('Only one Finish node is allowed.');
  if (problems.length) return problems;
  const [start] = starts; const [finish] = fins;
  if (edges.some((e) => e.target === start.id)) problems.push('Nothing may connect into the Start node.');
  if (edges.some((e) => e.source === finish.id)) problems.push('Nothing may connect out of the Finish node.');
  const out = new Map(); for (const e of edges) out.set(e.source, [...(out.get(e.source) || []), e.target]);
  const seen = new Set(); let cur = start.id;
  while (cur && !seen.has(cur)) {
    seen.add(cur); if (cur === finish.id) break;
    const next = out.get(cur) || [];
    if (next.length > 1) { problems.push(`${title(nodes.find((n) => n.id === cur))} branches into ${next.length} nodes — the timeline must be a single line.`); break; }
    cur = next[0];
  }
  if (!seen.has(finish.id)) problems.push('The chain from Start does not reach Finish — connect every node in one line from Start to Finish.');
  const loose = nodes.filter((n) => !seen.has(n.id) && !isTerminal(n) && !n.data?.madeBy); // chains made by a ToolBox node (PowerPoint) may wait beside the timeline // an unreached Finish is reported above
  if (loose.length) problems.push(`Not connected between Start and Finish: ${loose.map(title).join(', ')}.`);
  if (!nodes.some((n) => seen.has(n.id) && !isTerminal(n) && !isTransition(n))) problems.push('Add at least one video node between Start and Finish.');
  return problems;
}
// Does this node need agent work, or is it fine as plain source video / preset transition?
// Also decides whether an existing scene file is used: clearing a node's prompt removes its overlay.
export const needsGeneration = (project, n) => {
  if (isTerminal(n) || n.data?.clipId) return false; // SceneFlow clips never invoke agents
  const eff = effective(project, n);
  // A prompt attached to Start is shared with every VIDEO node (README: "attached to Start reach every node"), so it
  // counts here; preset transitions stay plain unless custom or given their own prompt.
  return isTransition(n) ? n.data?.style === 'custom' || !!eff.prompt : !!(eff.prompt || eff.shared?.prompt);
};

// Attachment nodes that do nothing (not connected to a legal parent): reported, never fatal.
export function attachmentWarnings(project) {
  const out = [];
  for (const a of project.nodes.filter(isAttachment)) {
    const e = project.edges.find((x) => x.source === a.id); const parent = e && project.nodes.find((n) => n.id === e.target && (isMain(n) || isTool(n)));
    if (!parent) out.push(`${ATTACH_LABEL[a.type]} node isn't connected to a video or transition node — ignored.`);
    else if (!PARENTS[a.type].includes(parent.type === 'scene' ? 'video' : parent.type)) out.push(`${ATTACH_LABEL[a.type]} can't be attached to a ${parent.type} node — ignored.`);
  }
  return out;
}

// Syntax-check an agent-written scene with the esbuild that ships with Remotion (in core/).
// One broken scene must not break the whole render.
let esbuild;
try { esbuild = createRequire(path.join(config.coreDir, 'node_modules', 'x.js'))('esbuild'); } catch { esbuild = null; }
export const getEsbuild = () => esbuild;
export function checkScene(file) {
  if (!fs.existsSync(file)) return 'file was not written';
  const code = fs.readFileSync(file, 'utf8');
  if (!/export\s+default\b/.test(code)) return 'no default export (expected `export default function Scene()`)';
  if (sfxAvailable()) for (const m of code.matchAll(/sfx\/[\w/-]+\.(?:mp3|ogg)/g)) if (!sfxFile(m[0])) return `unknown sound effect "${m[0]}" — use only the exact paths from the sound-effects list in the prompt (sfx/<provider>/<pack>/<cue>.mp3)`;
  if (!esbuild) return null;
  try { esbuild.transformSync(code, { loader: 'tsx', jsx: 'automatic' }); return null; }
  catch (e) { return e.errors?.map((x) => `${x.text}${x.location ? ` (line ${x.location.line})` : ''}`).join('; ') || e.message; }
}
export const isAudioName = (f) => /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i.test(String(f || ''));
const DEFAULT_SEC = 5;
const probeCache = new Map();
const audioCache = new Map();
export function probeAudio(file) { // duration in seconds (null if unknown)
  let key = file; try { key += ':' + fs.statSync(file).mtimeMs; } catch { /* missing */ }
  if (audioCache.has(key)) return audioCache.get(key);
  let d = null;
  try { d = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })) || null; } catch { /* unknown */ }
  audioCache.set(key, d); return d;
}
export function probe(file) {
  let key = file; try { key += ':' + fs.statSync(file).mtimeMs; } catch { /* missing */ }
  if (probeCache.has(key)) return probeCache.get(key);
  let r = { fps: 30, width: 1920, height: 1080, duration: null };
  try {
    const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate:format=duration', '-of', 'json', file], { encoding: 'utf8' }));
    const s = j.streams?.[0]; const duration = Number(j.format?.duration) || null;
    if (s && !isAudioName(file)) { const [a, b] = s.r_frame_rate.split('/').map(Number); r = { fps: Math.round(a / (b || 1)) || 30, width: s.width, height: s.height, duration }; }
    else r = { ...r, duration }; // audio-only (or cover-art mp3): keep default frame size
  } catch { /* ffprobe missing: defaults */ }
  probeCache.set(key, r); return r;
}

// A still of one video frame, cached under <project>/cache/frames (served as staticFile('cache/frames/…')).
// Used for the frozen first/last frames around a transition: an <Img> instead of extra <video> elements, which in the
// browser each held a streaming connection open and exhausted the per-host connection limit.
const frameCache = new Map();
function stillFrame(dir, videoFile, sec, atEnd) {
  const abs = path.join(dir, 'videos', videoFile);
  let mtime = 0; try { mtime = fs.statSync(abs).mtimeMs; } catch { return null; }
  const key = crypto.createHash('sha1').update(`${videoFile}|${mtime}|${sec.toFixed(3)}|${atEnd}`).digest('hex').slice(0, 16);
  const rel = `cache/frames/${key}.jpg`; const out = path.join(dir, rel);
  if (frameCache.has(out)) return frameCache.get(out);
  let ok = fs.existsSync(out);
  if (!ok) {
    ensureDir(path.dirname(out));
    const grab = (seek) => { try { execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...seek, '-i', abs, '-frames:v', '1', '-q:v', '2', '-update', '1', out]); } catch { /* try next */ } return fs.existsSync(out) && fs.statSync(out).size > 0; };
    ok = grab(['-ss', String(Math.max(0, sec))]) || (atEnd && grab(['-sseof', '-0.3']));
  }
  const r = ok ? rel : null; frameCache.set(out, r); return r;
}

// Topological order following edges; ties broken by canvas position (left→right).
export function orderNodes(project) {
  const nodes = mainNodes(project); const edges = mainEdges(project);
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) if (indeg.has(e.target) && indeg.has(e.source)) indeg.set(e.target, indeg.get(e.target) + 1);
  const out = []; const rest = [...nodes];
  while (rest.length) {
    const ready = rest.filter((n) => indeg.get(n.id) === 0).sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);
    const next = ready[0] || rest.sort((a, b) => a.position.x - b.position.x)[0]; // cycle: fall back to x order
    rest.splice(rest.indexOf(next), 1); out.push(next);
    for (const e of edges) if (e.source === next.id && indeg.has(e.target)) indeg.set(e.target, indeg.get(e.target) - 1);
  }
  return out;
}

// Frame format chosen on the Start node: aspect ratio + size of the short side. No ratio = follow the source video.
const RATIOS = { '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1], '4:3': [4, 3], '4:5': [4, 5], '21:9': [21, 9] };
export function frameFromStart(project) {
  const d = project.nodes?.find((n) => n.type === 'start')?.data; const r = RATIOS[d?.ratio]; if (!r) return null;
  const short = [720, 1080, 1440, 2160].includes(+d.size) ? +d.size : 1080; const [a, b] = r; const even = (v) => Math.round(v / 2) * 2;
  return a >= b ? { width: even(short * a / b), height: short } : { width: short, height: even(short * b / a) };
}
// Project render settings (null = follow the first source video). The Start node's format wins over the legacy Settings → Render resolution.
export const renderSettings = (project) => ({ width: null, height: null, fps: null, crf: 18, concurrency: null, ...(project.settings?.render || {}), ...(frameFromStart(project) || {}) });

export function planTimeline(project) {
  const dir = projectDir(project.id);
  // With a Start node, only what is reachable from Start belongs to the video (loose nodes are ignored).
  let ordered = orderNodes(project);
  const start = project.nodes.find((n) => n.type === 'start'); const medges = mainEdges(project);
  if (start) {
    const chain = []; const seen = new Set(); let cur = start.id;
    while (cur && !seen.has(cur)) { seen.add(cur); const n = project.nodes.find((x) => x.id === cur); if (n) chain.push(n); cur = medges.find((e) => e.source === cur)?.target; }
    ordered = chain;
  }
  ordered = ordered.filter((n) => !isTerminal(n));
  const first = ordered.filter((n) => !isTransition(n)).map((n) => n.data?.videoFile).find((f) => f && !isAudioName(f));
  const src = first ? probe(path.join(dir, 'videos', first)) : { fps: 30, width: 1920, height: 1080 };
  const rs = renderSettings(project);
  const fps = rs.fps || src.fps; const width = rs.width || src.width; const height = rs.height || src.height;
  const warnings = attachmentWarnings(project);
  const sceneFor = (n) => {
    const f = path.join(dir, 'src/scenes', `${n.id}.tsx`);
    if (!(n.data?.clipId || needsGeneration(project, n)) || !fs.existsSync(f)) return false;
    const err = checkScene(f);
    if (err) { warnings.push(`Scene for "${nodeTitle(n)}" skipped (does not compile: ${err}). Suggest a change or re-run the Remotion Agent on it.`); return false; }
    return true;
  };

  // 1) clips with durations
  const items = [];
  for (const n of ordered) {
    const d = n.data || {};
    if (isTransition(n)) { items.push({ kind: 'transition', id: n.id, title: nodeTitle(n), style: d.style || 'fade', direction: d.direction || 'from-right', want: Math.max(1, Math.round((d.durationSec ?? 1) * fps)), hasScene: sceneFor(n) }); continue; }
    let startSec = 0, sec = d.durationSec > 0 ? +d.durationSec : d.clipId && d.clipDuration ? d.clipDuration : DEFAULT_SEC; // no media: the node's own Duration field wins, then a clip's own length
    if (d.videoFile) {
      const total = d.duration || probe(path.join(dir, 'videos', d.videoFile)).duration || DEFAULT_SEC;
      startSec = d.in ?? 0; sec = (d.out ?? total) - startSec;
    }
    const eff = effective(project, n); const hasScene = sceneFor(n);
    if (!hasScene && !(d.videoFile && !isAudioName(d.videoFile))) warnings.push(`"${nodeTitle(n)}" has no video picture${d.videoFile ? ' (audio file)' : ''} and no generated scene, so the preview shows a black frame. ${needsGeneration(project, n) ? 'Run Generate Preview to create its scene.' : 'Add a Prompt (on this node or on Start) and generate a scene, or choose a video file.'}`);
    items.push({ kind: 'clip', id: n.id, title: nodeTitle(n), duration: Math.max(1, Math.round(sec * fps)), video: d.videoFile && !isAudioName(d.videoFile) ? `videos/${d.videoFile}` : null, audio: d.videoFile && isAudioName(d.videoFile) ? `videos/${d.videoFile}` : null,
      startFrom: Math.round(startSec * fps), volume: d.videoVolume ?? 1, sfx: eff.sfx, music: eff.music, hasScene });
  }
  // 2) a transition is valid only between two clips; otherwise it is ignored (and reported)
  const seq = [];
  items.forEach((it, i) => {
    if (it.kind === 'clip') return seq.push(it);
    const prev = seq[seq.length - 1]; const next = items[i + 1];
    if (prev?.kind !== 'clip' || next?.kind !== 'clip') { warnings.push(`Transition "${it.title || it.id}" ignored: it must sit between two video nodes.`); return; }
    const d = it.style === 'cut' ? 0 : Math.max(1, it.want);
    seq.push({ ...it, duration: d });
  });
  // 3) absolute positions. Transitions are VISUAL ONLY: they never overlap the clips' real content (so speech never
  //    collides). Each clip's sequence is padded with frozen frames — `lead` (its first frame) before and `tail`
  //    (its last frame) after — and the transition blends those frozen pads. A transition adds its length to the video.
  //    it.from / it.duration = the clip's real content window (where its audio plays).
  let cursor = 0;
  seq.forEach((it, i) => {
    if (it.kind === 'transition') { it.from = cursor; cursor += it.duration; return; }
    it.lead = seq[i - 1]?.kind === 'transition' ? seq[i - 1].duration : 0;
    it.tail = seq[i + 1]?.kind === 'transition' ? seq[i + 1].duration : 0;
    it.from = cursor; cursor += it.duration;
    if (it.video) {
      const file = it.video.slice('videos/'.length);
      if (it.lead) it.leadImg = stillFrame(dir, file, it.startFrom / fps, false);
      if (it.tail) it.tailImg = stillFrame(dir, file, (it.startFrom + it.duration - 1) / fps, true);
    }
  });
  const clips = seq.filter((s) => s.kind === 'clip');
  const durationInFrames = Math.max(1, ...clips.map((s) => s.from + s.duration));

  // 4) audio from attached nodes: background music (ducked under the source audio) and sound effects,
  //    each with fade in / fade out ("audio transitions"). Missing files are reported and skipped.
  const audioFile = (ref, what) => {
    const abs = ref && refPath(dir, ref);
    if (!abs || !fs.existsSync(abs)) { warnings.push(`${what}: file "${ref}" not found — skipped.`); return null; }
    return abs;
  };
  const fr = (sec) => Math.max(0, Math.round((+sec || 0) * fps));
  const music = []; const sfx = [];
  for (const c of clips) {
    for (const m of c.music) {
      if (!audioFile(m.file, 'Background Music')) continue;
      const from = c.from + fr(m.delaySec);
      const duration = m.span === 'node' ? Math.max(1, c.duration - fr(m.delaySec)) : Math.max(1, durationInFrames - from);
      music.push({ src: m.file, from, duration, volume: m.volume ?? 0.3, duck: m.duck ?? 0.35, loop: m.loop !== false, fadeIn: fr(m.fadeInSec), fadeOut: fr(m.fadeOutSec) });
    }
    for (const x of c.sfx) {
      const abs = audioFile(x.file, 'Sound Effect'); if (!abs) continue;
      const len = probeAudio(abs); const from = c.from + fr(x.atSec);
      sfx.push({ src: x.file, from, duration: Math.max(1, len ? Math.round(len * fps) : durationInFrames - from), volume: x.volume ?? 1, fadeIn: fr(x.fadeInSec), fadeOut: fr(x.fadeOutSec) });
    }
  }
  const voice = clips.filter((c) => (c.video || c.audio) && c.volume > 0).map((c) => [c.from, c.from + c.duration]);
  return { fps, width, height, durationInFrames, items: seq, audio: { music, sfx, voice }, warnings };
}

// Frame range [from, to] (inclusive) to preview one node.
export function nodeRange(plan, nodeId) {
  const it = plan.items.find((i) => i.id === nodeId);
  if (!it) return null;
  if (it.kind === 'clip') return [it.from, it.from + it.duration - 1];
  const pad = plan.fps; // one second of context on each side of a transition
  return [Math.max(0, it.from - pad), Math.min(plan.durationInFrames - 1, it.from + it.duration + pad - 1)];
}

// The platform-owned composition. Video nodes -> TransitionSeries.Sequence, transition nodes -> Transition,
// agent scenes overlaid, then the audio layer (ducked music + per-node SFX).
const MAIN = `import React from 'react';
import { AbsoluteFill, Audio, Freeze, Img, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from 'remotion';
import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import { flip } from '@remotion/transitions/flip';
import { clockWipe } from '@remotion/transitions/clock-wipe';
import { manifest, scenes } from './generated/manifest';

// GENERATED by SceneFlow. Video nodes -> TransitionSeries.Sequence, transition nodes -> TransitionSeries.Transition.
// Agent-written overlays (src/scenes/<nodeId>.tsx) render inside their video node, or above the transition window.
class Safe extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error('[SceneFlow] scene crashed, rendering without it:', e); }
  render() { return this.state.failed ? null : this.props.children; }
}

// Frozen pad around a transition: shows a still of the clip's first (lead) or last (tail) frame — an <Img>, never a second
// <video> — plus the clip's scene frozen at that frame. IMPORTANT: this renders inside the clip's full-length
// TransitionSeries.Sequence, NOT in a short pad <Sequence>: Remotion clamps a nested Sequence to its parent's remaining
// length, which would make the scene see a tiny durationInFrames (and crash on e.g. interpolate(f, [294, durationInFrames])).
const Pad: React.FC<{ it: any; Scene?: React.ComponentType }> = ({ it, Scene }) => {
  const f = useCurrentFrame(); const lead = it.lead || 0;
  const head = f < lead; const tailing = f >= lead + it.duration;
  if (!head && !tailing) return null;
  const img = head ? it.leadImg : it.tailImg;
  return (<>
    {img && <Img src={staticFile(img)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
    {Scene && <Freeze frame={head ? 0 : it.duration - 1}><Sequence durationInFrames={it.duration}><Safe><Scene /></Safe></Sequence></Freeze>}
  </>);
};

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
// linear audio fade in / out (frames) at the edges of a sequence
const audioFade = (f: number, dur: number, fi: number, fo: number) => Math.max(0, Math.min(1, fi > 0 ? f / fi : 1, fo > 0 ? (dur - f) / fo : 1));
// music is ducked while a node's own (voice) audio plays
const inVoice = (f: number) => (manifest.audio.voice as number[][]).some(([a, b]) => f >= a && f < b);

const presentation = (t: any) => {
  switch (t.style) {
    case 'slide': return slide({ direction: t.direction });
    case 'wipe': return wipe({ direction: t.direction });
    case 'flip': return flip();
    case 'clock-wipe': return clockWipe({ width: manifest.width, height: manifest.height });
    default: return fade(); // 'fade' and 'custom'
  }
};

export const Main: React.FC = () => (
  <AbsoluteFill style={{ background: '#000' }}>
    <TransitionSeries>
      {(manifest.items as any[]).map((it) => {
        if (it.kind === 'transition') {
          return it.duration > 0 ? <TransitionSeries.Transition key={it.id} presentation={presentation(it)} timing={linearTiming({ durationInFrames: it.duration })} /> : null;
        }
        const Scene = scenes[it.id]; const lead = it.lead || 0; const tail = it.tail || 0;
        return (
          <TransitionSeries.Sequence key={it.id} durationInFrames={lead + it.duration + tail}>
            {(lead > 0 || tail > 0) && <Pad it={it} Scene={Scene} />}
            <Sequence from={lead} durationInFrames={it.duration}>
              {it.video && <OffthreadVideo src={staticFile(it.video)} startFrom={it.startFrom} volume={it.volume} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
              {it.audio && <Audio src={staticFile(it.audio)} startFrom={it.startFrom} volume={it.volume} />}
              {Scene && <Safe><Scene /></Safe>}
            </Sequence>
          </TransitionSeries.Sequence>
        );
      })}
    </TransitionSeries>
    {(manifest.items as any[]).filter((it) => it.kind === 'transition' && it.duration > 0 && scenes[it.id]).map((it) => {
      const Scene = scenes[it.id];
      return <Sequence key={'o' + it.id} from={it.from} durationInFrames={it.duration}><Safe><Scene /></Safe></Sequence>;
    })}
    {manifest.audio.music.map((m: any, i: number) => (
      <Sequence key={'m' + i} from={m.from} durationInFrames={m.duration}>
        <Audio src={staticFile(m.src)} loop={m.loop} volume={(f) => clamp01(m.volume * audioFade(f, m.duration, m.fadeIn, m.fadeOut) * (inVoice(f + m.from) ? m.duck : 1))} />
      </Sequence>
    ))}
    {manifest.audio.sfx.map((x: any, i: number) => (
      <Sequence key={'s' + i} from={x.from} durationInFrames={x.duration}>
        <Audio src={staticFile(x.src)} volume={(f) => clamp01(x.volume * audioFade(f, x.duration, x.fadeIn, x.fadeOut))} />
      </Sequence>
    ))}
  </AbsoluteFill>
);
`;

// Guard: a name imported by the generated composition must not also be declared in it. (A helper called `fade`
// once shadowed the `fade` transition import: the bundler accepted it and every fade transition then crashed.)
(function assertNoNameCollisions(src) {
  const imported = new Set([...src.matchAll(/^import\s+(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\})?[^;]*from/gm)]
    .flatMap((m) => [m[1], ...(m[2] || '').split(',').map((x) => x.trim().split(/\s+as\s+/).pop())]).filter(Boolean));
  const declared = [...src.matchAll(/^(?:export\s+)?(?:const|let|var|function|class)\s+(\w+)/gm)].map((m) => m[1]);
  const clash = declared.filter((n) => imported.has(n));
  if (clash.length) throw new Error(`compose.js: generated Main.tsx declares ${clash.join(', ')} which it also imports — rename the local helper.`);
})(MAIN);

// Remotion serves public/. Only the sound packs a project actually uses are linked (public/sfx/<provider>/<pack>), so
// renders don't bundle every pack.
function ensureSfxLinks(dir, project) {
  if (!project || !sfxAvailable()) return;
  const known = new Set(sfxPacks().map((p) => p.id));
  const need = new Set();
  const add = (id) => { const n = normPack(id); if (n && known.has(n)) need.add(n); };
  add(project.settings?.sfx?.pack);
  for (const n of project.nodes) { if (n.data?.pack) add(n.data.pack); if (n.data?.file) { const m = /^sfx\/([a-z0-9-]+\/[a-z0-9-]+)\//.exec(n.data.file); if (m) add(m[1]); } }
  add(packFor(project, { sfxPacks: [], shared: { sfxPacks: [] } })); // default
  const scan = (t) => { for (const m of String(t).matchAll(/sfx\/([a-z0-9-]+\/[a-z0-9-]+)\//g)) add(m[1]); };
  const scenes = path.join(dir, 'src/scenes');
  if (fs.existsSync(scenes)) for (const f of fs.readdirSync(scenes)) try { scan(fs.readFileSync(path.join(scenes, f), 'utf8')); } catch { /* ignore */ }
  const base = path.join(dir, 'public', 'sfx');
  for (const f of fs.existsSync(base) ? fs.readdirSync(base) : []) { // drop links to packs no longer used (and the old flat layout)
    const prov = path.join(base, f);
    try {
      if (fs.lstatSync(prov).isSymbolicLink()) { fs.rmSync(prov); continue; }
      for (const p of fs.readdirSync(prov)) { const l = path.join(prov, p); if (fs.lstatSync(l).isSymbolicLink() && !need.has(`${f}/${p}`)) fs.rmSync(l); }
    } catch { /* ignore */ }
  }
  for (const id of need) {
    const [prov, p] = id.split('/'); ensureDir(path.join(base, prov));
    const l = path.join(base, prov, p);
    if (!fs.existsSync(l)) { try { fs.symlinkSync(path.join(providerRoot(prov), p), l, 'dir'); } catch { /* ignore */ } }
  }
}

export function writePlatformFiles(dir, project) {
  const w = (rel, content) => { const f = path.join(dir, rel); ensureDir(path.dirname(f)); fs.writeFileSync(f, content); };
  w('src/index.ts', `import { registerRoot } from 'remotion';\nimport { Root } from './Root';\nregisterRoot(Root);\n`);
  w('src/Root.tsx', `import React from 'react';\nimport { Composition } from 'remotion';\nimport { Main } from './Main';\nimport { manifest } from './generated/manifest';\n\nexport const Root: React.FC = () => (\n  <Composition id="Main" component={Main} durationInFrames={manifest.durationInFrames} fps={manifest.fps} width={manifest.width} height={manifest.height} />\n);\n`);
  w('src/Main.tsx', MAIN);
  w('remotion.config.ts', `import { Config } from '@remotion/cli/config';\nConfig.setPublicDir('public');\n`);
  ensureDir(path.join(dir, 'public'));
  ensureSfxLinks(dir, project);
  ensureDir(path.join(dir, 'cache'));
  const links = { cache: path.join('..', 'cache'), videos: path.join('..', 'videos'), assets: path.join('..', 'assets'), examples: path.join('..', 'examples'), global: config.globalDir };
  for (const [k, target] of Object.entries(links)) {
    const l = path.join(dir, 'public', k);
    if (!fs.existsSync(l)) { try { fs.symlinkSync(target, l, 'dir'); } catch { /* ignore */ } }
  }
}

export function manifestSource(project) {
  const plan = planTimeline(project);
  const withScene = plan.items.filter((c) => c.hasScene);
  const ident = (id) => `Scene_${id.replace(/[^a-zA-Z0-9]/g, '_')}`;
  const manifest = { fps: plan.fps, width: plan.width, height: plan.height, durationInFrames: plan.durationInFrames, audio: plan.audio,
    items: plan.items.map(({ hasScene, want, sfx, music, ...c }) => c) };
  const src = `import React from 'react';
${withScene.map((c) => `import ${ident(c.id)} from '../scenes/${c.id}';`).join('\n')}

export const manifest = ${JSON.stringify(manifest, null, 2)};
export const scenes: Record<string, React.ComponentType> = {
${withScene.map((c) => `  ${JSON.stringify(c.id)}: ${ident(c.id)},`).join('\n')}
};
`;
  return { plan, src };
}

export function compose(project) {
  const dir = projectDir(project.id);
  writePlatformFiles(dir, project);
  const { plan, src } = manifestSource(project);
  ensureDir(path.join(dir, 'src/generated'));
  fs.writeFileSync(path.join(dir, 'src/generated/manifest.ts'), src);
  return plan;
}
