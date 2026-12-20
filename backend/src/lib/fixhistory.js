// FIXES MADE: what the page's Suggest Changes / Auto Fix / Instant Auto Fix / Accumulative Instant Auto Fix (and every Fix List item) changed, saved when
// the fix finished SUCCESSFULLY, so the user can open the list, see the frame and click a fix to jump the player to its exact moment.
// One file per project: <project>/fixhistory.json (like fixlist.json: kept out of project.json on purpose), newest first. The frame is copied to
// outputs/fixes/<id>.png (the frame as it was BEFORE the fix, when a picture exists), so it survives the cleaning of outputs/frames.
// entry = { id, kind: 'suggest' | 'autofix' | 'instant' | 'accum', text?, detail?, at: seconds | null, end?, base: 'video' | 'node', node?, nodeTitle?, nodeAt?,
//           fps?, frameNo?, frame?: 'outputs/fixes/<id>.png', detect?, fix? (models), runId?, from: 'web' | 'list', doneAt }
// at = seconds in the WHOLE video for base 'video', seconds inside `node` for base 'node' (the player of that chapter shows it).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getProject, projectDir } from './storage.js';
import { readJson, writeJson, ensureDir } from './fsx.js';
import { logEvent } from './log.js';
import { planTimeline } from './compose.js';

export const MAX_ENTRIES = 200;
const KINDS = new Set(['suggest', 'autofix', 'instant', 'accum']);
const fileOf = (pid) => path.join(projectDir(pid), 'fixhistory.json');
const fixesDir = (pid) => path.join(projectDir(pid), 'outputs/fixes');
const inside = (pid, sub, rel) => { const cwd = projectDir(pid); const f = path.resolve(cwd, String(rel || '')); return f.startsWith(path.join(cwd, sub) + path.sep) && f.endsWith('.png') ? f : null; };
const load = (pid) => { const j = readJson(fileOf(pid), null); return Array.isArray(j?.items) ? j.items : []; };
const save = (pid, items) => writeJson(fileOf(pid), { items });

// the newest picture in outputs/frames whose name carries one of these run ids (the runs name their frame "<node|video>-<runId>.png")
export function findFrame(pid, runIds) {
  try {
    const dir = path.join(projectDir(pid), 'outputs/frames'); const ids = (runIds || []).filter(Boolean); if (!ids.length || !fs.existsSync(dir)) return null;
    const hit = fs.readdirSync(dir).filter((f) => f.endsWith('.png') && ids.some((i) => f.includes(i))).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
    return hit ? `outputs/frames/${hit.f}` : null;
  } catch { return null; }
}
// "Title overlaps the logo; Text too small": the bold problem titles of a detector's findings file
export function titlesOf(pid, rel) {
  try {
    const f = path.resolve(projectDir(pid), String(rel || '')); if (!f.startsWith(path.join(projectDir(pid), 'outputs') + path.sep) || !fs.existsSync(f)) return undefined;
    const t = [...fs.readFileSync(f, 'utf8').matchAll(/\*\*([^*\n]{3,90})\*\*/g)].map((m) => m[1].trim()).filter((x) => !/^(what|cause|fix)\b/i.test(x)).slice(0, 4);
    return t.length ? t.join('; ').slice(0, 260) : undefined;
  } catch { return undefined; }
}

export function fpsOf(pid) { try { const p = getProject(pid); return Number(p.settings?.render?.fps) || Number(planTimeline(p).fps) || null; } catch { return null; } }

// Never throws: a problem with the history must not turn a successful fix into a failed run.
export function record(pid, e) {
  try {
    if (!KINDS.has(e.kind)) return null;
    const id = `x${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
    const item = { id, kind: e.kind, base: e.base === 'node' ? 'node' : 'video', at: Number.isFinite(+e.at) && e.at !== null ? +e.at : null, from: e.from === 'list' ? 'list' : 'web', doneAt: Date.now() };
    for (const k of ['text', 'detail', 'node', 'nodeTitle', 'runId', 'detect', 'fix']) if (e[k]) item[k] = String(e[k]).slice(0, 2000);
    for (const k of ['end', 'nodeAt', 'fps', 'frameNo']) if (Number.isFinite(+e[k]) && e[k] !== null && e[k] !== undefined) item[k] = +e[k];
    const src = e.frameFrom && (inside(pid, 'outputs/frames', e.frameFrom) || inside(pid, 'outputs/fixes', e.frameFrom));
    if (src && fs.existsSync(src)) { ensureDir(fixesDir(pid)); fs.copyFileSync(src, path.join(fixesDir(pid), `${id}.png`)); item.frame = `outputs/fixes/${id}.png`; }
    if (!item.fps) { const fps = fpsOf(pid); if (fps > 0) item.fps = fps; }
    if (item.at !== null && item.fps && item.frameNo === undefined) item.frameNo = Math.round(item.at * item.fps);
    const items = [item, ...load(pid)]; for (const old of items.splice(MAX_ENTRIES)) dropFrame(pid, old);
    save(pid, items); return item;
  } catch (err) { try { logEvent('warn', 'run', `fix history: could not record a fix: ${err.message}`, { project: pid }); } catch { /* nothing left to do */ } return null; }
}
const dropFrame = (pid, it) => { const f = it?.frame && inside(pid, 'outputs/fixes', it.frame); if (f) fs.rmSync(f, { force: true }); };
export const list = (pid) => load(pid);
export function remove(pid, id) { const items = load(pid); const it = items.find((x) => x.id === id); if (!it) return false; dropFrame(pid, it); save(pid, items.filter((x) => x.id !== id)); return true; }
export function clear(pid) { const items = load(pid); for (const it of items) dropFrame(pid, it); save(pid, []); return items.length; }
export const frameFile = (pid, id) => { const f = inside(pid, 'outputs/fixes', load(pid).find((x) => x.id === id)?.frame); return f && fs.existsSync(f) ? f : null; };
// changes whenever an entry is added or removed: the page polls it with the status and reloads the list then
export const stamp = (pid) => { try { return String(Math.round(fs.statSync(fileOf(pid)).mtimeMs)); } catch { return '0'; } };
