// Web Interface OUTPUTS: what the page SHOWS. The mirror image of the node's inputs (lib/webapp.js): an input is a port on the right (out:<id>) that the page fills in;
// an output is a port on the LEFT (show:<id>) that another node feeds, and the page displays whatever that node holds NOW:
//   a Variable (value)          text / number / boolean / choice / list / map  -> shown as such;  a file Variable -> the file
//   Prompt, Context (give)      their text
//   Transcript (give)           its text (the .srt / .txt) + the file to download
//   Media, Assets, Examples, Skill, Background Track (give)   their file(s): played / shown when the browser can, otherwise a download
// Nothing here changes the project: the page only reads. Files are served by api/output/<id>/file/<n>, which opens the file the output points to RIGHT NOW
// (never a path the page sends), so the page can only reach what a wired node really holds.
import fs from 'node:fs';
import path from 'node:path';
import { projectDir } from './storage.js';
import { config } from '../config.js';
import { refPath, nodeTitle } from './graph.js';
import { mimeOf } from './outinputs.js';
import { parseList, parseMap } from './stringmap.js';

export const SHOW = 'show:';
export const FEEDERS = ['variable', 'prompt', 'context', 'transcript', 'media', 'assets', 'examples', 'skill', 'music']; // node types that can feed an output (the editor mirrors this list)
const MAX_TEXT = 1024 * 1024; // what the page shows of a text; the file stays whole for the download
const VIEW = { image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'avif'], video: ['mp4', 'mov', 'webm', 'mkv', 'm4v', 'avi'], audio: ['mp3', 'wav', 'm4a', 'ogg', 'oga', 'opus', 'flac', 'aac'], text: ['srt', 'vtt', 'txt', 'md', 'json', 'csv'] };
const viewOf = (name) => { const x = path.extname(String(name)).slice(1).toLowerCase(); return Object.keys(VIEW).find((k) => VIEW[k].includes(x)) || 'none'; };
const DIRS = /^(videos|transcripts|assets|examples|skills|outputs|global)\//;
const withDir = (ref, dir) => { const r = String(ref).replace(/\\/g, '/'); return DIRS.test(r) ? r : `${dir}/${r}`; };

// the file(s) a node holds, as references (project-relative, "global/..." for the shared files)
function refsOf(node) {
  const d = node.data || {};
  if (node.type === 'media') return d.file ? [withDir(d.file, 'videos')] : [];
  if (node.type === 'transcript') return d.file ? [withDir(d.file, 'transcripts')] : [];
  if (node.type === 'music') return d.file ? [withDir(d.file, 'assets')] : [];
  if (node.type === 'assets') return (d.files || []).map((f) => withDir(f, 'assets'));
  if (node.type === 'examples') return (d.files || []).map((f) => withDir(f, 'examples'));
  if (node.type === 'skill') return (d.files || []).map((f) => withDir(f, 'skills'));
  return [];
}
// refs -> the files that exist: { ref, file (absolute), name, size, mime, view }
function statRefs(projectId, refs) {
  const dir = projectDir(projectId);
  const roots = [dir, config.globalDir].map((r) => { try { return fs.realpathSync(r) + path.sep; } catch { return null; } }).filter(Boolean);
  return refs.map((ref) => { let file = null; try { file = refPath(dir, ref); } catch { /* skip */ } if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    try { if (!roots.some((r) => (fs.realpathSync(file) + path.sep).startsWith(r) || fs.realpathSync(file).startsWith(r))) return null; } catch { return null; } // a link inside the project that points outside it is not followed
    const st = fs.statSync(file); return { ref, file, name: path.basename(file), size: st.size, mime: mimeOf(file), view: viewOf(file) }; }).filter(Boolean);
}
const readText = (file) => { const buf = fs.readFileSync(file); return { text: buf.subarray(0, MAX_TEXT).toString('utf8'), cut: buf.length > MAX_TEXT }; };

// -> [{ id, name, description, kind, supplier?, note?, ...value }]   kind: none (nothing wired) | empty | text | number | boolean | list | map | files
// values: false skips reading the content (the panel only needs to know WHAT each output shows). Files carry `file` (absolute): strip it before sending (publicOf).
export function resolveOutputs(project, node, { values = true } = {}) {
  const list = Array.isArray(node.data?.outputs) ? node.data.outputs : [];
  return list.filter((o) => o && o.id).map((o) => {
    const base = { id: o.id, name: String(o.name || '').trim() || 'Output', description: String(o.description || '').trim() };
    const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `${SHOW}${o.id}` && (x.sourceHandle === 'give' || x.sourceHandle === 'value'));
    const src = e && project.nodes.find((n) => n.id === e.source);
    if (!src) return { ...base, kind: 'none', note: 'Not connected: wire a Variable, or a Prompt / Context / Transcript / Media / Assets node, to this output.' };
    if (!FEEDERS.includes(src.type)) return { ...base, kind: 'none', note: `A ${nodeTitle(src)} node cannot be shown here.` };
    const supplier = src.type === 'variable' ? String(src.data?.title || 'Variable') : nodeTitle(src);
    const empty = (note) => ({ ...base, kind: 'empty', supplier, note });
    const files = (refs, text) => {
      const found = statRefs(project.id, refs); if (!found.length) return empty(refs.length ? 'The file does not exist (any more).' : 'Nothing in it yet.');
      const out = { ...base, kind: 'files', supplier, files: found.map((f) => ({ ref: f.ref, file: f.file, name: f.name, size: f.size, mime: f.mime, view: f.view })) };
      if (text && values && found[0].size) { const t = readText(found[0].file); out.kind = 'text'; out.text = t.text; out.cut = t.cut; }
      else if (text) out.kind = 'text';
      return out;
    };
    if (src.type === 'variable') {
      const type = ['text', 'number', 'boolean', 'choice', 'file', 'map', 'list'].includes(src.data?.type) ? src.data.type : 'text'; const raw = src.data?.value;
      if (type === 'file') { const v = String(raw ?? '').trim(); return v ? files([withDir(v, 'videos')]) : empty('The Variable has no file yet.'); }
      if (type === 'boolean') return { ...base, kind: 'boolean', supplier, value: raw === true || String(raw).toLowerCase() === 'true' };
      if (type === 'number') { const s = String(raw ?? '').trim(); return s === '' ? empty('The Variable has no number yet.') : { ...base, kind: 'number', supplier, text: s }; }
      if (type === 'list') { const items = values ? parseList(String(raw ?? '')) : []; return values && !items.length ? empty('The list is empty.') : { ...base, kind: 'list', supplier, items }; }
      if (type === 'map') { const entries = values ? parseMap(String(raw ?? '')) : []; return values && !entries.length ? empty('The map is empty.') : { ...base, kind: 'map', supplier, entries }; }
      const s = String(raw ?? ''); return s.trim() === '' ? empty('The Variable is empty.') : { ...base, kind: 'text', supplier, text: s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s, cut: s.length > MAX_TEXT };
    }
    if (src.type === 'prompt' || src.type === 'context') { const s = String(src.data?.text ?? ''); return s.trim() === '' ? empty('It is empty.') : { ...base, kind: 'text', supplier, text: s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s, cut: s.length > MAX_TEXT }; }
    if (src.type === 'transcript') return files(refsOf(src), true);
    return files(refsOf(src));
  });
}
// what the page may see: no absolute paths, a file is addressed by its number
export const publicOf = (o) => (o.files ? { ...o, files: o.files.map(({ file, ref, ...f }, i) => ({ ...f, n: i })) } : o);
export const outputById = (project, node, id) => resolveOutputs(project, node).find((o) => o.id === id);
