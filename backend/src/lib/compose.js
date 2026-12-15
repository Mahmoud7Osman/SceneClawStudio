// Turns the node graph into a Remotion timeline. Platform-owned files (Root/Main/manifest) are regenerated
// on every compose; agents only ever write src/scenes/<nodeId>.tsx.
//
// Node types: "video" (a window of a source video, optionally with an agent-written overlay scene)
//             "transition" (sits between two video nodes: preset style + optional agent-written overlay)
import { getRenderPrefs } from './renderprefs.js';
import { manimOutput } from './manim.js';
import { projectHasThree, projectHasHf } from './engines.js';
import { ensureHfDirs } from './hyperframes/index.js';
import { HYPERFRAME_TSX } from './hyperframes/HyperFrame.tsx.js';
import { writeThreeFiles } from './threed/index.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { config } from '../config.js';
import { ensureDir } from './fsx.js';
import { sfxAvailable, sfxPacks, sfxFile, providerRoot, packFor, normPack } from './sfx.js';
import { projectDir } from './storage.js';
import { isTransition, isTerminal, isMain, isTool, isAttachment, mainNodes, mainEdges, attachmentsOf, effective, PLAYBACK, refPath, nodeTitle, PARENTS, ATTACH_LABEL, mediaFilterOf, chromaParams } from './graph.js';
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
  const loose = nodes.filter((n) => !seen.has(n.id) && !isTerminal(n) && !n.data?.madeBy); // chains made by a ToolBox node (Presentation Parser) may wait beside the timeline // an unreached Finish is reported above
  if (loose.length) problems.push(`Not connected between Start and Finish: ${loose.map(title).join(', ')}.`);
  if (!nodes.some((n) => seen.has(n.id) && !isTerminal(n) && !isTransition(n))) problems.push('Add at least one video node between Start and Finish.');
  return problems;
}
// Does this node need agent work, or is it fine as plain source video / preset transition?
// Also decides whether an existing scene file is used: clearing a node's prompt removes its overlay.
export const needsGeneration = (project, n) => {
  if (isTerminal(n) || n.data?.clipId) return false; // SceneClaw clips never invoke agents
  const eff = effective(project, n);
  // A prompt attached to Start is shared with every VIDEO node (README: "attached to Start reach every node"), so it
  // counts here; preset transitions stay plain unless custom or given their own prompt.
  return isTransition(n) ? n.data?.style === 'custom' || !!eff.prompt : !!(eff.prompt || eff.shared?.prompt);
};

