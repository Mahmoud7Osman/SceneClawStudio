// Builds the user prompt for an agent from a node + its neighbours. Adding a new node field? Add a line here.
import { getTool } from './toolbox.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { projectDir } from './storage.js';
import { planTimeline, orderNodes, needsGeneration, probe } from './compose.js';
import { attachmentsOf, isTransition, isTerminal, effective, nodeTitle, refPath, ATTACH_LABEL } from './graph.js';
export { needsGeneration };
import { parseTranscript, sliceTranscript } from './transcript.js';
import { brandPrompt } from './brand.js';
import { getAgent } from './agents.js';
import { sfxPrompt, packFor } from './sfx.js';

const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;

// Fingerprint of everything that influences what an agent produces for a node (used to skip unchanged nodes).
export function nodeHash(project, node) {
  const d = Object.fromEntries(Object.entries(node.data || {}).filter(([k]) => !k.startsWith('_') && k !== 'duration'));
  return crypto.createHash('sha1').update(JSON.stringify([node.type, d, effective(project, node), attachmentsOf(project, node.id).concat(attachmentsOf(project, project.nodes.find((x) => x.type === 'start')?.id)).map((a) => [a.id, a.data?.agents]), packFor(project, effective(project, node)), project.settings?.sfx?.agents !== false])).digest('hex').slice(0, 12); // includes attached nodes
}

// The transcript that belongs to the node's media. A transcript that is clearly longer than the media (e.g. left over from a
// previously used file) is replaced by one named like the media ("talk.srt" for "talk.wav") or ignored, never fed to agents.
const stem = (f) => path.basename(String(f || '')).replace(/\.[^.]+$/, '');
function transcriptFor(project, d0) {
  if (!d0.transcriptFile) return null;
  // No in/out marks = the node is the WHOLE media file (as the timeline plan treats it), so it gets the whole transcript.
  const dur = d0.duration || (d0.videoFile ? probe(path.join(projectDir(project.id), 'videos', d0.videoFile)).duration : null) || undefined;
  const d = { ...d0, duration: dur }; const tin = d0.in ?? 0; const tout = d0.out ?? dur ?? Infinity;
  const dir = path.join(projectDir(project.id), 'transcripts');
  const parse = (name) => { const f = path.join(dir, path.basename(name)); if (!fs.existsSync(f)) return null; return parseTranscript(fs.readFileSync(f, 'utf8'), path.extname(f), d.duration); };
  const lastEnd = (t) => Math.max(0, ...(t?.segments || []).map((x) => x.end));
  const fits = (t) => !d.duration || lastEnd(t) <= d.duration * 1.15 + 3;
  let parsed = parse(d.transcriptFile);
  if (parsed && !fits(parsed)) {
    const twin = d.videoFile && fs.existsSync(dir) ? fs.readdirSync(dir).find((n) => /\.(srt|vtt|json|txt)$/i.test(n) && stem(n) === stem(d.videoFile)) : null;
    const alt = twin && twin !== d.transcriptFile ? parse(twin) : null;
    parsed = alt && fits(alt) ? alt : null; // otherwise: no transcript is better than the wrong one
  }
  return parsed ? sliceTranscript(parsed, tin, tout) : null;
}

