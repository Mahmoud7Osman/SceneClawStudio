// Node presets: a configured node (its settings, never its media) saved in Global and reusable in any project, shareable as JSON or ZIP.
//   <home>/global/presets/<id>.json   { id, name, type, data, files:[{kind,name}], createdAt }
// `files` lists the project files the node points at (a Media node's video, a Transcript node's transcript, assets/…). They are NEVER stored in
// the library. When a preset is added to a project, the references that exist in that project stay; the missing ones are cleared and reported, so
// the user imports the media (Files) and picks it again. A ZIP export (the user ticks "include files") carries those files next to preset.json:
//   preset.json            { format:'sceneclaw-node-preset', version:1, name, type, data, files:[{kind,name}] }
//   files/<kind>/<name>    the referenced project files; importing a ZIP copies them into the current project (existing files are kept)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { projectDir } from './storage.js';
import { ensureDir, readJson, writeJson, slug, safeJoin } from './fsx.js';
import { writeZip, extractZip } from './zipio.js';

// A GROUP preset (type 'group') is several nodes at once: data = { nodes: [{ id, type, position (relative to the top-left one), data }], edges: [{ source, target,
// sourceHandle?, targetHandle? }] } (only the wires BETWEEN the grouped nodes). Adding it to a project gives every node a fresh id and rebuilds the wires.
export const FORMAT = 'sceneclaw-node-preset';
export const GROUP = 'group';
const MAX_GROUP = 200;
export const presetsDir = () => path.join(config.globalDir, 'presets');
const pfile = (id) => path.join(presetsDir(), `${path.basename(String(id))}.json`);
const err = (m, status = 400) => Object.assign(new Error(m), { status });

const KINDS = ['videos', 'transcripts', 'assets', 'examples', 'skills'];
const BARE = { media: { file: 'videos' }, transcribe: { file: 'videos' }, mediasplit: { file: 'videos' }, transcript: { file: 'transcripts' }, transcriptsplit: { file: 'transcripts' }, video: { videoFile: 'videos', transcriptFile: 'transcripts' } };
// a file reference: one line, no surrounding spaces, ending in an extension ("assets/logos/acme.svg"). Prose that merely starts with a
// folder name ("assets/logo.png should be centered") is not one, and text fields (PROSE keys) are never searched for references.
const REF = /^(videos|transcripts|assets|examples|skills)\/([^\s/][^\n\r]{0,250}\.[A-Za-z0-9]{1,8})$/;
export const PROSE = new Set(['text', 'prompt', 'description', 'notes', 'instructions', 'command', 'rawBody', 'json']);
const NO_PRESET = new Set(['start', 'finish', 'scene']);
const DROP_KEYS = new Set(['target', 'ctxNodes', 'madeBy']); // ids of OTHER nodes of the source project: meaningless anywhere else

// settings only: no internal (_x) state, no links to other nodes
export function sanitize(data) {
  const clean = (v) => (Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('_') && !DROP_KEYS.has(k)).map(([k, x]) => [k, clean(x)])) : v);
  return clean(JSON.parse(JSON.stringify(data ?? {})));
}
const walkStrings = (v, f) => { if (typeof v === 'string') f(v); else if (Array.isArray(v)) v.forEach((x) => walkStrings(x, f)); else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => { if (!PROSE.has(k)) walkStrings(x, f); }); };
export function fileRefs(type, data) {
  if (type === GROUP) { const all = new Map(); for (const n of data?.nodes || []) for (const f of fileRefs(n.type, n.data)) all.set(`${f.kind}/${f.name}`, f); return [...all.values()]; }
  const out = new Map(); const add = (kind, name) => { if (name && KINDS.includes(kind)) out.set(`${kind}/${name}`, { kind, name }); };
  for (const [k, kind] of Object.entries(BARE[type] || {})) if (typeof data?.[k] === 'string') add(kind, data[k]);
  walkStrings(data, (s) => { const m = REF.exec(s); if (m) add(m[1], m[2]); });
  return [...out.values()];
}
export const stripRefs = (type, data, gone) => {
  if (type === GROUP) return { ...data, nodes: (data.nodes || []).map((n) => ({ ...n, data: stripRefs(n.type, n.data, gone) })) };
  const d = JSON.parse(JSON.stringify(data));
  for (const [k, kind] of Object.entries(BARE[type] || {})) if (typeof d[k] === 'string' && gone.has(`${kind}/${d[k]}`)) d[k] = '';
  const strip = (v) => (typeof v === 'string' ? (gone.has(v) ? undefined : v) : Array.isArray(v) ? v.map(strip).filter((x) => x !== undefined) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => { if (PROSE.has(k)) return [k, x]; const y = strip(x); return [k, y === undefined ? '' : y]; })) : v);
  return strip(d);
};
const projectFile = (pid, kind, name) => { try { const f = safeJoin(path.resolve(projectDir(pid), kind), String(name)); return fs.existsSync(f) && fs.statSync(f).isFile() ? f : null; } catch { return null; } };

