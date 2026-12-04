// Inputs of an Outgoing Webhook: named, typed values that OTHER nodes supply. Each input is a port "in:<id>" on the webhook; a sub-node's
// "give" port (Context, Prompt, Media, Transcript, Assets) is wired to it. The value is read from that node when the request is built, so it
// is always the node's CURRENT content (e.g. what Transcribe or a webhook last put in it). Independent of the project $$placeholders$$.
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from './storage.js';
import { refPath } from './graph.js';

export const INPUT_TYPES = ['text', 'number', 'boolean', 'json', 'file'];
export const GIVE = 'give'; export const IN_PREFIX = 'in:';
export const SUPPLIERS = { text: ['prompt', 'context', 'transcript'], file: ['media', 'transcript', 'assets'] }; // node types that can feed a text-like / a file input
const MIMES = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', gif: 'image/gif', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac', srt: 'application/x-subrip', vtt: 'text/vtt', json: 'application/json', txt: 'text/plain', md: 'text/markdown', pdf: 'application/pdf', glb: 'model/gltf-binary' };
export const mimeOf = (f) => MIMES[path.extname(String(f)).slice(1).toLowerCase()] || 'application/octet-stream';
const MAX_TEXT = 5 * 1024 * 1024;

export function normalizeInputs(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map((i) => ({ id: String(i?.id || '').replace(/[^A-Za-z0-9_-]/g, ''), name: String(i?.name || '').trim(), type: INPUT_TYPES.includes(i?.type) ? i.type : 'text', include: i?.include !== false }))
    .filter((i) => i.id && i.name && !seen.has(i.id) && seen.add(i.id));
}

// The file(s) a supplier node holds, as { file (absolute), name, size, mime }.
const statRefs = (projectId, refs) => { const dir = projectDir(projectId); return refs.map((ref) => { let file = null; try { file = refPath(dir, ref); } catch { /* skip */ } return file && fs.existsSync(file) ? { file, name: path.basename(file), size: fs.statSync(file).size, mime: mimeOf(file) } : null; }).filter(Boolean); };
function filesOf(projectId, node) {
  const dir = projectDir(projectId); const refs = [];
  if (node.type === 'media' && node.data?.file) refs.push(String(node.data.file).includes('/') ? node.data.file : `videos/${node.data.file}`);
  else if (node.type === 'transcript' && node.data?.file) refs.push(`transcripts/${node.data.file}`);
  else if (node.type === 'assets') refs.push(...(node.data?.files || []));
  return refs.map((ref) => { let file = null; try { file = refPath(dir, ref); } catch { /* skip */ } return file && fs.existsSync(file) ? { file, name: path.basename(file), size: fs.statSync(file).size, mime: mimeOf(file) } : null; }).filter(Boolean);
}

// -> [{ input, supplier, text?, files?, error?, empty? }]  one entry per input (even when nothing is wired)
export function resolveInputs(projectId, nodeId, inputs) {
  const p = getProject(projectId);
  return inputs.map((input) => {
    const e = p.edges.find((x) => x.target === nodeId && x.targetHandle === `${IN_PREFIX}${input.id}` && (x.sourceHandle === GIVE || x.sourceHandle === 'value'));
    const sup = e && p.nodes.find((n) => n.id === e.source);
    const title = sup ? (sup.data?.title || sup.type) : '';
    if (!sup) return { input, empty: 'nothing is wired to it' };
    if (sup.type === 'variable') { // a Variable: its value (a file input takes an existing file's name)
      const val = String(sup.data?.value ?? '').trim(); if (!val) return { input, supplier: title, empty: 'the Variable is empty' };
      if (input.type !== 'file') return { input, supplier: title, text: val };
      const files = statRefs(projectId, [/^(videos|transcripts|assets|examples|skills|global)\//.test(val) ? val : `videos/${val}`]);
      return files.length ? { input, supplier: title, files } : { input, supplier: title, error: `the file “${val}” does not exist` };
    }
    if (input.type === 'file') {
      if (!SUPPLIERS.file.includes(sup.type)) return { input, supplier: title, error: `a ${sup.type} node holds text, not a file: wire a Media, Transcript or Assets node` };
      const files = filesOf(projectId, sup); return files.length ? { input, supplier: title, files: input.type === 'file' && sup.type !== 'assets' ? files.slice(0, 1) : files } : { input, supplier: title, empty: `the ${sup.type} node has no file yet` };
    }
    if (!SUPPLIERS.text.includes(sup.type)) return { input, supplier: title, error: `a ${sup.type} node holds a file: use a File input for it (or wire a Prompt, Context or Transcript node)` };
    let text;
    if (sup.type === 'transcript') { const f = filesOf(projectId, sup)[0]; if (!f) return { input, supplier: title, empty: 'the Transcript node has no file yet' }; if (f.size > MAX_TEXT) return { input, supplier: title, error: `the transcript is ${(f.size / 1048576).toFixed(1)} MB: too big as text` }; text = fs.readFileSync(f.file, 'utf8'); }
    else text = String(sup.data?.text ?? '');
    if (!text.trim()) return { input, supplier: title, empty: `the ${sup.type} node is empty` };
    return { input, supplier: title, text };
  });
}

// text -> the value to put in the request for this input's type (throws a readable error)
export function typed(input, text) {
  const t = String(text).trim();
  if (input.type === 'number') { const n = Number(t); if (t === '' || Number.isNaN(n)) throw new Error(`input “${input.name}”: “${t.slice(0, 40)}” is not a number.`); return n; }
  if (input.type === 'boolean') { const l = t.toLowerCase(); if (!['true', 'false', '1', '0', 'yes', 'no'].includes(l)) throw new Error(`input “${input.name}”: “${t.slice(0, 40)}” is not true or false.`); return ['true', '1', 'yes'].includes(l); }
  if (input.type === 'json') { try { return JSON.parse(t); } catch (e) { throw new Error(`input “${input.name}”: not valid JSON (${e.message}).`); } }
  return String(text);
}