const describeNode = (project, n, { transcript = true, timeline = true, agent, lean = false } = {}) => {
  const d = n.data || {};
  const lines = [`### ${isTransition(n) ? 'Transition' : 'Video'} node "${nodeTitle(n)}" (id: ${n.id})`];
  if (isTransition(n)) lines.push(`Style: ${d.style || 'fade'}${d.direction ? ` (${d.direction})` : ''}, ${d.durationSec ?? 1}s`);
  if (timeline && d.in != null && d.out != null) lines.push(`Timeline: ${fmt(d.in)} → ${fmt(d.out)} of ${d.videoFile || 'video'}`);
  const t = transcript ? transcriptFor(project, d) : null; // some agents (Narrator) must not see what the source audio already says
  const CAP = 24000; // a whole-file transcript can be huge: keep the start and say so
  if (t?.exact && t.segments.length) {
    let used = 0; const kept = []; for (const s of t.segments) { const l = `[${fmt(s.start)} → ${fmt(s.end)}] ${s.text}`; if (used + l.length > CAP) break; used += l.length + 1; kept.push(l); }
    lines.push(`Transcript (timed cues${d.in == null || d.out == null ? ', whole file' : ''}):\n${kept.join('\n')}${kept.length < t.segments.length ? `\n[… transcript cut here to save tokens: ${t.segments.length - kept.length} more cues, up to ${fmt(t.segments[t.segments.length - 1].end)}]` : ''}`);
  } else if (t?.text) lines.push(`Transcript (approximate timing${d.in == null || d.out == null ? ', whole file' : ''}): "${t.text.slice(0, CAP)}${t.text.length > CAP ? ' […cut to save tokens]' : ''}"`);
  const prompt = effective(project, n, agent, lean).prompt; if (prompt) lines.push(`Intent: ${prompt}`); // this node's own prompt only (Start-node prompts are sent once, separately)
  return lines.join('\n');
};

// Latest output of every other agent for this node, so later agents build on earlier ones.
function earlierOutputs(project, nodeId, currentAgent) {
  const dir = path.join(projectDir(project.id), 'outputs');
  if (!fs.existsSync(dir)) return [];
  const latest = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => x.startsWith(`${nodeId}-`) && x.endsWith('.md')).sort()) {
    const key = f.slice(nodeId.length + 1).split('-v')[0];
    if (key !== currentAgent) latest.set(key, f);
  }
  return [...latest].map(([k, f]) => `### Output from agent "${k}"\n${fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 40000)}`);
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
  const src = path.join(dir, 'src/scenes', `${nodeId}.tsx`);
  if (fs.existsSync(src)) parts.push(`## Final Remotion implementation (src/scenes/${nodeId}.tsx)\n\`\`\`tsx\n${fs.readFileSync(src, 'utf8').slice(0, 14000)}\n\`\`\``);
  const files = [...eff.assets, ...eff.examples, ...eff.shared.assets, ...eff.shared.examples];
  if (files.length) parts.push(`## Files used\n${files.map((r) => `- ${r}`).join('\n')}`);
  const skills = skillBlocks(project, [...eff.shared.skills.map((r) => [r, true]), ...eff.skills.map((r) => [r, false])]);
  if (skills.length) parts.push(`## Skills that were already applied\n${skills.join('\n\n')}`);
  return parts.join('\n\n');
}

