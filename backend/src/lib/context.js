// Builds the user prompt for an agent from a node + its neighbours. Adding a new node field? Add a line here.
import { isThreeNode } from './engines.js';
import { packBrief } from './threed/index.js';
import { subjectInfo } from './subject.js';
import { getTool } from './toolbox.js';
import fs from 'node:fs';
import path from 'node:path';
import { inDir } from './fsx.js';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { projectDir } from './storage.js';
import { planTimeline, chainNodes, needsGeneration, probe, floatAssetsOf, renderSettings } from './compose.js';
import { attachmentsOf, isTransition, isTerminal, effective, nodeTitle, refPath, ATTACH_LABEL, mediaFilterOf, chromaParams } from './graph.js';
export { needsGeneration };
import { parseTranscript, sliceTranscript } from './transcript.js';
import { glbBrief } from './glb.js';
import { brandPrompt } from './brand.js';
import { getAgent, listAgents } from './agents.js';
import { sfxPrompt, packFor } from './sfx.js';
import { templateCode, STATIC_SECONDS } from './template.js';
import { clipsDir } from './clips.js';

const fmt = (s) => { const t = Math.round(Math.max(0, +s || 0) * 10); return `${String(Math.floor(t / 600)).padStart(2, '0')}:${((t % 600) / 10).toFixed(1).padStart(4, '0')}`; }; // rounded to 0.1 s BEFORE splitting: 59.96 s is 01:00.0, never 00:60.0

// Fingerprint of everything that influences what an agent produces for a node (used to skip unchanged nodes).
// Every file the node's agents read (its media and transcript, attached skills/assets/examples/media/transcripts/audio, Start's shared ones,
// template clips). nodeHash only sees node data, so a re-transcribed .srt or an edited skill must be checked separately:
// inputsChangedSince(project, node, lastRun.endedAt) is true when one of these files was modified after that run (or is gone).
// (Kept out of nodeHash on purpose: changing the hash formula would make every node of every project look changed once.)
function inputFiles(project, node) {
  const dir = projectDir(project.id); const start = project.nodes.find((x) => x.type === 'start');
  const atts = [...attachmentsOf(project, node.id), ...(start && start.id !== node.id ? attachmentsOf(project, start.id) : [])];
  const files = [];
  const sub = (folder, f) => { if (!f) return; try { files.push(inDir(path.join(dir, folder), String(f))); } catch { /* bad path */ } };
  sub('videos', node.data?.videoFile); sub('transcripts', node.data?.transcriptFile);
  for (const a of atts) {
    for (const r of a.data?.files || []) { const f = refPath(dir, r); if (f) files.push(f); }
    if (a.type === 'media') sub('videos', a.data?.file); if (a.type === 'transcript') sub('transcripts', a.data?.file);
    if ((a.type === 'music' || a.type === 'sfx') && a.data?.file) { const f = refPath(dir, a.data.file); if (f) files.push(f); }
    if (a.type === 'template' && a.data?.mode !== 'code' && a.data?.clipId) { const b = path.basename(String(a.data.clipId)); if (b && b !== '.' && b !== '..') { const c = path.join(clipsDir(), b); files.push(path.join(c, fs.existsSync(path.join(c, 'scene.html')) ? 'scene.html' : 'scene.tsx')); } }
  }
  return [...new Set(files)];
}
export function inputsChangedSince(project, node, since) {
  if (!Number.isFinite(+since)) return false;
  return inputFiles(project, node).some((f) => { try { return fs.statSync(f).mtimeMs > +since; } catch { return false; } }); // a missing file is already reported elsewhere
}
export function nodeHash(project, node) {
  const d = Object.fromEntries(Object.entries(node.data || {}).filter(([k]) => !k.startsWith('_') && k !== 'duration' && k !== 'floating' && k !== 'floatAssets'));
  // Floating Object: only switching it on/off changes what the agent makes (full background); dragging / resizing / the shape never does.
  // (Added only when on, so the hash of every other node stays what it was.)
  const fa = floatAssetsOf(project, node).sort(); // which assets float changes how the agent must use them; where they are does not
  const floatOn = [node, ...attachmentsOf(project, node.id)].some((x) => x?.data?.floating?.enabled && (x === node || x.type === 'media'));
  const rsFps = renderSettings(project).fps; // a scene is written for one frame rate: changing it makes the scenes stale (added only when not 30, so existing 30 fps projects keep their hashes)
  return crypto.createHash('sha1').update(JSON.stringify([node.type, d, ...(floatOn ? ['floating'] : []), ...(rsFps && rsFps !== 30 ? [['fps', rsFps]] : []), ...(fa.length ? [['floatAssets', fa]] : []), effective(project, node), attachmentsOf(project, node.id).concat(attachmentsOf(project, project.nodes.find((x) => x.type === 'start')?.id)).map((a) => [a.id, a.data?.agents]), packFor(project, effective(project, node)), project.settings?.sfx?.agents !== false])).digest('hex').slice(0, 12); // includes attached nodes
}

// The transcript that belongs to the node's media. A transcript that is clearly longer than the media (e.g. left over from a
// previously used file) is replaced by one named like the media ("talk.srt" for "talk.wav") or ignored, never fed to agents.
const stem = (f) => String(f || '').replace(/\.[^./]+$/, ''); // keeps folders: "intro/talk.mp4" pairs with "intro/talk.srt"
function transcriptFor(project, d0) {
  if (!d0.transcriptFile) return null;
  // No in/out marks = the node is the WHOLE media file (as the timeline plan treats it), so it gets the whole transcript.
  const dur = d0.duration || (d0.videoFile ? probe(path.join(projectDir(project.id), 'videos', d0.videoFile)).duration : null) || undefined;
  const d = { ...d0, duration: dur }; const tin = d0.in ?? 0; const tout = d0.out ?? dur ?? Infinity;
  const dir = path.join(projectDir(project.id), 'transcripts');
  const parse = (name) => { let f; try { f = inDir(dir, name); } catch { return null; } if (!fs.existsSync(f)) return null; return parseTranscript(fs.readFileSync(f, 'utf8'), path.extname(f), d.duration); };
  const lastEnd = (t) => Math.max(0, ...(t?.segments || []).map((x) => x.end));
  const fits = (t) => !d.duration || lastEnd(t) <= d.duration * 1.15 + 3;
  let parsed = parse(d.transcriptFile);
  if (parsed && !fits(parsed)) {
    const sub = d.videoFile && path.posix.dirname(String(d.videoFile)) !== '.' ? path.posix.dirname(String(d.videoFile)) : ''; let tdir = dir; try { tdir = inDir(dir, sub); } catch { /* bad path */ }
    const twin = d.videoFile && fs.existsSync(tdir) ? fs.readdirSync(tdir).map((n) => (sub ? `${sub}/${n}` : n)).find((n) => /\.(srt|vtt|json|txt)$/i.test(n) && stem(n) === stem(d.videoFile)) : null;
    const alt = twin && twin !== d.transcriptFile ? parse(twin) : null;
    parsed = alt && fits(alt) ? alt : null; // otherwise: no transcript is better than the wrong one
  }
  return parsed ? sliceTranscript(parsed, tin, tout) : null;
}

