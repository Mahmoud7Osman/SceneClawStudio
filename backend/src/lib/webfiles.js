// Web Interface "To file" (an INPUT port of the node = an OUTPUT on the page): instead of showing the value, the page offers it as a DOWNLOAD.
// The value is written to a file in the project's Files → Media, in the folder "Web Interface . <name of the web interface>":
//   <typed name without its extension>_<random slug><extension>      e.g.  report.md  ->  report_k3x9ab.md   (the extension is never changed)
// A new file is made only when the value (or the typed name) changes, so the page polling does not pile up files. What was written is remembered in
// <project>/.webapp-files.json  { "<node>/<output>": { key, rel, consumed } }  (key = what the file was made from; consumed = "Delete when download successful" removed it).
//   text / number / yes-no    the text itself        list -> a JSON array        key / value -> a JSON object        file(s) -> a copy of the (first) file
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { projectDir, kindDir, cleanSegment } from './storage.js';
import { readJson, writeJson } from './fsx.js';

const STATE = (pid) => path.join(projectDir(pid), '.webapp-files.json');
const load = (pid) => { try { const j = readJson(STATE(pid), {}); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
const save = (pid, s) => writeJson(STATE(pid), s);
const rid = () => { const a = 'abcdefghijklmnopqrstuvwxyz0123456789'; return Array.from(crypto.randomBytes(6), (b) => a[b % a.length]).join(''); }; // 6 random characters

// the folder in Files → Media
export const folderName = (project, node) => cleanSegment(`Web Interface . ${String(node.data?.appName || '').trim() || project.name || 'Web Interface'}`, 'folder name');
export const toFileOf = (o) => (o && o.toFile === true ? { name: String(o.fileName || '').trim(), auto: o.autoDownload === true, del: o.deleteAfter === true } : null);

// the typed name -> { base, ext }; ext '' when none was typed (the source decides)
export function splitName(typed) {
  const clean = cleanSegment(typed, 'file name'); const ext = path.extname(clean); const base = ext ? clean.slice(0, -ext.length) : clean;
  return { base: base.replace(/[. ]+$/, '') || 'file', ext: ext && ext.length <= 16 ? ext : '' };
}

// what the output holds -> { key, ext, write(absPath) } or null (nothing to write yet)
function contentOf(res) {
  if (res.files?.length) { const f = res.files[0]; return { key: `file:${f.file}:${f.size}:${fs.statSync(f.file).mtimeMs}`, ext: path.extname(f.file), write: (to) => fs.copyFileSync(f.file, to), more: res.files.length > 1 }; }
  let text = null; let ext = '.txt';
  if (res.kind === 'text') text = res.text; else if (res.kind === 'number') text = res.text; else if (res.kind === 'boolean') text = res.value ? 'true' : 'false';
  else if (res.kind === 'list') { text = JSON.stringify(res.items || [], null, 2); ext = '.json'; }
  else if (res.kind === 'map') { text = JSON.stringify(Object.fromEntries((res.entries || []).map((e) => [e.key, e.value])), null, 2); ext = '.json'; }
  if (text == null) return null;
  return { key: `text:${crypto.createHash('sha1').update(text).digest('hex')}`, ext, write: (to) => fs.writeFileSync(to, text, 'utf8') };
}

// Make (or find) the file for one output. -> { state: 'ready'|'consumed'|'empty', name?, rel?, file?, size?, more? }
export function ensureFile(project, node, o, res) {
  const cfg = toFileOf(o); if (!cfg) return { state: 'empty' };
  const c = res && res.kind !== 'none' && res.kind !== 'empty' ? contentOf(res) : null; if (!c) return { state: 'empty' };
  const typed = cfg.name || `${String(o.name || 'output').trim() || 'output'}`; const { base, ext: typedExt } = splitName(typed); const ext = typedExt || c.ext;
  const key = `${c.key}|${base}${ext}`; const pid = project.id; const id = `${node.id}/${o.id}`; const st = load(pid); const rec = st[id];
  const dir = path.join(kindDir(pid, 'videos'), folderName(project, node));
  if (rec && rec.key === key) {
    if (rec.consumed) return { state: 'consumed' };
    const f = path.join(dir, rec.name || ''); if (rec.name && fs.existsSync(f)) return { state: 'ready', name: rec.name, rel: `${folderName(project, node)}/${rec.name}`, file: f, size: fs.statSync(f).size, more: !!c.more };
  }
  fs.mkdirSync(dir, { recursive: true }); let name; for (let i = 0; i < 8; i++) { name = `${base}_${rid()}${ext}`; if (!fs.existsSync(path.join(dir, name))) break; }
  const f = path.join(dir, name); c.write(f); st[id] = { key, name }; save(pid, st);
  return { state: 'ready', name, rel: `${folderName(project, node)}/${name}`, file: f, size: fs.statSync(f).size, more: !!c.more };
}

// The page downloaded it: with "Delete when download successful" the file leaves the PROJECT (never the visitor's downloads). -> true when deleted
export function consume(project, node, o, name) {
  const cfg = toFileOf(o); if (!cfg || !cfg.del) return false;
  const pid = project.id; const id = `${node.id}/${o.id}`; const st = load(pid); const rec = st[id]; if (!rec || rec.consumed || !rec.name || rec.name !== name) return false;
  try { fs.rmSync(path.join(kindDir(pid, 'videos'), folderName(project, node), rec.name), { force: true }); } catch { /* already gone */ }
  st[id] = { ...rec, consumed: true }; save(pid, st); return true;
}