// Attachment nodes that do nothing (not connected to a legal parent): reported, never fatal.
export function attachmentWarnings(project) {
  const out = [];
  for (const a of project.nodes.filter(isAttachment)) {
    if (a.type === 'template' && a.data?.madeBy) continue;
    if (project.edges.some((x) => x.source === a.id && x.sourceHandle === 'give')) continue; // feeds a tool's input through its give port: in use // a generated template waits, unconnected, until the user attaches it
    const e = project.edges.find((x) => x.source === a.id && !x.sourceHandle); const parent = e && project.nodes.find((n) => n.id === e.target && (isMain(n) || isTool(n)));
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
// Every import must resolve: one scene importing a missing module (e.g. a font path that doesn't exist) breaks the bundle of EVERY scene.
const coreRequire = createRequire(path.join(config.coreDir, 'node_modules', 'x.js'));
const EXTS = ['', '.tsx', '.ts', '.jsx', '.js', '.json', '/index.tsx', '/index.ts', '/index.jsx', '/index.js'];
function unresolved(file, code) {
  const specs = new Set([...code.matchAll(/\b(?:import|export)\s*(?:[^'";]*?\bfrom\s*)?['"]([^'"\n]+)['"]/g), ...code.matchAll(/\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g)].map((m) => m[1]));
  for (const spec of specs) {
    if (spec.startsWith('.') || spec.startsWith('/')) { const abs = path.resolve(path.dirname(file), spec); if (!EXTS.some((x) => { try { return fs.statSync(abs + x).isFile(); } catch { return false; } })) return spec; continue; }
    try { coreRequire.resolve(spec); } catch (e) { if (e.code === 'MODULE_NOT_FOUND') return spec; } // other errors (an ESM-only "exports" map) mean the package is there
  }
  return null;
}
export function checkScene(file) {
  if (!fs.existsSync(file)) return 'file was not written';
  const code = fs.readFileSync(file, 'utf8');
  if (!/export\s+default\b/.test(code)) return 'no default export (expected `export default function Scene()`)';
  if (sfxAvailable()) for (const m of code.matchAll(/(?<![\w./-])sfx\/[\w/-]+\.(?:mp3|ogg)/g)) if (!sfxFile(m[0])) return `unknown sound effect "${m[0]}" — use only the exact paths from the sound-effects list in the prompt (sfx/<provider>/<pack>/<cue>.mp3)`; // only a path that STARTS with sfx/ (not assets/sfx/…)
  if (!esbuild) return null;
  let out;
  try { out = esbuild.transformSync(code, { loader: 'tsx', jsx: 'automatic' }).code; }
  catch (e) { return e.errors?.map((x) => `${x.text}${x.location ? ` (line ${x.location.line})` : ''}`).join('; ') || e.message; }
  const miss = unresolved(file, out); // the transformed code: no comments, no type-only imports
  return miss ? `cannot resolve import "${miss}" — the module or file does not exist; use only packages installed in the project (remotion, @remotion/*, react…) and files that exist` : null;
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
    const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate:stream_tags=rotate:stream_side_data=rotation:format=duration', '-of', 'json', file], { encoding: 'utf8' }));
    const s = j.streams?.[0]; const duration = Number(j.format?.duration) || null;
    if (s && !isAudioName(file)) {
      const [a, b] = s.r_frame_rate.split('/').map(Number);
      const rot = Number(s.side_data_list?.find((x) => x.rotation != null)?.rotation ?? s.tags?.rotate ?? 0); const turned = Math.abs(Math.round(rot / 90)) % 2 === 1; // a portrait phone clip is stored landscape + a 90° rotation: players (and Remotion) show it upright
      r = { fps: Math.round(a / (b || 1)) || 30, width: turned ? s.height : s.width, height: turned ? s.width : s.height, duration };
    }
    else r = { ...r, duration }; // audio-only (or cover-art mp3): keep default frame size
  } catch { /* ffprobe missing: defaults */ }
  probeCache.set(key, r); return r;
}

// A still of one video frame, cached under <project>/cache/frames (served as staticFile('cache/frames/…')).
// Used for the frozen first/last frames around a transition: an <Img> instead of extra <video> elements, which in the
// browser each held a streaming connection open and exhausted the per-host connection limit.
const frameCache = new Map();
function stillFrame(dir, videoFile, sec, atEnd) { // videoFile: path relative to the project dir (videos/x.mp4 or cache/manim/x.mp4)
  const abs = path.join(dir, videoFile);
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
// Frame rate: this project's own choice, else the app-wide default; threads, crf come from the app-wide render preferences. A remote render job (another SceneClaw's project) keeps the SENDER's values, except threads: those are this computer's.
export const renderSettings = (project) => {
  const g = getRenderPrefs().render || {};
  // Frame rate is per project (Render dialog → Frame rate): a number (0 = same as the source video) beats the app-wide default; no choice yet = the app-wide one.
  const pf = project.settings?.render?.fps; const own = Number.isFinite(+pf) && pf !== null && pf !== '' ? { fps: +pf || null } : {};
  const base = project.remoteJob ? { ...(project.settings?.render || {}), concurrency: g.concurrency ?? null } : { ...g, ...own };
  return { width: null, height: null, fps: null, crf: 18, concurrency: null, ...base, ...(frameFromStart(project) || {}) };
};

// The timeline nodes that are in the video, in order. With a Start node, only what is reachable from Start belongs to the video
// (loose nodes, e.g. a chain made by the Presentation Parser waiting beside the timeline, are not part of it).
export function chainNodes(project) {
  const start = project.nodes.find((n) => n.type === 'start'); if (!start) return orderNodes(project);
  const medges = mainEdges(project); const chain = []; const seen = new Set(); let cur = start.id;
  while (cur && !seen.has(cur)) { seen.add(cur); const n = project.nodes.find((x) => x.id === cur); if (n) chain.push(n); cur = medges.find((e) => e.source === cur)?.target; }
  return chain;
}

// Frame size and rate of the video: render settings / Start format, else those of the first source video on the timeline.
function frameOf(project, ordered) {
  const first = ordered.filter((n) => !isTransition(n)).map((n) => n.data?.videoFile).find((f) => f && !isAudioName(f));
  const src = first ? probe(path.join(projectDir(project.id), 'videos', first)) : { fps: 30, width: 1920, height: 1080 };
  const rs = renderSettings(project);
  return { fps: rs.fps || src.fps, width: rs.width || src.width, height: rs.height || src.height };
}

// Floating Object: the node's own video drawn by SceneClaw ABOVE everything (scenes, templates, transition overlays), where the
// user drags it in the preview. Set on the Media node that supplies the picture (or on the Video node when it has no Media node):
// data.floating = { enabled, shape, x, y, w } (x / y = top-left corner, w = width, fractions of the frame). Without its own
// x / y / w it uses the video-wide position (settings.floating), else the bottom-right corner. Scenes cannot move or cover it.
export const FLOAT_SHAPES = ['none', 'rounded', 'circle', 'square', 'triangle', 'hexagon', 'diamond'];
const SHAPED = new Set(['circle', 'square', 'triangle', 'hexagon', 'diamond']); // cut from a square crop of the footage
const FLOAT_FADE = 8;
const num01 = (v) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : undefined);
function floatSource(project, n, keyed) {
  const media = (id) => attachmentsOf(project, id).filter((a) => a.type === 'media' && a.data?.file);
  if (keyed) return media(n.id).find((m) => !isAudioName(m.data.file)) || n;
  return media(n.id)[0] || n;
}
export function floatingOf(project, n, picFile, keyed, width, height) {
  if (!picFile) return null;
  const src = floatSource(project, n, keyed); const cfg = src.data?.floating;
  if (!cfg?.enabled) return null;
  const shape = FLOAT_SHAPES.includes(cfg.shape) ? cfg.shape : 'none';
  let ar = 16 / 9; try { const pr = probe(path.join(projectDir(project.id), picFile)); if (pr.width && pr.height) ar = pr.width / pr.height; } catch { /* default */ }
  const boxAr = SHAPED.has(shape) ? 1 : ar;
  const own = num01(cfg.w) !== undefined; const g = project.settings?.floating || {};
  const b = own ? cfg : num01(g.w) !== undefined ? g : {};
  const w = Math.min(1, Math.max(0.04, num01(b.w) ?? 0.28)); const h = (w * width) / height / boxAr;
  const radius = Number.isFinite(+cfg.radius) && cfg.radius !== null && cfg.radius !== '' ? Math.min(0.5, Math.max(0, +cfg.radius)) : undefined; // corner radius, fraction of the short side (0.5 = pill)
  return { src: src.id, own, shape, ...(radius !== undefined ? { radius } : {}), far: +ar.toFixed(5), ar: +boxAr.toFixed(5), fit: SHAPED.has(shape) ? 'cover' : 'contain', w: +w.toFixed(5), h: +h.toFixed(5),
    x: +(num01(b.x) ?? 1 - 0.03 - w).toFixed(5), y: +(num01(b.y) ?? 1 - 0.04 - h).toFixed(5) };
}

// Floating assets: the visual files of an Assets node with "Floating Objects" on (on the node itself or on Start = every node).
// Boxes: node.data.floatAssets[ref] (dragged in that node's preview), else settings.floatAssets[ref] (dragged in the final preview),
// else the scene's own \`at\`. Never part of nodeHash: dragging does not make a node stale.
export const FLOAT_VISUAL = /\.(png|jpe?g|gif|webp|svg|avif|bmp|mp4|webm|mov|m4v)$/i;
export function floatAssetsOf(project, n) {
  const start = project.nodes.find((x) => x.type === 'start');
  const atts = [...attachmentsOf(project, n.id), ...(start && start.id !== n.id ? attachmentsOf(project, start.id) : [])];
  return [...new Set(atts.filter((a) => a.type === 'assets' && a.data?.floating).flatMap((a) => (a.data.files || []).filter((r) => FLOAT_VISUAL.test(String(r)))))];
}
// A GIF is converted once to a WebM with alpha: an <img> GIF runs on the wall clock, so a render would show random frames.
function gifAsWebm(dir, ref, fps) {
  const abs = refPath(dir, ref); if (!abs || !fs.existsSync(abs)) return null;
  const st = fs.statSync(abs); const h = crypto.createHash('sha1').update(`${abs}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 12);
  const rel = `cache/floatgif/${h}.webm`; const out = path.join(dir, rel);
  if (!fs.existsSync(out)) {
    ensureDir(path.dirname(out));
    try { execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', abs, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '0', '-crf', '30', '-an', out + '.tmp.webm']); fs.renameSync(out + '.tmp.webm', out); }
    catch { try { fs.rmSync(out + '.tmp.webm', { force: true }); } catch { /* ignore */ } return null; }
  }
  const sec = probe(out).duration || probe(abs).duration;
  return { video: rel, frames: sec ? Math.max(1, Math.round(sec * fps)) : 0 };
}
function floatAssetBoxes(project, n, dir, fps, sceneFile) {
  const refs = floatAssetsOf(project, n); if (!refs.length) return null;
  let txt = ''; try { txt = sceneFile ? fs.readFileSync(sceneFile, 'utf8') : ''; } catch { /* none */ }
  const usesHelper = /\bFloatingAsset\b/.test(txt);
  const pick = (b) => (b && Number.isFinite(+b.w) ? { x: num01(b.x), y: num01(b.y), w: +b.w } : null);
  return Object.fromEntries(refs.map((ref, i) => {
    const def = { w: 0.14, x: +Math.max(0, 0.83 - (i % 5) * 0.17).toFixed(4), y: +(0.04 + Math.floor(i / 5) * 0.2).toFixed(4) }; // side by side along the top until moved
    const own = pick(n.data?.floatAssets?.[ref]); const box = own || pick(project.settings?.floatAssets?.[ref]) || {};
    return [ref, { ...box, def, own: !!own, used: usesHelper && txt.includes(ref), ...(/\.gif$/i.test(ref) ? gifAsWebm(dir, ref, fps) || {} : {}) }];
  }));
}

export function planTimeline(project) {
  const dir = projectDir(project.id);
  const ordered = chainNodes(project).filter((n) => !isTerminal(n));
  const { fps, width, height } = frameOf(project, ordered);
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
    // Manim node: the picture is the rendered Manim clip (cache/manim); the node's media (if any) only supplies the audio and the window length.
    const mfile = d.engine === 'manim' ? manimOutput(dir, n.id) : null;
    if (mfile && !d.videoFile && !(d.durationSec > 0)) sec = probe(path.join(dir, mfile)).duration || sec;
    const three = d.engine === 'three'; // ThreeD Video Node: the scene IS the picture (opaque, drawn by react-three-fiber); the node's media only supplies the audio and the window length
    if (d.engine === 'manim' && !mfile) warnings.push(`"${nodeTitle(n)}" is a Manim node with no rendered animation yet: ${needsGeneration(project, n) ? 'run Generate Preview (the Manim agent writes and renders it).' : 'add a Prompt (on this node or on Start), then generate.'}`);
    const eff = effective(project, n, PLAYBACK); const hasScene = sceneFor(n); // music / sfx play even when no agent is told about them (isolated)
    // Chroma Key: the node's Media node carries "filterFrom" (the Chroma Key that keys it, switched on). Audio files and Manim / ThreeD pictures cannot be keyed.
    let chroma = null; let keyedPicture = null;
    const ck = mediaFilterOf(project, attachmentsOf(project, n.id).find((a) => a.type === 'media' && a.data?.file));
    if (ck && ck.data?.enabled !== false) {
      if (d.engine === 'manim') warnings.push(`Chroma Key on "${nodeTitle(n)}" ignored: Manim nodes have no source video to key.`);
      else if (three) warnings.push(`Chroma Key on "${nodeTitle(n)}" ignored: ThreeD nodes draw their own picture, there is no source video to key.`);
      else if (!d.videoFile) warnings.push(`Chroma Key on "${nodeTitle(n)}" does nothing yet: its Media node has no file.`);
      else if (isAudioName(d.videoFile)) warnings.push(`Chroma Key on "${nodeTitle(n)}" ignored: its media is an audio file and chroma key needs a video.`);
      else chroma = chromaParams(ck.data);
    }
    if (three && !hasScene) warnings.push(`"${nodeTitle(n)}" is a ThreeD Video node with no scene yet: ${needsGeneration(project, n) ? 'run Generate Preview (the ThreeD agent writes the 3D scene).' : 'add a Prompt (on this node or on Start), then generate.'}`);
    if (!mfile && !three && d.engine !== 'manim' && !hasScene && !keyedPicture && !(d.videoFile && !isAudioName(d.videoFile))) warnings.push(`"${nodeTitle(n)}" has no video picture${d.videoFile ? ' (audio file)' : ''} and no generated scene, so the preview shows a black frame. ${needsGeneration(project, n) ? 'Run Generate Preview to create its scene.' : 'Add a Prompt (on this node or on Start) and generate a scene, or choose a video file.'}`);
    const floating = mfile || three ? null : floatingOf(project, n, keyedPicture || (d.videoFile && !isAudioName(d.videoFile) ? `videos/${d.videoFile}` : null), !!keyedPicture, width, height);
    const floatAssets = floatAssetBoxes(project, n, dir, fps, hasScene ? path.join(dir, 'src/scenes', `${n.id}.tsx`) : null);
    items.push({ kind: 'clip', id: n.id, title: nodeTitle(n), duration: Math.max(1, Math.round(sec * fps)), ...(floating ? { floating } : {}), ...(floatAssets ? { floatAssets } : {}), ...(three
        ? { video: null, audio: d.videoFile ? `videos/${d.videoFile}` : null, volume: 0, audioVolume: d.videoFile ? d.videoVolume ?? 1 : 0 }
        : mfile
        ? { video: mfile, audio: d.videoFile ? `videos/${d.videoFile}` : null, videoStart: 0, volume: 0, audioVolume: d.videoFile ? d.videoVolume ?? 1 : 0 }
        : { video: keyedPicture || (d.videoFile && !isAudioName(d.videoFile) ? `videos/${d.videoFile}` : null), audio: d.videoFile && isAudioName(d.videoFile) ? `videos/${d.videoFile}` : null, volume: keyedPicture ? 0 : d.videoVolume ?? 1, ...(keyedPicture ? { audioVolume: d.videoVolume ?? 1 } : {}) }),
      ...(d.videoAlpha && !chroma ? { alpha: true } : {}), ...(chroma ? { chroma } : {}), startFrom: Math.round(startSec * fps), sfx: eff.sfx, music: eff.music, hasScene });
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
      const file = it.video; const vs = it.videoStart ?? it.startFrom;
      if (it.lead) it.leadImg = stillFrame(dir, file, vs / fps, false);
      if (it.tail) it.tailImg = stillFrame(dir, file, (vs + it.duration - 1) / fps, true);
    }
  });
  const clips = seq.filter((s) => s.kind === 'clip');
  // A floating object fades in / out (FLOAT_FADE frames) where the neighbouring clip has none; between two floating clips it stays put.
  clips.forEach((c, i) => { if (c.floating) Object.assign(c.floating, { fin: clips[i - 1]?.floating ? 0 : FLOAT_FADE, fout: clips[i + 1]?.floating ? 0 : FLOAT_FADE }); });
  const durationInFrames = Math.max(1, ...clips.map((s) => s.from + s.duration));

  // 4) audio from attached nodes: background track (ducked under the source audio) and sound effects,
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
      if (!audioFile(m.file, 'Background Track')) continue;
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
  const voice = clips.filter((c) => (c.video || c.audio) && (c.audioVolume ?? c.volume) > 0).map((c) => [c.from, c.from + c.duration]);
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
// src/ChromaVideo.tsx: the chroma key (Filter node) shared by Main.tsx and by agent-written scenes (src/scenes/*.tsx).
const CHROMA = `import React from 'react';
import { OffthreadVideo, Img, staticFile, delayRender, continueRender, cancelRender } from 'remotion';

// Chroma key (Filter node). Same four controls as Remotion's colorKey() (@remotion/effects, needs Remotion >= 4.0.472; this
// project's Remotion is older), done on a 2D canvas so it works in the Player and in renders. Keep in sync with frontend/src/lib/chromaKey.js.
export type Chroma = { keyColor: string; similarity: number; smoothness: number; spillSuppression: number };
const keyPixels = (px: Uint8ClampedArray, k: Chroma) => {
  const kr = parseInt(k.keyColor.slice(1, 3), 16), kg = parseInt(k.keyColor.slice(3, 5), 16), kb = parseInt(k.keyColor.slice(5, 7), 16);
  const cb = (r: number, g: number, b: number) => -0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = (r: number, g: number, b: number) => 0.5 * r - 0.418688 * g - 0.081312 * b;
  const kcb = cb(kr, kg, kb), kcr = cr(kr, kg, kb);
  const dom = kg >= kr && kg >= kb ? 1 : kb >= kr ? 2 : 0; // the key's dominant channel: the one spill suppression pulls down
  const sim = k.similarity, sm = k.smoothness, sp = k.spillSuppression;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const d = Math.hypot(cb(r, g, b) - kcb, cr(r, g, b) - kcr) / 255; // distance in chroma (Cb/Cr): brightness differences (shadows on the screen) still key out
    let a = 1;
    if (d <= sim) a = 0; else if (sm > 0 && d < sim + sm) { const t = (d - sim) / sm; a = t * t * (3 - 2 * t); }
    if (a > 0 && sp > 0) {
      const o = dom === 0 ? (g + b) / 2 : dom === 1 ? (r + b) / 2 : (r + g) / 2; const c = dom === 0 ? r : dom === 1 ? g : b;
      if (c > o) px[i + dom] = c - sp * (c - o);
    }
    px[i + 3] = Math.round(px[i + 3] * a);
  }
};
export const drawKeyed = (cv: HTMLCanvasElement | null, src: CanvasImageSource, k: Chroma) => {
  const s = src as any; const w = s.videoWidth || s.naturalWidth || s.width, h = s.videoHeight || s.naturalHeight || s.height;
  if (!cv || !w || !h) return;
  const live = (window as any).__SF_LIVE_CHROMA; const sc = live && w > 640 ? 640 / w : 1; // editor preview keys at <= 640px wide (renders keep full resolution)
  const dw = Math.round(w * sc), dh = Math.round(h * sc);
  if (cv.width !== dw || cv.height !== dh) { cv.width = dw; cv.height = dh; }
  const ctx = cv.getContext('2d', { willReadFrequently: true }); if (!ctx) return;
  ctx.clearRect(0, 0, dw, dh); ctx.drawImage(src, 0, 0, dw, dh);
  const im = ctx.getImageData(0, 0, dw, dh); keyPixels(im.data, k); ctx.putImageData(im, 0, 0);
};
// Which key applies: the Filter node is the source of truth (KeyCtx, set by Main for the node whose scene this is), with the editor's live
// value on top. Scenes written by agents bake key numbers into their props; those go stale as soon as the Filter is tuned, so they are only a fallback.
export const KeyCtx = React.createContext<{ id: string; baked?: Chroma } | null>(null);
export const useLiveTick = () => { const [, bump] = React.useState(0); React.useEffect(() => { const h = () => bump((x) => x + 1); window.addEventListener('sf-chroma', h); return () => window.removeEventListener('sf-chroma', h); }, []); };
const useKey = (fallback: Chroma): Chroma => { useLiveTick(); const c = React.useContext(KeyCtx); return (c && ((window as any).__SF_LIVE_CHROMA?.[c.id] ?? c.baked)) || fallback; };
// A video whose every frame is redrawn, keyed, on a canvas. The last raw frame is kept (downscaled in the editor) so a changed key re-applies while paused.
export const KeyedCanvasVideo: React.FC<{ src: string; startFrom?: number; volume?: number; k: Chroma; style: React.CSSProperties }> = ({ src, startFrom, volume, k, style }) => {
  const ref = React.useRef<HTMLCanvasElement>(null); const raw = React.useRef<HTMLCanvasElement | null>(null); const kRef = React.useRef(k); kRef.current = k;
  React.useEffect(() => { if (raw.current) drawKeyed(ref.current, raw.current, k); }, [k.keyColor, k.similarity, k.smoothness, k.spillSuppression]);
  return (<>
    <OffthreadVideo src={staticFile(src)} startFrom={startFrom ?? 0} volume={volume ?? 0} crossOrigin="anonymous" style={{ display: 'none' }} onVideoFrame={(f) => {
      if (!(window as any).__SF_LIVE_CHROMA) return drawKeyed(ref.current, f, kRef.current); // render: straight from the frame
      const s = f as any; const w = s.videoWidth || s.width, h = s.videoHeight || s.height; if (!w || !h) return;
      const sc = w > 640 ? 640 / w : 1, dw = Math.round(w * sc), dh = Math.round(h * sc);
      const c = raw.current || (raw.current = document.createElement('canvas')); if (c.width !== dw || c.height !== dh) { c.width = dw; c.height = dh; }
      c.getContext('2d')!.drawImage(f, 0, 0, dw, dh); drawKeyed(ref.current, c, kRef.current);
    }} />
    <canvas ref={ref} style={style} />
  </>);
};

const fill = (fit: string): React.CSSProperties => ({ width: '100%', height: '100%', objectFit: fit as any, display: 'block' });
type KeyProps = { src: string; keyColor?: string; similarity?: number; smoothness?: number; spillSuppression?: number };
const keyOf = (p: KeyProps): Chroma => ({ keyColor: p.keyColor ?? '#00ff00', similarity: p.similarity ?? 0.18, smoothness: p.smoothness ?? 0.08, spillSuppression: p.spillSuppression ?? 0.25 });

// A green-screen VIDEO with its background removed. src is a project path ("assets/cat.mov"); size and place it with style (it fills its box).
// Plays from its own frame 0 when mounted (wrap in a <Sequence from={..}> to start it later); startFrom skips into the clip.
export const ChromaVideo: React.FC<KeyProps & { startFrom?: number; volume?: number; fit?: 'contain' | 'cover'; style?: React.CSSProperties }> = (p) => {
  const k = useKey(keyOf(p));
  return (<div style={{ position: 'relative', ...p.style }}><KeyedCanvasVideo src={p.src} startFrom={p.startFrom} volume={p.volume} k={k} style={fill(p.fit ?? 'contain')} /></div>);
};

// A green-screen IMAGE (png/jpg) with its background removed.
export const ChromaImage: React.FC<KeyProps & { fit?: 'contain' | 'cover'; style?: React.CSSProperties }> = (p) => {
  const ref = React.useRef<HTMLCanvasElement>(null); const imgRef = React.useRef<HTMLImageElement | null>(null); const k = useKey(keyOf(p));
  React.useEffect(() => {
    const h = delayRender('keyed image ' + p.src); const im = new window.Image(); im.crossOrigin = 'anonymous';
    im.onload = () => { imgRef.current = im; drawKeyed(ref.current, im, k); continueRender(h); }; im.onerror = () => cancelRender(new Error('could not load ' + p.src));
    im.src = staticFile(p.src);
  }, [p.src]);
  React.useEffect(() => { if (imgRef.current) drawKeyed(ref.current, imgRef.current, k); }, [k.keyColor, k.similarity, k.smoothness, k.spillSuppression]);
  return <div style={{ position: 'relative', ...p.style }}><canvas ref={ref} style={fill(p.fit ?? 'contain')} /></div>;
};
`;


// src/FloatingAsset.tsx: a visual asset (image, GIF, SVG, short video) the USER places by dragging in the preview. Scenes render it with
// <FloatingAsset src="assets/logo.png" at={{ x, y, w }} style={{ opacity, transform }} />: SceneClaw decides where and how big
// (the user's dragged box, else the scene's own \`at\`), the scene only animates it (style: opacity / transform / filter, and timing).
// It is portalled into a layer above everything. Main also draws, for the whole node, every floating asset its scene does not use.
const FLOAT_ASSET = `import React from 'react';
import { createPortal } from 'react-dom';
import { Img, Loop, OffthreadVideo, staticFile } from 'remotion';

export const FloatCtx = React.createContext<any>(null);
const useTick = () => { const [, bump] = React.useState(0); React.useEffect(() => { const h = () => bump((x) => x + 1); window.addEventListener('sf-float', h); return () => window.removeEventListener('sf-float', h); }, []); };
const PLACE = ['position', 'left', 'top', 'right', 'bottom', 'inset', 'width', 'height', 'maxWidth', 'maxHeight', 'minWidth', 'minHeight', 'margin', 'marginLeft', 'marginTop', 'marginRight', 'marginBottom'];
const VIDEO = /\\.(mp4|webm|mov|m4v)$/i;
type Box = { x?: number; y?: number; w?: number };
// Floating asset: position and size come from SceneClaw (the user's drag), the animation from the scene (style).
export const FloatingAsset: React.FC<{ src: string; at?: Box; style?: React.CSSProperties; name?: string }> = ({ src, at, style, name }) => {
  useTick(); const c = React.useContext(FloatCtx) || {}; const key = name || src; const meta = c.boxes?.[key] || {};
  const live = (window as any).__SF_LIVE_FLOAT?.[(c.id || '') + '|' + key];
  const num = (v: any) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const d = meta.def || {}; // order: the drag in progress, the user's saved box, the scene's own \`at\`, SceneClaw's default slot
  const w = num(live?.w) ?? num(meta.w) ?? num(at?.w) ?? num(d.w) ?? 0.2;
  const x = num(live?.x) ?? num(meta.x) ?? num(at?.x) ?? num(d.x) ?? 1 - 0.03 - w;
  const y = num(live?.y) ?? num(meta.y) ?? num(at?.y) ?? num(d.y) ?? 0.04;
  const anim: any = { ...(style || {}) }; for (const k of PLACE) delete anim[k];
  const fill: React.CSSProperties = { width: '100%', height: 'auto', display: 'block' };
  const file = meta.video || src; // a GIF plays as its converted, frame-exact WebM
  const media = VIDEO.test(file)
    ? (meta.frames > 0 ? <Loop durationInFrames={meta.frames} layout="none"><OffthreadVideo src={staticFile(file)} muted transparent style={fill} /></Loop> : <OffthreadVideo src={staticFile(file)} muted transparent style={fill} />)
    : <Img src={staticFile(file)} style={fill} />;
  const el = (
    <div data-sf-float={(c.id || '') + '|' + key} data-sf-kind="asset" data-sf-src={c.id || ''} data-sf-asset={key} data-sf-own={meta.own ? '1' : '0'} data-x={x} data-y={y} data-w={w}
      style={{ position: 'absolute', left: (x * 100) + '%', top: (y * 100) + '%', width: (w * 100) + '%' }}>
      <div style={{ transformOrigin: 'center', ...anim, width: '100%' }}>{media}</div>
    </div>
  );
  return c.layer ? createPortal(el, c.layer) : el;
};
`;

const MAIN = `import React from 'react';
import { FloatCtx, FloatingAsset } from './FloatingAsset';
import { drawKeyed, KeyedCanvasVideo, KeyCtx, useLiveTick, type Chroma } from './ChromaVideo';
import { AbsoluteFill, Audio, Freeze, Img, OffthreadVideo, Sequence, cancelRender, continueRender, delayRender, staticFile, useCurrentFrame } from 'remotion';
import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import { flip } from '@remotion/transitions/flip';
import { clockWipe } from '@remotion/transitions/clock-wipe';
import { manifest, scenes, pictures } from './generated/manifest';

// GENERATED by SceneClaw. Video nodes -> TransitionSeries.Sequence, transition nodes -> TransitionSeries.Transition.
// Agent-written overlays (src/scenes/<nodeId>.tsx) render inside their video node, or above the transition window.
class Safe extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error('[SceneClaw] scene crashed, rendering without it:', e); }
  render() { return this.state.failed ? null : this.props.children; }
}

const WithKey: React.FC<{ it: any; children: React.ReactNode }> = ({ it, children }) => <KeyCtx.Provider value={{ id: it.id, baked: it.assetChroma }}>{children}</KeyCtx.Provider>;
const keyedStyle: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'contain' };
// The clip's video, keyed: the real video element stays hidden and every frame it shows is redrawn, keyed, on a canvas.
// Live tuning: the editor keeps the current key in window.__SF_LIVE_CHROMA[nodeId] (absent in renders, which use the baked-in it.chroma).
const liveKey = (it: any): Chroma => (window as any).__SF_LIVE_CHROMA?.[it.id] ?? it.chroma;
const KeyedVideo: React.FC<{ it: any; style?: React.CSSProperties }> = ({ it, style }) => { useLiveTick(); return <KeyedCanvasVideo src={it.video} startFrom={it.videoStart ?? it.startFrom} volume={it.volume} k={liveKey(it)} style={style || keyedStyle} />; };
// The node's own picture: full frame, or in a box (fractions of the frame: left/right/top/bottom + width and/or height). With only a width the footage keeps its shape.
// center: true (or left / top: 'center') centres the box on that axis, whatever its height turns out to be.
const boxCss = (b: any): React.CSSProperties | null => {
  if (!b || typeof b !== 'object') return null; const p = (v: any) => (typeof v === 'number' ? (v * 100) + '%' : undefined);
  const cx = b.center === true || b.left === 'center'; const cy = b.center === true || b.top === 'center';
  return { position: 'absolute', left: cx ? '50%' : p(b.left), right: cx ? undefined : p(b.right), top: cy ? '50%' : p(b.top), bottom: cy ? undefined : p(b.bottom), width: p(b.width), height: p(b.height),
    ...(cx || cy ? { transform: 'translate(' + (cx ? '-50%' : '0') + ', ' + (cy ? '-50%' : '0') + ')' } : {}) };
};
const fitFor = (bs: React.CSSProperties | null): React.CSSProperties => (bs && !(bs.width !== undefined && bs.height !== undefined) ? { width: '100%', height: 'auto', display: 'block' } : { width: '100%', height: '100%', objectFit: 'contain' });
const Picture: React.FC<{ it: any; box: any }> = ({ it, box }) => {
  const bs = boxCss(box); const fit = fitFor(bs);
  const v = it.chroma ? <KeyedVideo it={it} style={fit} /> : <OffthreadVideo src={staticFile(it.video)} startFrom={it.videoStart ?? it.startFrom} volume={it.volume} transparent={!!it.alpha} style={fit} />;
  return bs ? <div style={bs}>{v}</div> : v;
};
const KeyedImg: React.FC<{ src: string; k: Chroma; id?: string; style?: React.CSSProperties }> = ({ src, k: baked, id, style }) => {
  const ref = React.useRef<HTMLCanvasElement>(null); const imgRef = React.useRef<HTMLImageElement | null>(null); useLiveTick();
  const k: Chroma = (id && (window as any).__SF_LIVE_CHROMA?.[id]) || baked;
  React.useEffect(() => {
    const h = delayRender('keyed still ' + src); const im = new window.Image(); im.crossOrigin = 'anonymous';
    im.onload = () => { imgRef.current = im; drawKeyed(ref.current, im, k); continueRender(h); }; im.onerror = () => cancelRender(new Error('could not load ' + src));
    im.src = staticFile(src);
  }, [src]);
  React.useEffect(() => { if (imgRef.current) drawKeyed(ref.current, imgRef.current, k); }, [k.keyColor, k.similarity, k.smoothness, k.spillSuppression]);
  return <canvas ref={ref} style={style || keyedStyle} />;
};

// Frozen pad around a transition: shows a still of the clip's first (lead) or last (tail) frame — an <Img>, never a second
// <video> — plus the clip's scene frozen at that frame. IMPORTANT: this renders inside the clip's full-length
// TransitionSeries.Sequence, NOT in a short pad <Sequence>: Remotion clamps a nested Sequence to its parent's remaining
// length, which would make the scene see a tiny durationInFrames (and crash on e.g. interpolate(f, [294, durationInFrames])).
// A picture placed by the scene (export const picture) stays in its box, on top of the frozen scene, exactly as during playback.
const Pad: React.FC<{ it: any; Scene?: React.ComponentType; box?: any }> = ({ it, Scene, box }) => {
  const f = useCurrentFrame(); const lead = it.lead || 0;
  const head = f < lead; const tailing = f >= lead + it.duration;
  if (!head && !tailing) return null;
  const img = it.floating ? null : head ? it.leadImg : it.tailImg; // a floating picture is drawn by the Floating layer
  const bs = boxCss(box); const fit = fitFor(bs);
  const still = img && (it.chroma ? <KeyedImg src={img} k={it.chroma} id={it.id} style={bs ? fit : undefined} /> : <Img src={staticFile(img)} style={fit} />);
  return (<>
    {still && !bs && still}
    {Scene && <Freeze frame={head ? 0 : it.duration - 1}><Sequence durationInFrames={it.duration}><Safe><WithKey it={it}><Scene /></WithKey></Safe></Sequence></Freeze>}
    {still && bs && <div style={bs}>{still}</div>}
  </>);
};

// Floating Object (see floatingOf in compose.js): the node's own video ABOVE everything, at the user's position, cut to a shape.
// Live dragging in the editor: window.__SF_LIVE_FLOAT[nodeId] = { x, y, w } (absent in renders, which use the baked-in values).
const FLOAT_CLIP: Record<string, string> = { circle: 'circle(50% at 50% 50%)', triangle: 'polygon(50% 0%, 100% 100%, 0% 100%)',
  hexagon: 'polygon(25% 3%, 75% 3%, 100% 50%, 75% 97%, 25% 97%, 0% 50%)', diamond: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)' };
const FLOAT_SQUARE = new Set(['circle', 'square', 'triangle', 'hexagon', 'diamond']);
const useFloatTick = () => { const [, bump] = React.useState(0); React.useEffect(() => { const h = () => bump((x) => x + 1); window.addEventListener('sf-float', h); return () => window.removeEventListener('sf-float', h); }, []); };
const Floating: React.FC<{ it: any; off: number; len: number }> = ({ it, off, len }) => {
  useFloatTick(); const f = useCurrentFrame(); const fl = it.floating; const live = (window as any).__SF_LIVE_FLOAT?.[it.id];
  // shape / radius / size can be tuned live from the editor (window.__SF_LIVE_FLOAT), before the saved values are rebuilt in
  const shape = live?.shape ?? fl.shape; const shaped = FLOAT_SQUARE.has(shape); const ar = live?.shape ? (shaped ? 1 : fl.far || fl.ar) : fl.ar;
  const x = live?.x ?? fl.x; const y = live?.y ?? fl.y; const w = live?.w ?? fl.w; const h = (w * manifest.width) / manifest.height / ar;
  const op = Math.min(1, fl.fin > 0 ? (f + 1) / fl.fin : 1, fl.fout > 0 ? (len - f) / fl.fout : 1);
  const rad = live && 'radius' in live ? live.radius : fl.radius; const rf = typeof rad === 'number' ? rad : shape === 'rounded' ? 0.08 : 0;
  const r = Math.round(rf * Math.min(w * manifest.width, h * manifest.height));
  const clip = FLOAT_CLIP[shape] || (r > 0 ? 'inset(0 round ' + r + 'px)' : undefined);
  const fit: React.CSSProperties = { width: '100%', height: '100%', objectFit: (live?.shape ? (shaped ? 'cover' : 'contain') : fl.fit) as any, display: 'block' };
  const img = f < off ? it.leadImg : f >= off + it.duration ? it.tailImg : null;
  const still = img && (it.chroma ? <KeyedImg src={img} k={it.chroma} id={it.id} style={fit} /> : <Img src={staticFile(img)} style={fit} />);
  return (
    <div data-sf-float={it.id} data-sf-src={fl.src} data-sf-own={fl.own ? '1' : '0'} data-x={x} data-y={y} data-w={w}
      style={{ position: 'absolute', left: (x * 100) + '%', top: (y * 100) + '%', width: (w * 100) + '%', height: (h * 100) + '%', overflow: 'hidden', clipPath: clip, opacity: Math.max(0, op) }}>
      {still || <Sequence from={off} durationInFrames={it.duration} layout="none">{it.chroma ? <KeyedVideo it={it} style={fit} /> : <OffthreadVideo src={staticFile(it.video)} startFrom={it.videoStart ?? it.startFrom} volume={it.volume} transparent={!!it.alpha} style={fit} />}</Sequence>}
    </div>
  );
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

// Every scene gets its node's floating-asset boxes and the top layer they are portalled into.
const Floats: React.FC<{ it: any; layer: HTMLDivElement | null; children: React.ReactNode }> = ({ it, layer, children }) => <FloatCtx.Provider value={{ id: it.id, boxes: it.floatAssets, layer }}>{children}</FloatCtx.Provider>;
export const Main: React.FC = () => { const [layer, setLayer] = React.useState<HTMLDivElement | null>(null); return (
  <AbsoluteFill style={{ background: '#000' }}>
    <TransitionSeries>
      {(manifest.items as any[]).map((it) => {
        if (it.kind === 'transition') {
          return it.duration > 0 ? <TransitionSeries.Transition key={it.id} presentation={presentation(it)} timing={linearTiming({ durationInFrames: it.duration })} /> : null;
        }
        const Scene = scenes[it.id]; const lead = it.lead || 0; const tail = it.tail || 0;
        return (
          <TransitionSeries.Sequence key={it.id} durationInFrames={lead + it.duration + tail}>
            {(lead > 0 || tail > 0) && <Floats it={it} layer={layer}><Pad it={it} Scene={Scene} box={it.video && !it.floating ? pictures[it.id] : undefined} /></Floats>}
            <Sequence from={lead} durationInFrames={it.duration}>
              {it.video && !it.floating && !pictures[it.id] && <Picture it={it} box={null} />}
              {it.audio && <Audio src={staticFile(it.audio)} startFrom={it.startFrom} volume={it.audioVolume ?? it.volume} />}
              {Scene && <Safe><WithKey it={it}><Floats it={it} layer={layer}><Scene /></Floats></WithKey></Safe>}
              {it.video && !it.floating && pictures[it.id] && <Picture it={it} box={pictures[it.id]} />}
            </Sequence>
          </TransitionSeries.Sequence>
        );
      })}
    </TransitionSeries>
    {(manifest.items as any[]).filter((it) => it.kind === 'transition' && it.duration > 0 && scenes[it.id]).map((it) => {
      const Scene = scenes[it.id];
      return <Sequence key={'o' + it.id} from={it.from} durationInFrames={it.duration}><Safe><Scene /></Safe></Sequence>;
    })}
    {(manifest.items as any[]).filter((it) => it.kind !== 'transition' && it.floating && it.video).map((it) => {
      const a = it.from - Math.floor((it.lead || 0) / 2); const b = it.from + it.duration + Math.ceil((it.tail || 0) / 2); // half of each transition, either side
      return <Sequence key={'f' + it.id} from={a} durationInFrames={b - a}><Floating it={it} off={it.from - a} len={b - a} /></Sequence>;
    })}
    {(manifest.items as any[]).filter((it) => it.kind !== 'transition' && it.floatAssets).flatMap((it) => Object.keys(it.floatAssets).filter((k) => !it.floatAssets[k].used).map((k) => (
      <Sequence key={'fa' + it.id + k} from={it.from} durationInFrames={it.duration}><FloatCtx.Provider value={{ id: it.id, boxes: it.floatAssets, layer: null }}><FloatingAsset src={k} /></FloatCtx.Provider></Sequence>
    )))}
    <div ref={setLayer} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
    {manifest.audio.music.map((m: any, i: number) => (
      <Sequence key={'m' + i} from={m.from} durationInFrames={m.duration}>
        <Audio src={staticFile(m.src)} loop={m.loop} loopVolumeCurveBehavior="extend" volume={(f) => clamp01(m.volume * audioFade(f, m.duration, m.fadeIn, m.fadeOut) * (inVoice(f + m.from) ? m.duck : 1))} />
      </Sequence>
    ))}
    {manifest.audio.sfx.map((x: any, i: number) => (
      <Sequence key={'s' + i} from={x.from} durationInFrames={x.duration}>
        <Audio src={staticFile(x.src)} volume={(f) => clamp01(x.volume * audioFade(f, x.duration, x.fadeIn, x.fadeOut))} />
      </Sequence>
    ))}
  </AbsoluteFill>
); };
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
function ensureSfxLinks(dir, project, { prune = true } = {}) {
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
  if (prune) for (const f of fs.existsSync(base) ? fs.readdirSync(base) : []) { // drop links to packs no longer used (and the old flat layout)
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

// prune: false = only add sfx links, never remove (the live preview runs outside the render lock and must not
// delete links a running render still uses). Files are rewritten only when their content changed, so a concurrent
// render/bundle never reads a half-written copy of an unchanged file.
export function writePlatformFiles(dir, project, { prune = true } = {}) {
  const w = (rel, content) => {
    const f = path.join(dir, rel);
    try { if (fs.readFileSync(f, 'utf8') === content) return; } catch { /* missing: write it */ }
    ensureDir(path.dirname(f)); fs.writeFileSync(f, content);
  };
  w('src/index.ts', `import { registerRoot } from 'remotion';\nimport { Root } from './Root';\nregisterRoot(Root);\n`);
  w('src/Root.tsx', `import React from 'react';\nimport { Composition } from 'remotion';\nimport { Main } from './Main';\nimport { manifest } from './generated/manifest';\n\nexport const Root: React.FC = () => (\n  <Composition id="Main" component={Main} durationInFrames={manifest.durationInFrames} fps={manifest.fps} width={manifest.width} height={manifest.height} />\n);\n`);
  w('src/Main.tsx', MAIN);
  w('src/ChromaVideo.tsx', CHROMA);
  w('src/FloatingAsset.tsx', FLOAT_ASSET);
  w('remotion.config.ts', `import { Config } from '@remotion/cli/config';\nConfig.setPublicDir('public');\n`);
  ensureDir(path.join(dir, 'public'));
  ensureSfxLinks(dir, project, { prune });
  if (projectHasThree(project)) writeThreeFiles(dir); // ThreeD Video Node helpers + the shared GLB cache link: only projects that have such a node
  if (projectHasHf(project)) { w('src/HyperFrame.tsx', HYPERFRAME_TSX); ensureHfDirs(dir); } // Hyperframe Video Node: the iframe player its generated scenes use
  ensureDir(path.join(dir, 'cache'));
  const links = { cache: path.join('..', 'cache'), videos: path.join('..', 'videos'), assets: path.join('..', 'assets'), examples: path.join('..', 'examples'), global: config.globalDir };
  for (const [k, target] of Object.entries(links)) {
    const l = path.join(dir, 'public', k);
    if (!fs.existsSync(l)) { try { fs.symlinkSync(target, l, 'dir'); } catch { /* ignore */ } }
  }
}

// Plan with ONE item: a Template node played on its own (not part of the timeline). `sceneId` = file name of its scene in src/scenes.
export function templatePlan(project, sceneId, title, sec) {
  const { fps, width, height } = frameOf(project, chainNodes(project).filter((n) => !isTerminal(n))); // the same frame the agent was told to design for (planTimeline)
  const duration = Math.max(1, Math.round((sec > 0 ? sec : 5) * fps));
  return { fps, width, height, durationInFrames: duration, audio: { music: [], sfx: [], voice: [] }, warnings: [],
    items: [{ kind: 'clip', id: sceneId, title, from: 0, duration, video: null, audio: null, startFrom: 0, volume: 1, lead: 0, tail: 0, sfx: [], music: [], hasScene: true }] };
}

export function manifestSource(project, planOverride) {
  const plan = planOverride || planTimeline(project);
  const withScene = plan.items.filter((c) => c.hasScene);
  const ident = (id) => `Scene_${id.replace(/[^a-zA-Z0-9]/g, '_')}`;
  const manifest = { fps: plan.fps, width: plan.width, height: plan.height, durationInFrames: plan.durationInFrames, audio: plan.audio,
    items: plan.items.map(({ hasScene, want, sfx, music, ...c }) => c) };
  // Each scene is loaded on its own (a literal require, bundled lazily by esbuild and webpack alike): a scene that throws while its module
  // loads (top-level code) becomes a visible error card in ITS slot instead of breaking the bundle for every scene of the video.
  const src = `import React from 'react';
declare const require: any;
const load = (id: string, get: () => any) => {
  try { return get(); } catch (e: any) {
    const msg = String((e && e.message) || e); console.error('[SceneClaw] scene ' + id + ' failed to load: ' + msg);
    return { default: () => React.createElement('div', { style: { position: 'absolute', left: 0, right: 0, top: 0, padding: '14px 20px', background: 'rgba(120,0,0,.9)', color: '#fff', font: '600 22px sans-serif', textAlign: 'center' } }, 'Scene “' + id + '” failed to load: ' + msg) };
  }
};
${withScene.map((c) => `const Mod_${ident(c.id)} = load(${JSON.stringify(c.id)}, () => require('../scenes/${c.id}'));`).join('\n')}

export const manifest = ${JSON.stringify(manifest, null, 2)};
export const scenes: Record<string, React.ComponentType> = {
${withScene.map((c) => `  ${JSON.stringify(c.id)}: Mod_${ident(c.id)}.default,`).join('\n')}
};
// where a scene places the node's own picture (export const picture = { left, bottom, width }): absent = full frame
export const pictures: Record<string, any> = {
${withScene.map((c) => `  ${JSON.stringify(c.id)}: (Mod_${ident(c.id)} as any).picture,`).join('\n')}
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