const describeNode = (project, n, { transcript = true, timeline = true, agent, lean = false } = {}) => {
  const d = n.data || {};
  const lines = [`### ${n.type === 'templategen' ? 'Template Generator' : isTransition(n) ? 'Transition' : 'Video'} node "${nodeTitle(n)}" (id: ${n.id})`];
  if (isTransition(n)) lines.push(`Style: ${d.style || 'fade'}${d.direction ? ` (${d.direction})` : ''}, ${d.durationSec ?? 1}s`);
  if (timeline && d.in != null && d.out != null) lines.push(`Timeline: ${fmt(d.in)} → ${fmt(d.out)} of ${d.videoFile || 'video'}`);
  const t = transcript ? transcriptFor(project, d) : null; // some agents (Narrator) must not see what the source audio already says
  // The whole transcript goes to the agents, however long it is (a long lesson needs every cue to stay in sync with the audio).
  if (t?.exact && t.segments.length) lines.push(`Transcript (timed cues${d.in == null || d.out == null ? ', whole file' : ''}):\n${t.segments.map((s) => `[${fmt(s.start)} → ${fmt(s.end)}] ${s.text}`).join('\n')}`);
  else if (t?.text) lines.push(`Transcript (approximate timing${d.in == null || d.out == null ? ', whole file' : ''}): "${t.text}"`);
  const prompt = effective(project, n, agent, lean).prompt; if (prompt) lines.push(`Intent: ${prompt}`); // this node's own prompt only (Start-node prompts are sent once, separately)
  return lines.join('\n');
};

// Latest output of every other agent for this node, so later agents build on earlier ones.
function earlierOutputs(project, nodeId, currentAgent) {
  const dir = path.join(projectDir(project.id), 'outputs');
  if (!fs.existsSync(dir)) return [];
  // Files are <node>-<agent id>-v<version>-<run id>.md (tools: <node>-<tool>-<run id>.md). An agent id may itself contain "-v", so the pattern is
  // matched from the END; the newest file is chosen by the run id's timestamp (base 36), not by name (which sorts v10 before v9).
  const order = listAgents().map((a) => a.id); const latest = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => x.startsWith(`${nodeId}-`) && x.endsWith('.md'))) {
    const m = /^(.+?)(?:-v[0-9a-z.]+)?-([0-9a-z]+)-[0-9a-f]+\.md$/i.exec(f.slice(nodeId.length + 1)); if (!m) continue;
    const key = m[1]; const t = parseInt(m[2], 36);
    if (key !== currentAgent && (!latest.has(key) || t >= latest.get(key).t)) latest.set(key, { f, t });
  }
  return [...latest].sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b)).map(([k, { f }]) => `### Output from agent "${k}"\n${fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 40000)}`);
}

// Contents of skill .md files ("skills/x.md" in the project or "global/x.md"), clipped.
export function skillBlocks(project, refs) {
  return refs.flatMap(([ref, shared]) => {
    const f = refPath(projectDir(project.id), ref);
    if (!f || !fs.existsSync(f)) return [];
    return [`### Skill: ${path.basename(ref)}${shared ? ' (shared, from Start)' : ''}\n${fs.readFileSync(f, 'utf8').slice(0, 12000)}`];
  });
}

// Prompt that turns one node's finished work into a reusable skill file.
export function buildSkillPrompt(project, nodeId) {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) throw Object.assign(new Error('Node not found'), { status: 404 });
  const eff = effective(project, node); const dir = projectDir(project.id);
  const parts = [`# Node to turn into a skill\n${describeNode(project, node)}`];
  const all = [eff.shared.prompt && `Project-wide: ${eff.shared.prompt}`, eff.prompt && `This node: ${eff.prompt}`].filter(Boolean);
  if (all.length) parts.push(`## The user's prompts\n${all.join('\n\n')}`);
  const outs = earlierOutputs(project, nodeId, '');
  if (outs.length) parts.push(`## What the agents produced for this node\n${outs.join('\n\n')}`);
  const hfSrc = node.data?.engine === 'hyperframes' && path.join(dir, 'hyperframes', `${path.basename(nodeId)}.html`); // a Hyperframe node: its composition, not the generated wrapper
  const src = hfSrc && fs.existsSync(hfSrc) ? hfSrc : path.join(dir, 'src/scenes', `${nodeId}.tsx`); const isHf = src === hfSrc;
  if (fs.existsSync(src)) parts.push(`## Final ${isHf ? 'HyperFrames' : 'Remotion'} implementation (${isHf ? `hyperframes/${nodeId}.html` : `src/scenes/${nodeId}.tsx`})\n\`\`\`${isHf ? 'html' : 'tsx'}\n${fs.readFileSync(src, 'utf8').slice(0, 14000)}\n\`\`\``);
  const files = [...eff.assets, ...eff.examples, ...eff.shared.assets, ...eff.shared.examples];
  if (files.length) parts.push(`## Files used\n${files.map((r) => `- ${r}`).join('\n')}`);
  const skills = skillBlocks(project, [...eff.shared.skills.map((r) => [r, true]), ...eff.skills.map((r) => [r, false])]);
  if (skills.length) parts.push(`## Skills that were already applied\n${skills.join('\n\n')}`);
  return parts.join('\n\n');
}

