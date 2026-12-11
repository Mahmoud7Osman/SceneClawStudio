// "Transcript Splitter": agent-driven chapters + IN/OUT markers on the SAME transcript file (engine.js delivers them as Transcript nodes).
// params: { node, mode?: 'create' | 'suggest' | 'auto', model?, effort? }
//   create  (default) : mark the splits already on the node (suggested or picked by hand) -> { outputs }
//   suggest           : Claude proposes chapters -> { suggested, file } (engine.js writes them into the node's splits; nothing is created)
//   auto              : suggest, then create (what an Incoming Webhook / MCP call / trigger runs)
// The transcript is the attached Transcript node's file (its IN/OUT window respected), else the file picked in the panel.
// Privacy by construction: the model receives ONLY the numbered, timed lines + the node's Prompt, with no tools and no project context.
import fs from 'node:fs';
import path from 'node:path';
import { getTool } from '../toolbox.js';
import { getProject, projectDir } from '../storage.js';
import { attachmentsOf } from '../graph.js';
import { inDir } from '../fsx.js';
import { runClaude, pickEffort } from '../claude.js';
import { readItems } from '../../routes/transcript.js';
import { normalizeTSplits, splitName, cleanSuffix } from '../transcriptsplit.js';

const MAX_LINES = 6000;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Word-level transcripts have one word per item: group them into short lines (a sentence end or 14 words) so the model reads sentences.
export function toLines(items, words) {
  if (!words) return items.map((i) => ({ start: i.start, end: i.end, text: String(i.text).replace(/\s+/g, ' ').trim() })).filter((l) => l.text);
  const out = []; let cur = null;
  for (const it of items) {
    if (!cur) cur = { start: it.start, end: it.end, text: '', n: 0 };
    cur.text += `${cur.n ? ' ' : ''}${String(it.text).trim()}`; cur.end = it.end; cur.n++;
    if (/[.!?…]["')\]]*$/.test(String(it.text).trim()) || cur.n >= 14) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out;
}

// The model's reply -> chapters [{from,to,title}], ascending, inside 0..n-1, no overlaps.
// planned = the number of splits the user defined: then each chapter keeps `k`, the index of the defined split it answers (the item's
// "n" field when every item has a distinct valid one, else its position in the reply), so sorting by time never swaps names.
export function parseChapters(text, n, planned = 0) {
  const m = String(text).match(/\[[\s\S]*\]/); if (!m) throw new Error('Claude did not return a chapter list.');
  let a; try { a = JSON.parse(m[0]); } catch { throw new Error('Claude returned an unreadable chapter list.'); }
  const raw = Array.isArray(a) ? a : [];
  const ns = raw.map((c) => Math.trunc(+c?.n) - 1); const byN = planned && ns.every((k) => k >= 0 && k < planned) && new Set(ns).size === raw.length;
  const list = raw.map((c, i) => ({ from: Math.trunc(+c.from), to: Math.trunc(+c.to), title: String(c.title || '').replace(/\s+/g, ' ').trim().slice(0, 80), ...(planned ? { k: byN ? ns[i] : i } : {}) }))
    .filter((c) => Number.isInteger(c.from) && Number.isInteger(c.to) && c.from >= 0 && c.to >= c.from && c.to < n).sort((x, y) => x.from - y.from);
  // a chapter that overlaps the previous one (e.g. both claim the boundary line) is trimmed to start after it, not dropped
  const out = []; for (const c of list) { const prev = out[out.length - 1]; if (prev && c.from <= prev.to) c.from = prev.to + 1; if (c.from <= c.to) out.push(c); }
  if (!out.length) throw new Error('Claude found no chapters in this transcript.');
  return out;
}

const rid = () => Math.random().toString(36).slice(2, 8);

export default async function transcriptsplitExecutor({ projectId, meta, params, emit, signal }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'transcriptsplit');
  if (!node) throw new Error('Transcript Splitter node not found.');
  const mode = ['suggest', 'auto'].includes(params.mode) ? params.mode : 'create';
  const att = attachmentsOf(p, node.id).find((a) => a.type === 'transcript' && a.data?.file);
  const file = att?.data.file || node.data?.file; if (!file) throw new Error('Attach a Transcript node, or pick a transcript in the panel first.');
  const dir = path.join(projectDir(projectId), 'transcripts'); const abs = inDir(dir, file);
  if (!fs.existsSync(abs)) throw new Error(`The transcript “${file}” does not exist in Files → Transcripts.`);
  const result = {}; let splits;
  meta.label = `transcript split · ${file}`;

  if (mode !== 'create') {
    const tool = getTool('transcriptsplit'); if (!tool) throw new Error('Transcript Splitter definition is missing (backend/toolbox/transcriptsplit.json)');
    const model = tool.models.some((m) => m.id === (params.model || node.data?.model)) ? (params.model || node.data?.model) : tool.defaultModel; meta.model = model;
    let r; try { r = readItems(abs, fs.readFileSync(abs, 'utf8')); } catch (e) { throw new Error(`“${file}” has no timing to split by chapters: ${e.message}`); }
    const win = att && Number.isFinite(att.data.in) && Number.isFinite(att.data.out) ? att.data : null;
    const lines = toLines(r.items.filter((i) => !win || (i.end > win.in && i.start < win.out)), r.format === 'words');
    if (!lines.length) throw new Error('The transcript is empty.');
    if (lines.length > MAX_LINES) throw new Error(`The transcript is too long for one request (${lines.length} lines, the limit is ${MAX_LINES}). Attach a Transcript node with IN/OUT around a part of it.`);
    const instructions = attachmentsOf(p, node.id).filter((a) => a.type === 'prompt' && !a.data?.isolated).map((a) => a.data?.text?.trim()).filter(Boolean).join('\n\n');
    // splits the user defined (name + optional description): the agent must return EXACTLY these, in this order
    const plan = (node.data?.splits || []).filter((s) => s?.planned && s.id);
    const required = plan.length ? `## Required chapters: EXACTLY ${plan.length} (numbered as the user listed them, which may differ from the order they occur in the transcript)\n${plan.map((s, i) => `${i + 1}. ${String(s.name || s.suffix).trim()}${String(s.desc || '').trim() ? ` — ${String(s.desc).trim()}` : ''}`).join('\n')}\n\n` : '';
    const system = plan.length ? `${tool.systemPrompt}\n\nTHE USER HAS DEFINED THE CHAPTERS (see "Required chapters"). Return EXACTLY ${plan.length} items, no more and no fewer: one per required chapter. Give every item a field "n" = the number of the required chapter it is (1 to ${plan.length}); the user's numbering need not follow the transcript, so find where each one really is. Use each chapter's name and description to decide where it begins and ends, and set "title" to its given name. Chapters stay ascending, never overlap and never cut a sentence; they need to cover the whole transcript only when the descriptions do not say otherwise.` : tool.systemPrompt;
    const prompt = `${instructions ? `## Instructions from the user\n${instructions}\n\n` : ''}${required}## Transcript (${lines.length} lines, \`index|time|text\`)\n${lines.map((l, i) => `${i}|${mmss(l.start)}|${l.text}`).join('\n')}`;
    emit({ type: 'phase', phase: 'thinking' });
    emit({ type: 'log', text: `${lines.length} lines → ${model}. The model sees only the numbered lines${instructions ? ' and your Prompt' : ''}.` });
    emit({ type: 'prompt', text: `----- system prompt -----\n${system}\n\n----- prompt -----\n${prompt}` });
    const before = (node.data?.splits || []).filter((x) => x?.id); // free chapters keep the previous run's port ids (by position), so wires on the outputs stay valid
    let chapters = null; let got = 'no readable list of';
    for (let attempt = 0; attempt < 2; attempt++) { // defined splits: ask again once when the count is wrong
      const reply = await runClaude({ cwd: projectDir(projectId), prompt: attempt ? `${prompt}\n\n## Correction\nYour previous answer had ${got} chapters. Return EXACTLY ${plan.length}.` : prompt, system, model, effort: pickEffort(params.effort || node.data?.effort), allowedTools: [], signal, maxTurns: 1, onEvent: emit });
      try { chapters = parseChapters(reply, lines.length, plan.length); got = String(chapters.length); } catch (e) { if (!plan.length) throw e; chapters = null; }
      if (!plan.length || chapters?.length === plan.length) break;
    }
    if (plan.length && chapters?.length !== plan.length) throw new Error(`You defined ${plan.length} splits but the agent returned ${chapters ? chapters.length : 'no readable'} chapters, twice. Try again, or describe the splits more clearly.`);
    splits = plan.length ? chapters.map((c) => plan[c.k]).every((x, i, arr) => x && arr.indexOf(x) === i) ? chapters.map((c) => ({ id: plan[c.k].id, suffix: plan[c.k].suffix, name: plan[c.k].name || plan[c.k].suffix, desc: plan[c.k].desc || '', planned: true, in: +lines[c.from].start.toFixed(3), out: +lines[c.to].end.toFixed(3), title: plan[c.k].name || plan[c.k].suffix })) : (() => { throw new Error('The agent returned chapters that do not match your defined splits one to one. Try again.'); })() : chapters.map((c, i) => ({ id: before[i]?.id || rid(), suffix: `chapter_${i + 1}`, in: +lines[c.from].start.toFixed(3), out: +lines[c.to].end.toFixed(3), title: c.title }));
    result.suggested = splits; result.file = file;
    emit({ type: 'text', text: `${splits.length} chapter${splits.length === 1 ? '' : 's'} suggested:\n${splits.map((s) => `${s.suffix}  ${mmss(s.in)} → ${mmss(s.out)}  ${s.title}`).join('\n')}`, final: mode === 'suggest' });
    if (mode === 'suggest') return result;
  } else {
    splits = normalizeTSplits(node.data?.splits); if (!splits.length) throw new Error('It has no splits: ask for chapters, or select a part of the transcript and add it.');
  }

  const names = new Set(); const outputs = []; emit({ type: 'phase', phase: 'marking' });
  const titles = new Map((node.data?.splits || []).map((s) => [s.id, s.title || s.name]));
  for (const s of splits) {
    const name = splitName(file, cleanSuffix(s.suffix) || 'split');
    if (!(Number.isFinite(s.in) && Number.isFinite(s.out) && s.out > s.in && s.in >= 0)) throw new Error(`Split “${name}”: it needs an IN and an OUT, with OUT after IN.`);
    if (names.has(name)) throw new Error(`Two splits are called “${name}”: give each its own suffix.`); names.add(name);
    emit({ type: 'log', text: `${name}: IN ${s.in}s → OUT ${s.out}s of ${file}` });
    outputs.push({ id: s.id, name, file, in: +s.in.toFixed(3), out: +s.out.toFixed(3), ...(s.title || titles.get(s.id) ? { title: s.title || titles.get(s.id) } : {}) });
  }
  return { ...result, outputs };
}
