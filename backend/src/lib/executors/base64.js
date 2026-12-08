// "Base64 Encoder" and "Base64 Decoder" ToolBox nodes. One envelope for both, a JSON string:
//   { "type": "media" | "assets" | "transcript" | "context", "data": "<base64 of the file's bytes (context: of its UTF-8 text)>", "name": "x.png", "ext": "png" }
// "type" is the SceneClaw node type, "data" the base64 blob; "name" / "ext" are extras that let the decoder rebuild the file (it also sniffs the format).
//   Encoder  input = the "give" port of a Media / Assets (its first file) / Transcript / Context node  ->  output = a Variable holding the JSON text.
//   Decoder  input = a Variable (text, the JSON) -> output = a node of that "type": the one wired to its output port is replaced, or a new one is made.
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { inDir, ensureDir } from '../fsx.js';

export const B64_TYPES = ['media', 'assets', 'transcript', 'context'];
export const B64_MAX = 16 * 1024 * 1024; // bytes: the JSON travels inside a Variable (project.json), so very big files are refused
const DIR = { media: 'videos', transcript: 'transcripts', assets: 'assets' };
const MAGIC = [[/^\x89PNG/, 'png'], [/^\xff\xd8\xff/, 'jpg'], [/^GIF8/, 'gif'], [/^RIFF[\s\S]{4}WEBP/, 'webp'], [/^RIFF[\s\S]{4}WAVE/, 'wav'], [/^\x1aE\xdf\xa3/, 'webm'], [/^[\s\S]{4}ftyp/, 'mp4'], [/^ID3/, 'mp3'], [/^OggS/, 'ogg'], [/^fLaC/, 'flac'], [/^<svg|^<\?xml/, 'svg']];
const sniff = (buf) => { const h = buf.subarray(0, 16).toString('latin1'); return MAGIC.find(([re]) => re.test(h))?.[1] || ''; };
const safeName = (s) => String(s || '').replace(/[\\/]/g, '_').replace(/[^\w .()-]+/g, '_').replace(/^\.+/, '').slice(0, 120);

// The JSON can be MBs and run results are kept in the run history: it is handed to the engine through this one-shot stash (by run id), not through the result.
const stash = new Map(); export const takeStash = (id) => { const v = stash.get(id); stash.delete(id); return v; };

// the node wired to the encoder's "in:src" port (via its give port)
const wired = (p, node, handle, from) => { const e = p.edges.find((x) => x.target === node.id && x.targetHandle === handle && x.sourceHandle === from); return e && p.nodes.find((n) => n.id === e.source); };

export function encodeNode(project, src) {
  const dir = projectDir(project.id);
  if (src.type === 'context') { const text = String(src.data?.text || ''); if (!text) throw new Error('The Context node has no text.'); return { type: 'context', data: Buffer.from(text, 'utf8').toString('base64'), name: `${src.data?.label || 'context'}.txt`, ext: 'txt' }; }
  const rel = src.type === 'media' ? src.data?.file : src.type === 'transcript' ? src.data?.file : (src.data?.files || [])[0]; if (!rel) throw new Error(`The ${src.type} node has no file.`);
  const abs = src.type === 'assets' ? inDir(dir, rel) : inDir(path.join(dir, DIR[src.type]), rel); // assets keep their "assets/…" path
  if (!fs.existsSync(abs)) throw new Error(`“${rel}” does not exist in the project.`);
  const size = fs.statSync(abs).size; if (size > B64_MAX) throw new Error(`“${rel}” is ${(size / 1048576).toFixed(1)} MB: the encoder takes files up to ${B64_MAX / 1048576} MB (the JSON lives inside a Variable).`);
  const name = path.basename(abs); return { type: src.type, data: fs.readFileSync(abs).toString('base64'), name, ext: path.extname(name).slice(1).toLowerCase() };
}
export async function encoderExecutor({ projectId, meta, params, emit }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'base64enc'); if (!node) throw new Error('Base64 Encoder node not found.');
  meta.label = 'base64 encode';
  const src = wired(p, node, 'in:src', 'give'); if (!src || !B64_TYPES.includes(src.type)) throw new Error('Wire a Media, Assets, Transcript or Context node\'s “give” port to its input.');
  const env = encodeNode(p, src); const json = JSON.stringify(env);
  emit({ type: 'log', text: `Encoded ${env.name} (${(json.length / 1024).toFixed(0)} KB of JSON).` });
  stash.set(meta.id, json); return { encoded: true, encodedType: env.type, bytes: json.length };
}

export function decodeEnvelope(text) {
  let j; try { j = JSON.parse(String(text || '').trim()); } catch { throw new Error('The input is not valid JSON. Expected {"type": "media", "data": "<base64>"}.'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('The input JSON must be an object with a "type" and a "data" key.');
  if (!B64_TYPES.includes(j.type)) throw new Error(`Unsupported "type" “${String(j.type).slice(0, 30)}”: use ${B64_TYPES.join(', ')}.`);
  if (typeof j.data !== 'string' || !j.data) throw new Error('The "data" key must hold the base64 blob.');
  const buf = Buffer.from(j.data.replace(/^data:[^,]*,/, ''), 'base64'); if (!buf.length) throw new Error('The "data" blob decoded to nothing: is it valid base64?');
  if (buf.length > B64_MAX) throw new Error(`The blob is ${(buf.length / 1048576).toFixed(1)} MB: the decoder takes up to ${B64_MAX / 1048576} MB.`);
  return { type: j.type, buf, name: j.name, ext: j.ext };
}
export async function decoderExecutor({ projectId, meta, params, emit }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'base64dec'); if (!node) throw new Error('Base64 Decoder node not found.');
  meta.label = 'base64 decode';
  const v = wired(p, node, 'in:json', 'value'); if (!v || v.type !== 'variable') throw new Error('Wire a Variable (text holding the JSON) to its input.');
  const { type, buf, name, ext } = decodeEnvelope(v.data?.value);
  if (type === 'context') { emit({ type: 'log', text: `Decoded ${buf.length} bytes of text.` }); stash.set(meta.id, buf.toString('utf8')); return { decoded: { type } }; }
  const e = String(ext || path.extname(String(name || '')).slice(1) || sniff(buf) || (type === 'transcript' ? 'srt' : 'bin')).toLowerCase().replace(/[^a-z0-9]/g, '');
  const base = safeName(String(name || '').replace(/\.[^.]*$/, '')) || `decoded-${Date.now().toString(36)}`;
  const dir = path.join(projectDir(projectId), DIR[type]); ensureDir(dir);
  let file = `${base}.${e}`; for (let i = 2; fs.existsSync(inDir(dir, file)) && !fs.readFileSync(inDir(dir, file)).equals(buf); i++) file = `${base}-${i}.${e}`; // never overwrite a different file
  fs.writeFileSync(inDir(dir, file), buf);
  emit({ type: 'log', text: `Decoded ${buf.length} bytes into ${DIR[type]}/${file}.` });
  return { decoded: { type, file: type === 'assets' ? `assets/${file}` : file } };
}