// Two parts: `stable` = project-level material that is identical for every node (skills, brand, sound pack, project-wide prompt). It goes
// into the SYSTEM prompt so prompt caching can reuse it across nodes and runs; `volatile` = everything about this node and run.
export function buildPrompt(project, nodeId, agentId, opts = {}) { const p = buildPromptParts(project, nodeId, agentId, opts); return [p.volatile, p.stable].filter(Boolean).join('\n\n'); }
export function buildPromptParts(project, nodeId, agentId, { feedback, feedbackAt, framePath, frameNote, regenerate = false } = {}) {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) throw Object.assign(new Error('Node not found'), { status: 404 });
  const d = node.data || {};
  const ordered = chainNodes(project).filter((n) => !isTerminal(n)); // the real timeline: a loose node is no neighbour
  const idx = ordered.findIndex((n) => n.id === nodeId);
  const gen = node.type === 'templategen'; // Template Generator: not on the timeline, makes one standalone example scene
  const prev = gen || idx < 0 ? undefined : ordered[idx - 1], next = gen || idx < 0 ? undefined : ordered[idx + 1]; // a node off the timeline has no neighbours
  const abs = (ref) => refPath(projectDir(project.id), ref) || ref;
  // a .glb asset: tell the scene agent what is inside (clips and their length, named parts, glowing materials) so it can say what plays when
  const glbNote = (ref) => { if (!/\.glb$/i.test(ref)) return ''; const b = glbBrief(abs(ref)); return b ? `\n    ↳ ${b}` : ''; };
  const agentDef = getAgent(agentId) || getTool(agentId); const lean = agentDef?.promptProfile === 'text'; // text-only agents (Narrator): no visual / audio-design / render material
  const manim = agentDef?.engine === 'manim'; // Manim agent: writes manim/<node>.py (rendered by SceneClaw), not a Remotion scene
  const three = agentDef?.engine === 'three'; // ThreeD agent: a Remotion scene whose picture is a react-three-fiber 3D scene (src/scenes/<node>.tsx, helpers in src/three/)
  const hfx = agentDef?.engine === 'hyperframes'; // Hyperframe Agent: writes hyperframes/<node>.html (a HyperFrames composition), compiled by SceneClaw into the node's scene
  const genHf = gen && (hfx || d.engine === 'hyperframes'); const fw = genHf ? 'HyperFrames' : 'Remotion'; // what the Template Generator writes in
  const sceneRel = manim ? `manim/${nodeId}.py` : hfx ? `hyperframes/${nodeId}.html` : `src/scenes/${nodeId}.tsx`; const sceneExt = manim ? 'py' : hfx ? 'html' : 'tsx';
  const tr = { transcript: agentDef?.useTranscript !== false, timeline: !lean, agent: agentId, lean };
  const eff = effective(project, node, agentId, lean); // only what is routed to THIS agent (attachment "Send to agents" checklist)
  const parts = [`# Node to work on\n${describeNode(project, node, tr)}`]; const stable = [];
  if (!tr.transcript) parts.push(`## Source material\nThe source audio/video of this node is NOT given to you on purpose: it already contains its own speech and must not be repeated. Base your work ONLY on the Prompt (intent), the Background context, the research notes and the attached files below.`);

  const plan = planTimeline(project); const still = gen && !!d.static; // a STATIC template: the base visual look only, no motion and no length of its own
  const it = gen ? { id: nodeId, duration: Math.max(1, Math.round((still ? STATIC_SECONDS : +d.durationSec > 0 ? +d.durationSec : 5) * plan.fps)) } : plan.items.find((c) => c.id === nodeId);
  const plain = lean || agentDef?.promptProfile === 'design'; // design agents imagine the video: no Remotion / render mechanics
  if (still) parts.push(`## What you are making — a STATIC TEMPLATE (base visual look)\nThis node is a Template Generator, not a part of any video, and the user asked for a STATIC template. Make ONE self-contained ${fw} scene (canvas ${plan.width}×${plan.height}) that shows only the BASE VISUAL LOOK the Prompt, Context and other material describe: background, layout grid, typography, colours, shapes, logo placement and the reusable components (title area, cards, lower third, captions…). It is a still design: NO animation, no timing, no entrances or exits; every frame must look identical ${genHf ? '(no GSAP tweens that change anything, no CSS animations or transitions)' : '(do not drive anything with useCurrentFrame, interpolate, spring or <Sequence>)'}. It has NO source video or audio underneath: draw everything yourself, using sample text/data where real content is missing. Later scenes take their look from it and bring their own motion and length, so make it clean, complete, polished and easy to adapt (put text, colours, fonts and sizes in constants at the top; keep each component a small function).`);
  else if (gen) parts.push(`## What you are making — a TEMPLATE example scene\nThis node is a Template Generator, not a part of any video. Make ONE self-contained example scene that is exactly ${(it.duration / plan.fps).toFixed(1)} seconds long (${it.duration} frames at ${plan.fps}fps, canvas ${plan.width}×${plan.height}) and shows what the Prompt, Context and other material describe. It has NO source video or audio underneath: draw everything yourself with ${fw}, using sample text/data where real content is missing. It will be shown as an example to later scenes, so make it clean, complete, polished and easy to adapt (put text and colours in constants at the top).`);
  if (it && plain && still) parts.push(`## Length\nNone: this is a still design (no motion, no timing).${plan.width && plan.height ? ` The frame is ${plan.width >= plan.height ? (plan.width === plan.height ? 'square' : 'landscape') : 'portrait'} (${plan.width}×${plan.height}): design the layout for that shape.` : ''}`);
  else if (it && plain) parts.push(`## Length\nThis part of the video lasts ${(it.duration / plan.fps).toFixed(1)} seconds.${plan.width && plan.height ? ` The frame is ${plan.width >= plan.height ? (plan.width === plan.height ? 'square' : 'landscape') : 'portrait'} (${plan.width}×${plan.height}): design the layout for that shape.` : ''}`);
  else if (it && manim) parts.push(`## Render facts (Manim)\nOutput frame ${plan.width}x${plan.height} @ ${plan.fps}fps (SceneClaw passes this resolution to the manim CLI; lay out with config.frame_width / frame_height, never hard-code pixels). The clip must last EXACTLY ${(it.duration / plan.fps).toFixed(2)} seconds in total (sum of every run_time and self.wait): SceneClaw places it in the timeline for that long. ${it.audio ? 'This node has its own audio (narration/music from its Media node) that SceneClaw plays over your animation: do NOT add sound, and time the visuals to the transcript when one is given. ' : ''}${isTransition(node) ? 'This is a TRANSITION node: keep it short and make it work as a bridge between the neighbouring clips.' : ''}`);
  else if (it && three) parts.push(`## Render facts (ThreeD Video node)\nCanvas ${plan.width}x${plan.height} @ ${plan.fps}fps. This scene lasts ${it.duration} frames (${(it.duration / plan.fps).toFixed(2)}s) and frame 0 is its first frame. Nothing is rendered underneath your component: it IS the picture, so it must draw everything (3D scene, background colour, any captions). ${it.audio ? 'The node has its own audio (narration/music from its Media node) that SceneClaw plays over your scene: do NOT add sound, and time the visuals to the transcript when one is given. ' : ''}Wrap the 3D world in <Scene3D> from '../three/Scene3D' (it sets the canvas to ${plan.width}x${plan.height}); the camera aspect is ${(plan.width / plan.height).toFixed(3)}, so frame the subject for that shape.`);
  else if (it && still) parts.push(`## Render facts\nCanvas ${plan.width}x${plan.height}. The template is previewed for ${(it.duration / plan.fps).toFixed(0)}s but it is a still: the picture must not change over time. Nothing is rendered underneath it, so your component must draw the whole picture (give it a background).`);
  else if (it && gen) parts.push(`## Render facts\nCanvas ${plan.width}x${plan.height} @ ${plan.fps}fps. This scene lasts ${it.duration} frames (${(it.duration / plan.fps).toFixed(2)}s); nothing is rendered underneath it, so your component must draw the whole picture (give it a background). Frame 0 is the first frame of the scene.`);
  else if (it) parts.push(`## Render facts\nCanvas ${plan.width}x${plan.height} @ ${plan.fps}fps. ${isTransition(node)
    ? `This is a TRANSITION node: it lasts ${it.duration} frames (${(it.duration / plan.fps).toFixed(2)}s), overlapping the end of the previous video node and the start of the next one. Your component is an overlay shown ABOVE the cross-transition; its frame 0 is the first frame of the transition.`
    : `This scene lasts ${it.duration} frames (${(it.duration / plan.fps).toFixed(2)}s); ${it.floating ? 'the source video is a FLOATING OBJECT that SceneClaw draws on top of everything (see "The node\'s own picture"); nothing is rendered underneath your component, so it must draw its own full background; ' : it.audio && !it.video ? 'the source for this window is AUDIO ONLY (its sound plays, but there is no picture) so your component must provide ALL the visuals; ' : 'the source video for this window is already rendered FULL FRAME underneath your component, unless your scene exports a `picture` box (see "Placing the node\'s own picture"): then the video sits in that box ON TOP and nothing is underneath, so your component must draw its own full background; '}and your component's frame 0 is the start of this node.`}`);
  if (it && !manim && !plain) parts.push(`## Motion must stay bounded for the WHOLE scene\nThe scene runs for all ${it.duration} frames. Any motion driven by the frame number (camera push / zoom / pan / drift, rotation, growth) must be clamped (extrapolateRight: 'clamp') or looped, and timed across the full length: never a formula like scale = 1 + k * frame that keeps growing, and never a design that ends early and leaves the camera running. Check what your values are at the LAST frame (${it.duration - 1}).`);
  if (it && hfx) { const sec = +(it.duration / plan.fps).toFixed(3); parts.push(`## HyperFrames mapping — how the facts above apply to your composition
You write ${sceneRel}: ONE HyperFrames composition (HTML + CSS + one paused GSAP timeline). SceneClaw lints it with HyperFrames' linter, compiles it, and plays it as this node's overlay, seeking it frame by frame. Wherever this prompt speaks in Remotion terms, use the HyperFrames equivalent:
- "Canvas W x H @ fps", "lasts N frames": the root element is \`<div id="root" data-composition-id="main" data-start="0" data-duration="${sec}" data-width="${plan.width}" data-height="${plan.height}">\` and html, body and #root are exactly ${plan.width}px × ${plan.height}px. Frame f of this node is time f / ${plan.fps} s on your timeline; time 0 is the node's first frame.
- "your component" / "the scene" = your composition. "Transparent root background" = leave html, body and #root with NO background (\`background: transparent\`), so the node's video shows through underneath; give a full background only where the facts above say nothing is rendered under your scene.
- "staticFile('<path>')" = the relative path \`assets/<path>\` (assets/assets/logo.png, assets/examples/x.png, assets/videos/clip.mp4, assets/global/brand.svg): the composition's assets/ folder is the project's public folder. Never a leading "/", never http(s) URLs.
- "export const picture = { … }" = the same object as JSON in \`<script type="application/json" id="sceneclaw-picture">{ "left": 0.03, "bottom": 0.04, "width": 0.28 }</script>\` (no export, no JS). Leave it out to keep the picture full frame.
- Fonts: system families (sans-serif, serif, system-ui…) or an @font-face to a font file in the project (assets/assets/<font>.woff2); SceneClaw inlines it. No web fonts from a CDN.
- Sound: no <audio> in the composition and any <video> muted: SceneClaw mixes the node's audio and music itself. Sound EFFECTS are yours to place: "<Sequence from={FRAME}><Audio src={staticFile('sfx/…mp3')} volume={0.5} /></Sequence>" = an entry in \`<script type="application/json" id="sceneclaw-sfx">[{ "src": "sfx/<provider>/<pack>/<cue>.mp3", "at": 1.1, "volume": 0.5 }]</script>\` ("at" in seconds on your timeline; no assets/ prefix). Add every sound effect the design plan times.`); }
  if (it?.chroma && !gen && !manim && !isTransition(node)) { // a Filter (chroma key) is on this node: the picture under the scene is a keyed subject the agent cannot otherwise see
    const sj = subjectInfo(projectDir(project.id), it, plan.fps, plan.width, plan.height);
    parts.push(`## Keyed footage under your scene\nThe picture beneath your component is a green-screen video that SceneClaw has already keyed: the screen is removed (transparent, shown over black) and only the SUBJECT is visible, drawn on the canvas with object-fit: contain. Your component is drawn ABOVE it, so design AROUND the subject: never cover it, and place text, graphics and effects relative to where it is. Do not try to draw the subject, key it, or reproduce it. (This applies while the picture is full frame. If you place it with \`export const picture\` (see "Placing the node's own picture"), it is drawn in that box ON TOP of your scene instead, and the positions below do not apply.)${sj ? `\n\n${sj.text}\nThe subject moves between these samples; keep your layout clear of its box with a margin.${sj.image ? `\n\nRead this image to see the keyed subject (grey = transparent): ${sj.image} (relative to the project folder; the canvas is the same shape).` : ''}` : '\n\nThe subject position could not be measured: keep the centre of the frame clear and use the sides, top and bottom for your content.'}`);
  }
  if (!lean && !gen && d.in == null && !isTransition(node)) parts.push('Note: no in/out marks were set, so this node is the WHOLE media file (and its whole transcript, if any). Precision is lower than with a marked window.');
  const earlier = earlierOutputs(project, nodeId, agentId).filter((o) => (Array.isArray(agentDef?.inputsFrom) ? agentDef.inputsFrom.some((k) => o.startsWith(`### Output from agent "${k}"`)) : tr.transcript || /^### Output from agent "research"/.test(o))); // transcript-blind agents only get research notes (design plans were derived from the transcript)
  if (earlier.length) parts.push(`## Work already done by other agents on this node${agentDef?.producesScene ? ' — the design plan is the creative direction for THIS node: it already includes this node\'s own instructions, so where it conflicts with the project-wide instructions, the plan wins — EXCEPT the user\'s explicit instructions about placement (e.g. "place the narrator bottom left"), wherever they are attached (this node or Start): those always win, over the plan and over a template\'s open space' + (eff.templates.length ? '. A Template is attached to this node (see the Template section below): it is your STARTING POINT. Apply the design plan (its scenario, beats, content, timing and sound) as fully as you can ON TOP of the template, taking the best of the plan while adhering to the template and to this node\'s own Prompt. Never mess with the template: do not break, restyle, move or remove what it defines; a starting-point template only gets its placeholders filled (see its mode below). Where the plan asks for something the template does not allow, adapt the plan to the template, not the template to the plan: the plan decides what happens in the scene, the template and the user\'s Prompt decide how it looks and what stays untouched' : '') : ''}\n${earlier.join('\n\n')}`);

  const src = path.join(projectDir(project.id), sceneRel);
  if (!lean && getAgent(agentId)?.producesScene && fs.existsSync(src)) {
    const code = fs.readFileSync(src, 'utf8');
    if (regenerate) parts.push(`## Regenerate this scene\nThis is a fresh generation, not a tweak. The design plan, prompts and context in this message are the CURRENT truth and may differ from what the existing scene shows (look, colours, logo, structure, timing, content). Rebuild the scene so it matches them. The previous version (${code.length} chars) was moved to .prev-scenes/${nodeId}.${sceneExt} and ${sceneRel} does not exist right now. The old file is only a source of reusable code (helpers, sound placement, timing helpers): Read it if useful (it is long, so read it in chunks with offset and limit), then Write the new complete file to ${sceneRel} and replace anything that no longer matches. Do not keep the old look just because it was there.`);
    else parts.push(code.length <= 6000
      ? `## Current implementation (${sceneRel}) — revise it rather than starting over; it is complete below, do NOT Read it again\n\`\`\`${manim ? 'python' : hfx ? 'html' : 'tsx'}\n${code}\n\`\`\``
      : `## Current implementation\nThe current scene is ${sceneRel} (${code.length} chars, ${code.split('\n').length} lines). Read it ONCE, then change it with small targeted Edit calls. Use Write for the whole file only when asked for a redesign.`);
  }
  if (feedback) {
    let when = '';
    if (feedbackAt && Number.isFinite(+feedbackAt.start)) { // seconds from the START OF THIS NODE (frame 0 of the scene)
      const fps = plan.fps; const a = +feedbackAt.start; const b = Number.isFinite(+feedbackAt.end) && +feedbackAt.end > a ? +feedbackAt.end : null;
      when = b
        ? `\n\nThis feedback is about a span of the scene: ${fmt(a)} → ${fmt(b)} from the start of this node (frames ${Math.round(a * fps)} → ${Math.round(b * fps)} at ${fps}fps${it ? `, of ${it.duration} frames` : ''}). Change what happens during that span and keep everything else exactly as it is.`
        : `\n\nThis feedback is about ONE SINGLE FRAME: frame ${Math.round(a * fps)} (${fmt(a)} from the start of this node, at ${fps}fps${it ? `, of ${it.duration} frames` : ''}). Fix exactly what is visible on that frame (and only what is needed to fix it); keep everything else exactly as it is.`;
    }
    parts.push(`## User feedback on the previous result — address this\n${feedback}${when}`);
    if (framePath && frameNote) parts.push(`## The frame the user pointed at\n${frameNote} View it with the Read tool: ${framePath}`);
    else if (framePath) parts.push(`## The frame in question\nThis image is the CURRENT render of that exact frame, with the source video, the scene and any overlays composited as the user sees them. View it with the Read tool before changing anything: ${framePath}`);
  }

  if (agentDef?.requiresContext && !(eff.prompt || eff.context || eff.contextImages.length || eff.links.length || eff.shared.context || eff.shared.contextImages.length || eff.shared.links.length)) throw Object.assign(new Error(`${agentDef.name} needs something to write from: attach a Prompt or a Context node to THIS node (a Context node on Start also counts).`), { status: 400 });
  // Skills an agent always gets (agent.autoSkills, e.g. the Remotion best-practices router). Only the entry file is injected;
  // its links are absolute paths the agent Reads on demand.
  const autoRefs = (agentDef?.autoSkills || []).filter((r) => !lean);
  const auto = skillBlocks(project, autoRefs.map((r) => [r, true]));
  if (auto.length && manim) stable.push(`## Built-in skill for this agent — Manim best practices (consult on demand)\nIt points to reference files and examples by absolute path: open ONLY the ones relevant to this scene with the Read tool (visual direction, animation recipes, mobjects…). It was written for a standalone workflow: ignore its instructions about asking the user, installing Manim, choosing output folders, rendering, inspecting video or delivering files. SceneClaw renders your script itself (with the resolution and length above) and will report any error back to you. You only write ${sceneRel}.\n\n${auto.join('\n\n')}`);
  else if (auto.length) stable.push(`## Built-in skills for this agent — consult them while working\n${agentDef?.producesScene
    ? 'They point to reference files by absolute path: open ONLY the ones relevant to this scene with the Read tool. Ignore any instruction about creating a project, starting Studio, opening a browser or rendering: SceneClaw does that. You write one scene file.'
    : 'Use them as CREATIVE reference only (pacing, composition, motion style, effects, what makes motion graphics look premium). They point to reference files by absolute path: open only the ones that fit. Ignore any instruction to ask the user questions, write code or HTML, export or render: you only describe the design in words.'}\n\n${auto.join('\n\n')}`);
  if (three) { const lib = packBrief(); stable.push(`## 3D model library (the user's GLB pack)\nReal models you can load with <GlbAsset src="…" size={…} /> from '../three/GlbAsset' instead of building recognisable objects from boxes and spheres. Files the user attached as Assets (assets/<name>.glb) are listed under "Assets available". The user's pack holds these, ready to use (path — contents):\n${lib || '(the pack is empty: build the objects from drei/three geometry with good materials)'}\nUse ONLY paths from these lists, or a model you download with the 3d-assets tools (see the agent instructions). Never invent a path or a URL. There is no network at render time.`); }
  if (!gen && !lean && agentDef && !agentDef.producesScene && node.data?.engine === 'hyperframes') parts.push('## This node is a Hyperframe Video node\nIts overlay is built with HyperFrames (HTML, CSS and GSAP on a seekable timeline) instead of React: everything a web page can draw is available (rich typography, SVG, CSS gradients, masks and blend modes, GSAP eases and staggers, kinetic type). Plan it like any overlay of this video; the Hyperframe Agent implements it.');
  if (!gen && !lean && agentDef && !agentDef.producesScene && isThreeNode(node)) parts.push('## This node is a ThreeD Video node\nIts picture is a real-time 3D scene (react-three-fiber) rendered frame by frame, not a 2D overlay. Plan it as a 3D shot: the objects (prefer real GLB models over primitive shapes), their layout in space, the camera path (orbit, dolly, rack focus), lighting and mood, post effects (bloom, depth of field, ambient occlusion), and what happens when. A scene-writing 3D agent follows your plan.');
  const noBrand = lean || agentDef?.brand === false;
  const brand = noBrand ? '' : eff.shared.brand?.[0] ? brandPrompt(eff.shared.brand[0]) : ''; if (brand) stable.push(brand); // brand comes only from Brand nodes (Start = every node)
  const nodeBrand = noBrand || !eff.brand?.length ? '' : brandPrompt(eff.brand[0], '## Brand for THIS node — overrides the Start brand where they differ'); if (nodeBrand) parts.push(nodeBrand);
  // The sound-effect catalogue is long: send it only when sound is attached (Sound Pack / legacy SFX node) or asked for in the text.
  const sfxNodes = eff.sfxPacks.length + eff.sfx.length + eff.shared.sfxPacks.length + eff.shared.sfx.length;
  const wantsSound = sfxNodes > 0 || /\b(sounds?|sfx|audio|whoosh|swoosh|click|ding|chime|sting|beep|boom|riser|noise|soundtrack)\b/i.test([eff.prompt, eff.shared.prompt, eff.context, eff.shared.context, feedback].filter(Boolean).join(' '));
  const sfxText = lean || !wantsSound ? '' : sfxPrompt(project, eff, { design: plain }); if (sfxText) stable.push(sfxText);
  const sh = eff.shared;
  if (sh.prompt) stable.push(`## Project-wide instructions (from the Start node — they apply to every node)\n${sh.prompt}`);
  const dup = new Set(autoRefs); // a skill already injected as a built-in skill must not be sent twice
  const skills = skillBlocks(project, [...sh.skills.filter((r) => !dup.has(r)).map((r) => [r, true]), ...eff.skills.filter((r) => !sh.skills.includes(r) && !dup.has(r)).map((r) => [r, false])]);
  if (skills.length) stable.push(`## Skills — follow these procedures and conventions\n${skills.join('\n\n')}`);
  // Context = background information (what this is about), not instructions. Shared (Start) first, then this node's own.
  const ctxText = [sh.context && `### Shared (from Start)\n${sh.context}`, eff.context && `### This node\n${eff.context}`].filter(Boolean).join('\n\n');
  if (ctxText) parts.push(`## Background context — information about the subject, NOT instructions; use it to understand what the video is about\n${ctxText}`);
  const ctxImgs = [...new Set([...sh.contextImages, ...eff.contextImages])];
  if (ctxImgs.length) parts.push(`## Context images — screenshots / pasted material that explains the subject (view them with the Read tool)\n${ctxImgs.map((r) => `- ${abs(r)}`).join('\n')}`);
  const links = [...new Set([...sh.links, ...eff.links])];
  if (links.length) parts.push(`## Reference links provided by the user (open and read each one if you can; notes from a Research node attached as Context already cover them)\n${links.map((u) => `- ${u}`).join('\n')}`);
  if (sh.examples.length) parts.push(`## Shared reference images for every node (view them with the Read tool)\n${sh.examples.map((r) => `- ${abs(r)}`).join('\n')}`);
  if (sh.assets.length) parts.push(`## Shared assets for every node${plain ? ' (refer to them by file name)' : hfx ? ' (in your composition: assets/<path>)' : " (in the project: staticFile('<path>'))"}\n${sh.assets.map((r) => `- ${r}  (${abs(r)})${glbNote(r)}`).join('\n')}`);
  const brief = (n) => `"${nodeTitle(n)}" (${isTransition(n) ? 'transition' : 'video'})${n.data?.in != null && n.data?.out != null ? `, ${fmt(n.data.in)} → ${fmt(n.data.out)}` : ''}${effective(project, n, agentId, lean).prompt ? ` — intent: ${effective(project, n, agentId, lean).prompt.replace(/\s+/g, ' ').slice(0, 220)}` : ''}`;
  if (!lean && (prev || next)) parts.push(`## Neighbouring nodes (for continuity)\n${prev ? `- Before: ${brief(prev)}\n` : ''}${next ? `- After: ${brief(next)}` : ''}`.trimEnd());
  // Planning agents (Visual Design Agent…) must see the node's Template too: they write the plan the scene agent follows, so a plan made without it
  // describes a different look and overrides the template.
  if (!gen && !lean && !manim && !agentDef?.producesScene && eff.templates.length) {
    const ts = eff.templates.map((t) => { const c = templateCode(t); return c && { ...c, use: t.use, static: t.static }; }).filter(Boolean);
    const mode = (t) => (t.use === 'components' ? 'a COMPONENT LIBRARY: its components, background and effects are reused exactly as written, but this node gets its own layout and content built from them' : t.use === 'base' ? 'a STARTING POINT: its look is fixed, its placeholders get this node\'s content, new content goes only into its open space' : t.static ? (t.use === 'example' ? 'a STATIC EXAMPLE of the visual look' : 'a STATIC base: its look is used exactly, motion is added on top') : t.use === 'example' ? 'an EXAMPLE of what should be done' : 'ready-made code used AS IT IS');
    if (ts.length) parts.push(`## Template attached to this node — your plan MUST build on it\nThe user attached ${ts.length > 1 ? 'templates' : (ts[0].lang === 'html' ? 'a HyperFrames template' : 'a Remotion template')} to this node (${ts.map((t) => `“${t.label}”: ${mode(t)}`).join('; ')}). The scene agent that follows your plan will be bound to ${ts.length > 1 ? 'them' : 'it'}, so do NOT invent a different look: ${ts.every((t) => t.use === 'components') ? `keep ${ts.length > 1 ? 'their' : 'its'} components, typography, colours, shapes, effects and motion style; the layout is yours to plan from them` : `keep ${ts.length > 1 ? 'their' : 'its'} layout, typography, colours, shapes, motion style and pacing, and plan only how this node's content (its Prompt, transcript and duration) fills it`}. ${ts.some((t) => t.use === 'base') ? 'A STARTING-POINT template keeps its look exactly (fonts, sizes, colours, positions, shapes, images, backgrounds, animation, timing, sounds): only its PLACEHOLDERS change (sample text, dots or dummy list items, "Lesson name"-style labels, sample numbers), filled with this node\'s real content, and it may leave some area free for new content (often the middle of the frame, not always). FIRST work out from its code which parts are placeholders and where any open space is (positions, sizes, comments; the node\'s Prompt may name the region), then plan what fills the placeholders and what goes into the open space (content, structure, motion and timing against the transcript), in the template\'s style. Never plan a new background, frame or full-screen layer over the template. Say clearly which placeholders and region you use. ' : ''}${ts.some((t) => t.use === 'components') ? 'A COMPONENT-LIBRARY template is NOT a finished scene to copy: plan THIS node\'s own layout, content and sequence, built ONLY from the template\'s own pieces (its background, panels/cards, text styles, icons, effects such as blur/glass/glow, and its motion patterns). First list from its code which components and effects exist, then plan which ones each part of this node uses, how many times, where on the frame and when (against the transcript). Their look stays exactly as the template draws them: do not plan restyled, recoloured or resized-in-proportion variants or new kinds of element in another style; where this node needs something the template has no component for, plan it as a combination of the template\'s pieces, in its style. ' : ''}${ts.some((t) => !t.static && !['example', 'base', 'components'].includes(t.use)) ? 'Where a template is used AS IT IS, plan nothing that changes it: say so, and only list the tweaks the node\'s Prompt asks for. ' : ''}Read the code below as the reference.\n${ts.map((t) => `### ${t.label}\n\`\`\`${t.lang || 'tsx'}\n${t.code}\n\`\`\``).join('\n\n')}`);
  }
  // Template sub-node: a saved SceneClaw clip or pasted Remotion code the scene agent must apply as it is. Only scene-writing agents get it.
  if (!gen && hfx && eff.templates.length) { // Hyperframe Agent: a Remotion template cannot be used as code: its look (and, for "as it is", its motion and text) is ported to HyperFrames
    const tpl = eff.templates.map((t) => { const c = templateCode(t); return c && { ...c, use: t.use }; }).filter(Boolean);
    const how = (t) => (t.use === 'example' ? 'an EXAMPLE of the kind of scene wanted: study it and build this node in that spirit' : t.use === 'components' ? 'a COMPONENT LIBRARY: rebuild its pieces (cards, titles, badges, lists) with the same look and arrange them for this node' : t.use === 'base' ? 'the STARTING POINT: keep its look exactly, fill its placeholders with this node\'s content' : t.static ? 'the BASE VISUAL LOOK (background, layout, type, colours): keep it exactly, add this node\'s content and motion' : 'to use AS IT IS: reproduce its layout, styling, animation, timing and text exactly');
    if (tpl.length) parts.push(`## Template${tpl.length > 1 ? 's' : ''} attached — Remotion code to PORT to HyperFrames\nThe user attached ${tpl.length > 1 ? 'templates' : 'a template'} written for Remotion (React). You cannot import or run it: rebuild what it shows in your composition with HTML, CSS and GSAP (interpolate / spring → GSAP tweens and eases at the same times; frame numbers → seconds at ${plan.fps} fps; staticFile('x') → assets/x).\n${tpl.map((t) => `### ${t.label} — ${how(t)}${t.lang === 'html' ? ' (already HyperFrames: reuse its markup, styles and timeline directly, adapted to this node\'s size and length)' : ''}\n\`\`\`${t.lang || 'tsx'}\n${t.code}\n\`\`\``).join('\n\n')}`);
  }
  if (gen ? !lean : (agentDef?.producesScene && !manim && !three && !hfx)) { // Template Generator: the same block for both languages
    const tpl = eff.templates.map((t) => { const c = templateCode(t); return c && { ...c, use: t.use }; }).filter(Boolean);
    const base = gen ? [] : tpl.filter((t) => t.use === 'base'); const lib = gen ? [] : tpl.filter((t) => t.use === 'components'); const rest = tpl.filter((t) => t.use !== 'base' && t.use !== 'components'); // components: a library, reused as written, own layout // "starting point": kept untouched, the agent fills the open space
    const asIs = gen ? [] : rest.filter((t) => !t.static && t.use !== 'example'); const ex = gen ? [] : rest.filter((t) => !t.static && t.use === 'example');
    const stAs = gen ? [] : rest.filter((t) => t.static && t.use !== 'example'); const stEx = gen ? [] : rest.filter((t) => t.static && t.use === 'example'); // static: the look only, no motion / length
    const block = (t) => `### ${t.label}\n\`\`\`${t.lang || 'tsx'}\n${t.code}\n\`\`\``;
    if (gen && tpl.length) parts.push(`## Base template${tpl.length > 1 ? 's' : ''} — derive the new template from ${tpl.length > 1 ? 'these' : 'this'}\nThe user attached existing template${tpl.length > 1 ? 's' : ''} (each code block says its language: tsx = Remotion, html = HyperFrames). The new template is written in ${fw}: port a base written in the other language (rebuild it; never import or paste it across). The new template must be DERIVED from ${tpl.length > 1 ? 'them' : 'it'}: keep the structure, look, typography, colours, motion style and quality of ${tpl.length > 1 ? 'the base templates (combine their best qualities where there are several, as the Prompt directs)' : 'the base template'}, and apply the changes the Prompt and Context ask for. Do not change what the user did not ask to change. The new template has its own length (see below): retime animations to fit it. Write a complete new scene file; do not paste ${tpl.length > 1 ? 'a base' : 'the base'} unchanged. ${agentDef?.producesScene ? '' : 'You only plan the design (no code): describe what changes and what stays the same, in plain language.'}\n${tpl.map(block).join('\n\n')}`);
    if (gen && tpl.some((t) => t.static)) parts.push(`## Note on static base templates\nA base marked "static" only shows the base visual look (no motion, no timing). Take its look exactly as described above; ${still ? 'the new template is static too: keep it a still design.' : 'the motion and timing of the new template are yours to design for its own length.'}`);
    if (stAs.length) parts.push(`## Static template — use this visual design AS IT IS\nThe user supplied a STATIC Remotion template for this node: it defines the base visual look only (background, layout, typography, colours, shapes, logo placement and reusable components) and has no motion or timing of its own. Build src/scenes/${nodeId}.tsx on top of this code: keep its look EXACTLY (same layout, styling, colours, fonts, sizes and components; reuse its code verbatim where you can, do not redesign or "improve" it), fill it with this node's own content, and add the motion this node needs over its full duration (entrances, emphasis, transitions between its parts). It must default-export the scene component and must not call registerRoot or declare a <Composition>. Where the design plan conflicts with the template's look, the template wins.\n${stAs.map(block).join('\n\n')}`);
    if (stEx.length) parts.push(`## Static template — an EXAMPLE of the visual look\nThe template below is STATIC: it shows the look wanted for this node (background, layout, typography, colours, shapes, components), not motion or timing. Build THIS node's scene in the same visual style and at the same quality, with this node's own content, and design the motion yourself for the node's duration. Reuse its code freely (copying components is fine), but replace its sample text and data. Where this node's prompt conflicts with the example, the prompt wins.\n${stEx.map(block).join('\n\n')}`);
    if (base.length) parts.push(`## Template — the STARTING POINT of this scene: fill its placeholders, never change its look
The user supplied a Remotion template as the starting point of this node. Its LOOK is final: the user designed it and it must stay exactly as it is. What it leaves open is its PLACEHOLDERS (sample text, dots or dummy list items, labels like "Lesson name" or "Title here", sample numbers or data) and, often, some free area (the middle of the frame, a side, a band, a corner or an empty slot) for this node's own content. Build src/scenes/${nodeId}.tsx as follows:
1. Start from the template code below, unchanged.
2. FILL THE PLACEHOLDERS with this node's real content (from its Prompt, the design plan and the transcript). You MAY change: the text of strings and labels, the items of a list and how many there are (render extra items with the template's own item markup and spacing), and sample data. Keep each placeholder's styling exactly: the same element, font, size, weight, colour, position and animation; if real text is longer than the sample, wrap it or use the room the template leaves, never shrink, restyle or move the template's elements.
3. DO NOT CHANGE THE LOOK unless this node's Prompt or the user's feedback explicitly asks for that specific element: fonts, font sizes and weights, colours, gradients, positions, sizes, spacing, alignment, shapes, SVG paths, images and logos, backgrounds, animation, timing and sound effects all stay exactly as written. Do not remove, re-time, re-order or "improve" anything, and keep its imports and constants (add your own beside them).
4. NEW CONTENT goes only into free space: find it from the template's coordinates, comments and empty containers, or use the region the Prompt names. Put it in its own absolutely positioned wrapper (in its own <Sequence> if it appears at a given time) so it never overlaps, covers or pushes the template's elements. The template is the bottom layer of the scene: never draw a new background, frame, panel or full-screen layer over it. Match its fonts, colours and spacing.
5. The user's explicit placement instructions (e.g. where the narrator video goes) win over the template's free space: follow them, and do not move or resize the template to make room.
6. Timing: the template's own animation plays as written; time your content to this node's duration and its transcript. It must default-export the scene component and must not call registerRoot or declare a <Composition>. Where the design plan conflicts with the template's look, the template wins. Feedback on this node adjusts the placeholders and YOUR content; it changes the template's look only when it explicitly names that element.
${base.map(block).join('\n\n')}`);
    if (lib.length) parts.push(`## Template — a COMPONENT LIBRARY: reuse its components exactly as written, compose this node's own scene from them
The user supplied a Remotion template as the component library for this node. It is NOT the scene to copy: this node gets its OWN layout, content and sequence (from its Prompt, the design plan and the transcript), built from the template's own pieces. Build src/scenes/${nodeId}.tsx as follows:
1. Copy the template's components, helpers, constants and imports into the scene VERBATIM: background, panels/cards/windows, text styles, icons, shapes, effects (blur, glass, glow, gradients, noise, shadows), easing and animation helpers. Do NOT restyle them: same colours, opacities, blur radii, borders, radii, shadows, fonts, weights and proportions. Pass them new props (text, items, numbers, position, size, delay) the way the template already does; if a component hard-codes its sample text or position, add a prop for it rather than editing its look.
2. Use the template's background and global effects as the scene's background, exactly as written${lib.some((t) => !t.static) ? ', with their own animation' : ''}.
3. Compose THIS node's layout yourself: which components appear, how many, where and when. Do not reproduce the template's own composition, sample text or sample data unless this node's content happens to match it.
4. Anything this node needs that the template has no component for: build it from the template's components and style tokens (its colours, fonts, radii, blur, spacing), never a new visual style.
5. Motion: ${lib.some((t) => t.static) ? 'a static template has no motion of its own: animate the components over this node\'s full duration in a way that suits their look (entrances, emphasis, exits).' : 'reuse the template\'s own entrance/exit and motion patterns for its components, retimed to this node\'s duration and transcript.'} Timing comes from this node, not from the template's length.
6. It must default-export the scene component and must not call registerRoot or declare a <Composition>. Where the design plan conflicts with the components' look, the template wins; where it conflicts with the template's layout, the plan and this node's Prompt win.
${lib.map(block).join('\n\n')}`);
    if (asIs.length) parts.push(`## Template — use this Remotion code AS IT IS\nThe user supplied ready-made Remotion code for this node. Write it to src/scenes/${nodeId}.tsx VERBATIM: keep its layout, styling, animation, timing and text exactly as written. Do NOT redesign, restyle, simplify or "improve" it, and do NOT follow the design plan where it conflicts with this code. Change only what is strictly needed for it to work as this node's scene: it must default-export the scene component, must not call registerRoot or declare a <Composition>, and any hard-coded duration/size must be left alone unless it would break rendering. Any prompt or feedback on this node tells you what to tweak on top of the template; otherwise change nothing.\n${asIs.map(block).join('\n\n')}`);
    if (ex.length) parts.push(`## Template — an EXAMPLE of what should be done\nThe template below contains an example of what should be done in this node: it shows the kind of scene wanted (structure, composition, typography, colours, motion style, pacing, effects). Study it and build THIS node's scene in the same spirit and at the same quality, adapted to this node's own prompt, content, duration and canvas. KEEP ITS VISUAL IDENTITY: the same layout, typography, colour palette, shapes, motion style and pacing; the design plan above decides only what content goes into it, not a different look. Reuse its structure and techniques freely (copying parts of its code is fine), but do not paste it unchanged: replace its example text, data and media with this node's content. Where this node's prompt conflicts with the example, the prompt wins; where the design plan conflicts with the example, the example wins.\n${ex.map(block).join('\n\n')}`);
  }
  // The node's picture as the timeline plays it: its own video, or (audio media + Filter) the video of the Media node on the Filter.
  const ownPic = it && !gen ? (String(it.video || '').startsWith('videos/') ? it.video.slice(7) : null) : node.data?.videoFile && !/\.(mp3|wav|m4a|aac|ogg|oga|flac|opus)$/i.test(node.data.videoFile) ? node.data.videoFile : null;
  const picFile = !gen && !manim && !three && !isTransition(node) ? ownPic : null;
  if (picFile && !lean) {
    let dims = ''; try { const pr = probe(path.join(projectDir(project.id), 'videos', picFile)); dims = ` The footage is ${pr.width}x${pr.height} (${(pr.width / pr.height).toFixed(2)}:1).`; } catch { /* unknown */ }
    if (it?.floating) parts.push(`## The node's own picture: a Floating Object\nThe attached video ${plain ? '' : '(the narrator) '}is a FLOATING OBJECT: SceneClaw draws it on top of everything, at a position, size and shape the user sets by hand in the preview and may change at any time. It is not part of your ${plain ? 'design' : 'scene'}: do not plan or leave space for it, do not ${plain ? 'describe a frame, card or window for it' : 'export \`picture\`, and do not draw a frame, card or window for it'}, and do not place it or move it even if a prompt mentions its position (the user drags it). Nothing is rendered underneath the ${plain ? 'design' : 'scene'}: ${plain ? 'plan' : 'draw'} a full background and use the whole frame.${dims}`);
    else {
    const keyedPic = !!(mediaFilterOf(project, attachmentsOf(project, nodeId).find((a) => a.type === 'media' && a.data?.file)));
    if (plain) parts.push(`## The node's own picture\nThe attached video ${keyedPic ? '(its background is removed, so it is a cut-out subject) ' : ''}is the node's picture. By default it fills the frame behind the design, but it can be placed anywhere (a corner, the centre, a side or a half, small or large) and the design built around it; any position or size request means a placed box, and only "full frame" / "as the background" keeps it full frame: if the user's prompt (on this node or on Start) asks for a position, plan the layout with the picture there: that instruction wins over a template's free space. A placed picture is drawn ON TOP of the scene in a box (a corner box is about 28% of the frame width, 3% from the side and 4% from the top or bottom; a centred box is about 45% wide, in the middle): plan nothing important there, and no frame, window or background for it.${dims}`);
    else parts.push(`## Placing the node's own picture
The attached video ${keyedPic ? '(background already removed) ' : ''}is the node's own picture. SceneClaw draws it FULL FRAME underneath your scene unless your scene file exports where it goes. Whenever the user's Prompt (on this node or on Start) asks for a position or size, e.g. "narrator bottom left", ${hfx ? `declare it in ${sceneRel} (the sceneclaw-picture JSON block, see "HyperFrames mapping")` : `export it from src/scenes/${nodeId}.tsx`}, and that instruction wins over the design plan and over any template's free space. Use these exact boxes so every node matches: bottom left \`export const picture = { left: 0.03, bottom: 0.04, width: 0.28 };\`, bottom right \`{ right: 0.03, bottom: 0.04, width: 0.28 }\`, top left \`{ left: 0.03, top: 0.04, width: 0.28 }\`, top right \`{ right: 0.03, top: 0.04, width: 0.28 }\`, centre / middle \`{ center: true, width: 0.45 }\`, left or right middle \`{ left: 0.03, top: 'center', width: 0.4 }\` / \`{ right: 0.03, top: 'center', width: 0.4 }\`, top or bottom centre \`{ left: 'center', top: 0.04, width: 0.35 }\` / \`{ left: 'center', bottom: 0.04, width: 0.35 }\` (fractions of the frame; \`'center'\` centres the box on that axis; change width only if the Prompt asks for a size, e.g. small 0.2, large 0.6, half 0.5; with only a width the footage keeps its shape). Any position or size request in the Prompt (centre, middle, a side, a half, small, large…) means a placed box: only "full frame", "full screen" or "as the background" means leaving it full frame without an export.${dims}
A placed picture is drawn ON TOP of your scene, in that box. So: keep important content out of the box, and do NOT draw a frame, card, window, cut-out or background for the picture (SceneClaw draws it; anything you put there is covered), and never move or resize a template's elements to make room. Without the export the picture stays full frame, under your scene.`);
    }
  }
  if (eff.examples.length) parts.push(`## Reference example images (view them with the Read tool)\n${eff.examples.map((r) => `- ${abs(r)}`).join('\n')}`);
  const floatRefs = it && !gen && !three ? floatAssetsOf(project, node) : [];
  if (floatRefs.length && !lean) parts.push(hfx
    ? `## Floating assets (the user places them)\nThese visual files float above the whole video: SceneClaw draws them itself, at the position and size the user drags them to in the preview. Do NOT draw them in your composition and leave the layout as if they were not there:\n${floatRefs.map((r) => `- ${r}`).join('\n')}`
    : plain
    ? `## Floating assets (the user places them)\nThese visual files float above the whole video: the user drags and resizes them in the preview, so their position and size are NOT yours to plan (leave the layout as if they were not there). You may give them motion (an entrance, a pulse, a fade, a spin) and timing:\n${floatRefs.map((r) => `- ${r}`).join('\n')}`
    : `## Floating assets — use <FloatingAsset>\nThese visual files are FLOATING OBJECTS: SceneClaw draws them above everything, at the position and size the user drags them to in the preview (kept across regenerations). If you show one, render it ONLY with the helper (it already exists, never rewrite it): \`import { FloatingAsset } from '../FloatingAsset';\` then \`<FloatingAsset src="assets/logo.png" at={{ x: 0.04, y: 0.05, w: 0.15 }} style={{ opacity, transform: 'scale(' + s + ') rotate(' + r + 'deg)' }} />\`. src is the project path exactly as listed. \`at\` (fractions of the frame: x / y = top-left corner, w = width; height follows the file's shape) is only your first suggestion: the user's box always wins. Animate it ONLY through \`style\` (opacity, transform: scale / rotate / small translate, filter) and timing (mount it inside a <Sequence> for an entrance or an exit, drive values with useCurrentFrame / interpolate / spring): never give it left / top / width / height (they are ignored), never draw these files with <Img>, and do not lay out other content around them. A floating asset your scene does not render is still shown, still, for the whole node.\n${floatRefs.map((r) => `- ${r}`).join('\n')}`);
  if (eff.assets.length) parts.push(`## Assets available${plain ? ' (refer to them by file name)' : hfx ? ' (in your composition: assets/<path>)' : " (in the project: staticFile('<path>'))"}\n${eff.assets.map((r) => `- ${r}  (${abs(r)})${glbNote(r)}`).join('\n')}`);
  const audio = [...eff.music.map((m) => `- Background track ${m.file}${m.span === 'node' ? ' (this node only)' : ' (continues to the end of the video)'}, fades ${m.fadeInSec ?? 0}s in / ${m.fadeOutSec ?? 0}s out`), ...eff.sfx.map((x) => `- Sound effect ${x.file} at ${x.atSec ?? 0}s`)];
  if (!lean && audio.length) parts.push(`## Audio already placed on this node (do not recreate it; time visuals to it)\n${audio.join('\n')}`);
  return { stable: stable.join('\n\n'), volatile: parts.join('\n\n') };
}