// Two parts: `stable` = project-level material that is identical for every node (skills, brand, sound pack, project-wide prompt). It goes
// into the SYSTEM prompt so prompt caching can reuse it across nodes and runs; `volatile` = everything about this node and run.
export function buildPrompt(project, nodeId, agentId, opts = {}) { const p = buildPromptParts(project, nodeId, agentId, opts); return [p.volatile, p.stable].filter(Boolean).join('\n\n'); }
export function buildPromptParts(project, nodeId, agentId, { feedback, feedbackAt, regenerate = false } = {}) {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) throw Object.assign(new Error('Node not found'), { status: 404 });
  const d = node.data || {};
  const ordered = orderNodes(project).filter((n) => !isTerminal(n));
  const idx = ordered.findIndex((n) => n.id === nodeId);
  const prev = ordered[idx - 1], next = ordered[idx + 1];
  const abs = (ref) => refPath(projectDir(project.id), ref) || ref;
  const agentDef = getAgent(agentId) || getTool(agentId); const lean = agentDef?.promptProfile === 'text'; // text-only agents (Narrator): no visual / audio-design / render material
  const tr = { transcript: agentDef?.useTranscript !== false, timeline: !lean, agent: agentId, lean };
  const eff = effective(project, node, agentId, lean); // only what is routed to THIS agent (attachment "Send to agents" checklist)
  const parts = [`# Node to work on\n${describeNode(project, node, tr)}`]; const stable = [];
  if (!tr.transcript) parts.push(`## Source material\nThe source audio/video of this node is NOT given to you on purpose: it already contains its own speech and must not be repeated. Base your work ONLY on the Prompt (intent), the Background context, the research notes and the attached files below.`);

  const plan = planTimeline(project); const it = plan.items.find((c) => c.id === nodeId);
  const plain = lean || agentDef?.promptProfile === 'design'; // design agents imagine the video: no Remotion / render mechanics
  if (it && plain) parts.push(`## Length\nThis part of the video lasts ${(it.duration / plan.fps).toFixed(1)} seconds.${plan.width && plan.height ? ` The frame is ${plan.width >= plan.height ? (plan.width === plan.height ? 'square' : 'landscape') : 'portrait'} (${plan.width}×${plan.height}): design the layout for that shape.` : ''}`);
  else if (it) parts.push(`## Render facts\nCanvas ${plan.width}x${plan.height} @ ${plan.fps}fps. ${isTransition(node)
    ? `This is a TRANSITION node: it lasts ${it.duration} frames (${(it.duration / plan.fps).toFixed(2)}s), overlapping the end of the previous video node and the start of the next one. Your component is an overlay shown ABOVE the cross-transition; its frame 0 is the first frame of the transition.`
    : `This scene lasts ${it.duration} frames (${(it.duration / plan.fps).toFixed(2)}s); ${it.audio ? 'the source for this window is AUDIO ONLY (its sound plays, but there is no picture) so your component must provide ALL the visuals; ' : 'the source video for this window is already rendered underneath your component, '}and your component's frame 0 is the start of this node.`}`);
  if (!lean && d.in == null && !isTransition(node)) parts.push('Note: no in/out marks were set, so this node is the WHOLE media file (and its whole transcript, if any). Precision is lower than with a marked window.');
  const earlier = earlierOutputs(project, nodeId, agentId).filter((o) => (Array.isArray(agentDef?.inputsFrom) ? agentDef.inputsFrom.some((k) => o.startsWith(`### Output from agent "${k}"`)) : tr.transcript || /^### Output from agent "research"/.test(o))); // transcript-blind agents only get research notes (design plans were derived from the transcript)
  if (earlier.length) parts.push(`## Work already done by other agents on this node${agentDef?.producesScene ? ' — the design plan is the creative direction for THIS node: it already includes this node\'s own instructions, so where it conflicts with the project-wide instructions, the plan wins' : ''}\n${earlier.join('\n\n')}`);

  const src = path.join(projectDir(project.id), 'src/scenes', `${nodeId}.tsx`);
  if (!lean && getAgent(agentId)?.producesScene && fs.existsSync(src)) {
    const code = fs.readFileSync(src, 'utf8');
    if (regenerate) parts.push(`## Regenerate this scene\nThis is a fresh generation, not a tweak. The design plan, prompts and context in this message are the CURRENT truth and may differ from what the existing scene shows (look, colours, logo, structure, timing, content). Rebuild the scene so it matches them. The previous version (${code.length} chars) was moved to .prev-scenes/${nodeId}.tsx and src/scenes/${nodeId}.tsx does not exist right now. The old file is only a source of reusable code (helpers, sound placement, timing helpers): Read it if useful (it is long, so read it in chunks with offset and limit), then Write the new complete file to src/scenes/${nodeId}.tsx and replace anything that no longer matches. Do not keep the old look just because it was there.`);
    else parts.push(code.length <= 6000
      ? `## Current implementation (src/scenes/${nodeId}.tsx) — revise it rather than starting over; it is complete below, do NOT Read it again\n\`\`\`tsx\n${code}\n\`\`\``
      : `## Current implementation\nThe current scene is src/scenes/${nodeId}.tsx (${code.length} chars, ${code.split('\n').length} lines). Read it ONCE, then change it with small targeted Edit calls. Use Write for the whole file only when asked for a redesign.`);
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
  }

  if (agentDef?.requiresContext && !(eff.prompt || eff.context || eff.contextImages.length || eff.links.length || eff.shared.context || eff.shared.contextImages.length || eff.shared.links.length)) throw Object.assign(new Error(`${agentDef.name} needs something to write from: attach a Prompt or a Context node to THIS node (a Context node on Start also counts).`), { status: 400 });
  // Skills an agent always gets (agent.autoSkills, e.g. the Remotion best-practices router). Only the entry file is injected;
  // its links are absolute paths the agent Reads on demand.
  const autoRefs = (agentDef?.autoSkills || []).filter((r) => !lean);
  const auto = skillBlocks(project, autoRefs.map((r) => [r, true]));
  if (auto.length) stable.push(`## Built-in skills for this agent — consult them while working\n${agentDef?.producesScene
    ? 'They point to reference files by absolute path: open ONLY the ones relevant to this scene with the Read tool. Ignore any instruction about creating a project, starting Studio, opening a browser or rendering: SceneFlow does that. You write one scene file.'
    : 'Use them as CREATIVE reference only (pacing, composition, motion style, effects, what makes motion graphics look premium). They point to reference files by absolute path: open only the ones that fit. Ignore any instruction to ask the user questions, write code or HTML, export or render: you only describe the design in words.'}\n\n${auto.join('\n\n')}`);
  const noBrand = lean || agentDef?.brand === false;
  const brand = noBrand ? '' : brandPrompt(eff.shared.brand?.[0] || undefined); if (brand) stable.push(brand); // a Brand node on Start replaces the global kit for every node
  const nodeBrand = noBrand || !eff.brand?.length ? '' : brandPrompt(eff.brand[0], '## Brand for THIS node — overrides the project brand kit where they differ'); if (nodeBrand) parts.push(nodeBrand);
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
  if (sh.assets.length) parts.push(`## Shared assets for every node${plain ? ' (refer to them by file name)' : " (in the project: staticFile('<path>'))"}\n${sh.assets.map((r) => `- ${r}  (${abs(r)})`).join('\n')}`);
  const brief = (n) => `"${nodeTitle(n)}" (${isTransition(n) ? 'transition' : 'video'})${n.data?.in != null && n.data?.out != null ? `, ${fmt(n.data.in)} → ${fmt(n.data.out)}` : ''}${effective(project, n, agentId, lean).prompt ? ` — intent: ${effective(project, n, agentId, lean).prompt.replace(/\s+/g, ' ').slice(0, 220)}` : ''}`;
  if (!lean && (prev || next)) parts.push(`## Neighbouring nodes (for continuity)\n${prev ? `- Before: ${brief(prev)}\n` : ''}${next ? `- After: ${brief(next)}` : ''}`.trimEnd());
  if (eff.examples.length) parts.push(`## Reference example images (view them with the Read tool)\n${eff.examples.map((r) => `- ${abs(r)}`).join('\n')}`);
  if (eff.assets.length) parts.push(`## Assets available${plain ? ' (refer to them by file name)' : " (in the project: staticFile('<path>'))"}\n${eff.assets.map((r) => `- ${r}  (${abs(r)})`).join('\n')}`);
  const audio = [...eff.music.map((m) => `- Background music ${m.file}${m.span === 'node' ? ' (this node only)' : ' (continues to the end of the video)'}, fades ${m.fadeInSec ?? 0}s in / ${m.fadeOutSec ?? 0}s out`), ...eff.sfx.map((x) => `- Sound effect ${x.file} at ${x.atSec ?? 0}s`)];
  if (!lean && audio.length) parts.push(`## Audio already placed on this node (do not recreate it; time visuals to it)\n${audio.join('\n')}`);
  return { stable: stable.join('\n\n'), volatile: parts.join('\n\n') };
}