// a preset from a live node ({ type, data }) of a project
export function fromNode(node, name) {
  const type = String(node?.type || '');
  if (!type || NO_PRESET.has(type)) throw err('This node cannot be saved as a preset.');
  if (node.data?.clipId) throw err('A SceneClaw clip node already lives in Global (Nodes → SceneClaw clip).');
  const data = sanitize(node.data);
  const title = String(name || data.title || data.name || type).trim().slice(0, 80) || type;
  return { name: title, type, data, files: fileRefs(type, data) };
}
// a GROUP preset from live nodes ([{ id, type, position, data }]) and the project's edges: only savable nodes, only the wires between them
export function fromNodes(nodes, edges, name) {
  const list = (Array.isArray(nodes) ? nodes : []).filter((n) => n && typeof n.id === 'string' && n.type && !NO_PRESET.has(n.type) && !n.data?.clipId);
  if (list.length < 2) throw err('Select at least two nodes (Start, Finish and clip nodes cannot be saved).');
  if (list.length > MAX_GROUP) throw err(`A group can hold up to ${MAX_GROUP} nodes.`);
  return groupOf(list, edges, String(name || '').trim().slice(0, 80) || `Group of ${list.length} nodes`);
}
function groupOf(list, edges, name) {
  const ids = new Set(list.map((n) => n.id)); const num = (v) => (Number.isFinite(+v) ? +v : 0);
  const x0 = Math.min(...list.map((n) => num(n.position?.x))); const y0 = Math.min(...list.map((n) => num(n.position?.y)));
  const nodes = list.map((n) => ({ id: n.id, type: String(n.type), position: { x: Math.round(num(n.position?.x) - x0), y: Math.round(num(n.position?.y) - y0) }, data: sanitize(n.data) }));
  const wires = (Array.isArray(edges) ? edges : []).filter((e) => e && ids.has(e.source) && ids.has(e.target) && e.source !== e.target)
    .map((e) => ({ source: e.source, target: e.target, ...(e.sourceHandle ? { sourceHandle: String(e.sourceHandle) } : {}), ...(e.targetHandle ? { targetHandle: String(e.targetHandle) } : {}) }));
  const data = { nodes, edges: wires };
  return { name, type: GROUP, data, files: fileRefs(GROUP, data) };
}
export const listPresets = () => (fs.existsSync(presetsDir()) ? fs.readdirSync(presetsDir()).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(presetsDir(), f))).filter((p) => p?.id && p.type).sort((a, b) => b.createdAt - a.createdAt) : []);
export const getPreset = (id) => { const p = readJson(pfile(id)); if (!p) throw err('Preset not found', 404); return p; };
export function savePreset(p) {
  const id = `${slug(p.name).slice(0, 40)}-${crypto.randomBytes(2).toString('hex')}`;
  const rec = { id, name: p.name, type: p.type, data: p.data, files: p.files, createdAt: Date.now() };
  writeJson(pfile(id), rec); return rec;
}
export function renamePreset(id, name) { const p = getPreset(id); p.name = String(name || '').trim().slice(0, 80) || p.name; writeJson(pfile(id), p); return p; }
export const deletePreset = (id) => fs.rmSync(pfile(id), { force: true });

// A preset for a project: references to files the project has stay, the others are cleared and listed as missing.
export function resolvePreset(projectId, id) {
  const p = getPreset(id); const missing = []; const gone = new Set();
  for (const f of p.files || []) if (!projectFile(projectId, f.kind, f.name)) { missing.push(f); gone.add(`${f.kind}/${f.name}`); }
  return { id: p.id, name: p.name, type: p.type, data: stripRefs(p.type, p.data, gone), missing };
}

// ---- export -------------------------------------------------------------------------------------------------------------------------------
const TMP = () => path.join(os.tmpdir(), 'sceneclaw-presets');
const downloads = new Map(); // token -> { file, filename, dir }
export function inspect(projectId, p) { return (p.files || []).map((f) => { const file = projectFile(projectId, f.kind, f.name); return { ...f, exists: !!file, size: file ? fs.statSync(file).size : 0 }; }); }
export async function buildExport(projectId, p, includeFiles) {
  const dir = path.join(TMP(), crypto.randomBytes(6).toString('hex')); ensureDir(dir);
  const base = slug(p.name).slice(0, 50) || 'node-preset';
  const doc = { format: FORMAT, version: 1, name: p.name, type: p.type, data: p.data, files: p.files || [] };
  const present = includeFiles ? inspect(projectId, p).filter((f) => f.exists) : [];
  let file; let filename; let kind = 'json';
  if (present.length) {
    const json = path.join(dir, 'preset.json'); fs.writeFileSync(json, JSON.stringify(doc, null, 2));
    const entries = [{ name: 'preset.json', file: json, size: fs.statSync(json).size }, ...present.map((f) => ({ name: `files/${f.kind}/${f.name}`, file: projectFile(projectId, f.kind, f.name), size: f.size }))];
    filename = `${base}.zip`; file = path.join(dir, filename); await writeZip(file, entries); kind = 'zip';
  } else { filename = `${base}.json`; file = path.join(dir, filename); fs.writeFileSync(file, JSON.stringify(doc, null, 2)); }
  const token = crypto.randomBytes(12).toString('hex'); downloads.set(token, { file, filename, dir });
  setTimeout(() => { downloads.delete(token); fs.rmSync(dir, { recursive: true, force: true }); }, 30 * 60 * 1000).unref();
  return { token, filename, kind, size: fs.statSync(file).size, included: present.map((f) => `${f.kind}/${f.name}`), skipped: includeFiles ? inspect(projectId, p).filter((f) => !f.exists).map((f) => `${f.kind}/${f.name}`) : [] };
}
export const takeDownload = (token) => downloads.get(token);
export const releaseDownload = (token) => { const d = downloads.get(token); if (d) { downloads.delete(token); setTimeout(() => fs.rmSync(d.dir, { recursive: true, force: true }), 5000).unref(); } };

// ---- import (a .json or a .zip already on disk) -----------------------------------------------------------------------------------------
function readDoc(text) {
  let d; try { d = JSON.parse(text); } catch { throw err('This file is not valid JSON.'); }
  if (d?.format !== FORMAT) throw err('This is not a SceneClaw node preset (format mismatch).');
  if (d?.type === GROUP) { // several nodes: validated node by node, wires only between known ids
    const raw = Array.isArray(d.data?.nodes) ? d.data.nodes : [];
    const seen = new Set(); const list = raw.filter((n) => n && typeof n.id === 'string' && typeof n.type === 'string' && !NO_PRESET.has(n.type) && n.data && typeof n.data === 'object' && !seen.has(n.id) && seen.add(n.id));
    if (list.length < 2 || list.length > MAX_GROUP) throw err('This node group is empty or invalid.');
    return groupOf(list, d.data.edges, String(d.name || '').trim().slice(0, 80) || `Group of ${list.length} nodes`);
  }
  if (!d.type || typeof d.type !== 'string' || NO_PRESET.has(d.type) || !d.data || typeof d.data !== 'object') throw err('This preset is incomplete (no node type or settings).');
  const data = sanitize(d.data);
  return { name: String(d.name || d.type).trim().slice(0, 80) || d.type, type: d.type, data, files: fileRefs(d.type, data) };
}
export async function importFile(projectId, file, origName) {
  const head = Buffer.alloc(2); const fd = fs.openSync(file, 'r'); try { fs.readSync(fd, head, 0, 2, 0); } finally { fs.closeSync(fd); } // 2 bytes, not the whole upload
  const isZip = /\.zip$/i.test(origName || '') || head.toString() === 'PK';
  if (!isZip) { if (fs.statSync(file).size > 5 * 1024 * 1024) throw err('A preset JSON is never this large.'); const p = savePreset(readDoc(fs.readFileSync(file, 'utf8'))); return { preset: p, imported: [], kept: [] }; }
  const dir = path.join(TMP(), `in-${crypto.randomBytes(6).toString('hex')}`); ensureDir(dir);
  try {
    await extractZip(file, dir);
    const docFile = path.join(dir, 'preset.json'); if (!fs.existsSync(docFile)) throw err('This ZIP has no preset.json.');
    const p = savePreset(readDoc(fs.readFileSync(docFile, 'utf8'))); const imported = []; const kept = [];
    for (const f of p.files) {
      let from; try { from = safeJoin(path.resolve(dir, 'files', f.kind), f.name); } catch { continue; }
      if (!fs.existsSync(from) || !fs.statSync(from).isFile()) continue; // listed but not in the ZIP: stays "missing"
      let to; try { to = safeJoin(path.resolve(projectDir(projectId), f.kind), f.name); } catch { continue; }
      if (fs.existsSync(to)) { kept.push(`${f.kind}/${f.name}`); continue; }
      ensureDir(path.dirname(to)); fs.copyFileSync(from, to); imported.push(`${f.kind}/${f.name}`);
    }
    return { preset: p, imported, kept };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
export { KINDS as PRESET_FILE_KINDS };
export const newUploadTmp = () => { ensureDir(TMP()); return path.join(TMP(), `up-${crypto.randomBytes(6).toString('hex')}`); };
