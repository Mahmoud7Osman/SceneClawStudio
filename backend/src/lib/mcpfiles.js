// Files sent through MCP tool calls (a parameter wired to a Media / Assets / Examples / Background Track … sub-node, in "new file" mode).
// MCP tool arguments are JSON, so the bytes never travel inside them: the caller passes a REFERENCE and we fetch the bytes ourselves.
// This keeps large images / audio / video out of the calling agent's context. Accepted references, best first:
//   upload:<id>        the caller asked the built-in tool `get_upload_url` for a one-time URL and PUT the file there (curl -T file url):
//                      the bytes go straight from disk to us. Single use, expires after UPLOAD_TTL; no long-lived token is exposed.
//   /abs/path, file:// a file on this machine: only when the MCP request came from this machine (loopback) or from the editor.
//   http(s)://…        a URL we download (size-limited).
//   data:<mime>;base64 small files only (it costs the caller context): last resort.
// The file is then saved into the sub-node's folder (assets/, videos/, examples/…) exactly like a webhook upload.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { projectDir } from './storage.js';
import { ensureDir, safeJoin, slug } from './fsx.js';
import { normalizeType } from './formats.js';
import { MAX_BYTES, baseUrl } from './hookcfg.js';

export const UPLOAD_TOOL = 'get_upload_url';
export const UPLOAD_TTL = 15 * 60 * 1000;
const DATA_MAX = 8 * 1024 * 1024; // a data: URI larger than this is refused (use an upload)
const tmpRoot = () => { const d = path.join(os.tmpdir(), 'sceneclaw-mcp-uploads'); ensureDir(d); return d; };
const uploads = new Map(); // id -> { pid, server, name, file, expires, bytes, done }
const extOf = (n) => path.extname(String(n || '').split(/[?#]/)[0]).slice(1).toLowerCase();

let swept = false;
function sweep() {
  const now = Date.now();
  for (const [id, u] of uploads) if (u.expires < now && !u.busy) { uploads.delete(id); fs.rm(u.file, { force: true }, () => {}); }
  if (!swept) { // files left by an earlier run of the server (the upload list lives in memory)
    swept = true; const d = tmpRoot();
    for (const f of fs.readdirSync(d)) { const fp = path.join(d, f); try { if (now - fs.statSync(fp).mtimeMs > UPLOAD_TTL && ![...uploads.values()].some((u) => u.file === fp)) fs.rmSync(fp, { force: true }); } catch { /* gone */ } }
  }
}

// ---- one-time upload URLs (the built-in tool)
export function newUpload(pid, server, name) {
  sweep();
  const clean = path.basename(String(name || '').trim()) || 'file';
  const id = crypto.randomBytes(18).toString('hex');
  uploads.set(id, { pid, server, name: clean, file: path.join(tmpRoot(), id), expires: Date.now() + UPLOAD_TTL, bytes: 0, done: false });
  const url = `${baseUrl()}/mcp-upload/${id}`;
  return { upload_url: url, ref: `upload:${id}`, method: 'PUT', expires_in_seconds: UPLOAD_TTL / 1000, max_bytes: MAX_BYTES,
    how: `Run: curl -sS -T '<path of the local file>' '${url}'   then pass "upload:${id}" as the file parameter. Do not read the file yourself.` };
}
export const uploadToolDef = (types) => ({ name: UPLOAD_TOOL,
  description: `Get a one-time URL to send a file (image, audio, video, document…) to this server WITHOUT putting its bytes in your context. Upload it from disk with \`curl -sS -T <file> <upload_url>\` (or any HTTP PUT/POST of the raw bytes), then pass the returned "upload:<id>" reference as the file parameter of another tool. The URL works once and expires after ${UPLOAD_TTL / 60000} minutes.${types.length ? ` File types accepted by this server's tools: ${types.join(', ')}.` : ''}`,
  inputSchema: { type: 'object', properties: { file_name: { type: 'string', description: 'Name of the file with its extension, e.g. logo.png or interview.mp4 (the extension decides the file type)' } }, required: ['file_name'], additionalProperties: false } });

// PUT/POST /mcp-upload/:id  (raw body). The id itself is the credential: unguessable, single use, short-lived.
export async function receiveUpload(id, req) {
  sweep(); const u = uploads.get(String(id || ''));
  if (!u) return { status: 404, body: { ok: false, error: 'unknown or expired upload URL: call get_upload_url again' } };
  if (u.done) return { status: 409, body: { ok: false, error: 'this upload URL was already used' } };
  if (u.busy) return { status: 409, body: { ok: false, error: 'an upload to this URL is already in progress' } };
  u.busy = true; let n = 0;
  const limit = new Transform({ transform(chunk, _e, cb) { n += chunk.length; if (n > MAX_BYTES) cb(new Error(`file is larger than ${MAX_BYTES / 1048576} MB`)); else cb(null, chunk); } });
  try { await pipeline(req, limit, fs.createWriteStream(u.file)); }
  catch (e) { u.busy = false; fs.rm(u.file, { force: true }, () => {}); return { status: 413, body: { ok: false, error: e.message } }; }
  u.busy = false;
  if (!n) { fs.rm(u.file, { force: true }, () => {}); return { status: 400, body: { ok: false, error: 'empty body: send the raw file bytes (curl -T <file> <url>)' } }; }
  u.done = true; u.bytes = n;
  return { status: 200, body: { ok: true, ref: `upload:${id}`, bytes: n, next: `Pass "upload:${id}" as the file parameter.` } };
}

// ---- resolving a reference into a file saved in the project.  fmt: formats.js INPUT_FORMATS entry.  ctx: { pid, server, local }
// -> { ref } (what the sub-node stores) or throws an Error with a message for the caller
const unique = (dir, stem, ext) => { let name = `${stem}.${ext}`; for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${stem}-${i}.${ext}`; return name; };
// URL downloads must not reach this machine's own services (the editor API holds tokens) or, for a remote client, the private network.
// The check runs on the address actually connected to (a custom DNS lookup), and again on every redirect hop.
const LOOPBACK = new net.BlockList(); LOOPBACK.addSubnet('127.0.0.0', 8); LOOPBACK.addSubnet('0.0.0.0', 8); LOOPBACK.addAddress('::1', 'ipv6'); LOOPBACK.addAddress('::', 'ipv6');
const PRIVATE = new net.BlockList();
for (const [a, n] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['100.64.0.0', 10], ['224.0.0.0', 4], ['240.0.0.0', 4]]) PRIVATE.addSubnet(a, n);
for (const [a, n] of [['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) PRIVATE.addSubnet(a, n, 'ipv6');
function blocked(addr, local) {
  const a = String(addr).replace(/^::ffff:(?=\d+\.)/i, ''); const type = net.isIPv6(a) ? 'ipv6' : 'ipv4';
  return LOOPBACK.check(a, type) || (!local && PRIVATE.check(a, type));
}
const guardedLookup = (local) => (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (err, list) => {
  if (err) return cb(err);
  const bad = list.find((x) => blocked(x.address, local)); if (bad) return cb(Object.assign(new Error(`${host} points at ${bad.address}, a${local ? ' loopback' : ' local or private'} address: downloads from there are not allowed`), { code: 'EBLOCKED' }));
  return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
});
async function fetchTo(url, file, local) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 120000);
  try {
    let u = new URL(url); let res;
    for (let hop = 0; ; hop++) {
      const host = u.hostname.replace(/^\[|\]$/g, '');
      if (net.isIP(host) && blocked(host, local)) throw new Error(`${host} is a${local ? ' loopback' : ' local or private'} address: downloads from there are not allowed`);
      res = await new Promise((ok, bad) => { const q = (u.protocol === 'https:' ? https : http).get(u, { lookup: guardedLookup(local), signal: ac.signal }, ok); q.on('error', bad); });
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); if (hop >= 5) throw new Error('download failed: too many redirects');
        u = new URL(res.headers.location, u); if (!/^https?:$/.test(u.protocol)) throw new Error('download failed: redirected to a non-http(s) URL'); continue;
      }
      break;
    }
    if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); throw new Error(`download failed: HTTP ${res.statusCode}`); }
    const len = Number(res.headers['content-length'] || 0); if (len > MAX_BYTES) { res.resume(); throw new Error(`file is larger than ${MAX_BYTES / 1048576} MB`); }
    let n = 0; const limit = new Transform({ transform(chunk, _e, cb) { n += chunk.length; if (n > MAX_BYTES) cb(new Error(`file is larger than ${MAX_BYTES / 1048576} MB`)); else cb(null, chunk); } });
    await pipeline(res, limit, fs.createWriteStream(file));
    return { type: String(res.headers['content-type'] || '').split(';')[0].trim() };
  } catch (e) { fs.rm(file, { force: true }, () => {}); throw new Error(e.name === 'AbortError' ? 'download timed out' : e.message); } finally { clearTimeout(t); }
}
export async function materialize(raw, fmt, ctx, label) {
  const v = String(raw ?? '').trim(); if (!v) throw new Error(`“${label}”: empty file reference`);
  const dir = path.join(projectDir(ctx.pid), fmt.dir); ensureDir(dir);
  const accept = (ext, what) => { const e = normalizeType(ext); if (!fmt.types.includes(e)) throw new Error(`“${label}”: ${what} is not an accepted file type here; use one of ${fmt.types.join(', ')}`); return e; };
  const finish = (name) => ({ ref: fmt.list || fmt.ref ? `${fmt.dir}/${name}` : name, name });
  const stemOf = (n) => slug(path.basename(n).replace(/\.[^.]+$/, '')).slice(0, 60) || 'mcp-file';
  if (v.startsWith('upload:')) {
    sweep(); const u = uploads.get(v.slice(7));
    if (!u || u.pid !== ctx.pid) throw new Error(`“${label}”: unknown or expired upload reference; call ${UPLOAD_TOOL} and upload again`);
    if (!u.done) throw new Error(`“${label}”: nothing was uploaded to that URL yet (curl -sS -T <file> <upload_url>)`);
    const ext = accept(extOf(u.name), `“${u.name}”`); const name = unique(dir, stemOf(u.name), ext);
    try { fs.renameSync(u.file, safeJoin(dir, name)); } catch { fs.copyFileSync(u.file, safeJoin(dir, name)); fs.rmSync(u.file, { force: true }); }
    uploads.delete(v.slice(7)); return finish(name);
  }
  if (v.startsWith('data:')) {
    const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(v); if (!m || !m[2]) throw new Error(`“${label}”: a data: URI must be base64 (data:<type>;base64,…)`);
    const ext = accept(m[1], `type “${m[1]}”`); const buf = Buffer.from(m[3], 'base64');
    if (!buf.length) throw new Error(`“${label}”: the data: URI is empty`); if (buf.length > DATA_MAX) throw new Error(`“${label}”: inline data is limited to ${DATA_MAX / 1048576} MB; use ${UPLOAD_TOOL} instead`);
    const name = unique(dir, 'mcp-file', ext); fs.writeFileSync(safeJoin(dir, name), buf); return finish(name);
  }
  if (/^https?:\/\//i.test(v)) {
    const tmp = path.join(tmpRoot(), crypto.randomBytes(8).toString('hex')); const { type } = await fetchTo(v, tmp, !!ctx.local);
    let ext = normalizeType(extOf(new URL(v).pathname)); if (!fmt.types.includes(ext)) ext = normalizeType(type);
    try { ext = accept(ext, `the download (${extOf(new URL(v).pathname) || type || 'unknown type'})`); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    const name = unique(dir, stemOf(new URL(v).pathname) || 'download', ext);
    try { fs.renameSync(tmp, safeJoin(dir, name)); } catch { fs.copyFileSync(tmp, safeJoin(dir, name)); fs.rmSync(tmp, { force: true }); }
    return finish(name);
  }
  // a local path
  if (!ctx.local) throw new Error(`“${label}”: local file paths only work when the MCP client runs on the same machine; use ${UPLOAD_TOOL} or an http(s) URL`);
  let p = v; if (/^file:\/\//i.test(p)) { try { p = fileURLToPath(p); } catch { throw new Error(`“${label}”: bad file:// URI`); } }
  if (p.startsWith('~/')) p = path.join(os.homedir(), p.slice(2));
  if (!path.isAbsolute(p)) throw new Error(`“${label}”: “${v}” is not an absolute path, a URL, an upload:<id> or a data: URI`);
  const ext = accept(extOf(p), `“${path.basename(p)}”`);
  let st; try { st = fs.statSync(p); } catch { throw new Error(`“${label}”: file not found: ${p}`); }
  if (!st.isFile()) throw new Error(`“${label}”: not a file: ${p}`); if (st.size > MAX_BYTES) throw new Error(`“${label}”: file is larger than ${MAX_BYTES / 1048576} MB`);
  const name = unique(dir, stemOf(p), ext); fs.copyFileSync(p, safeJoin(dir, name)); return finish(name);
}
// the parameter description the AI reads
export const fileAbout = (fmt) => `A NEW ${fmt.label} file (${fmt.types.join(', ')})${fmt.list ? '; one reference or a list of references' : ''}. Never put file contents here: pass a reference. Best: call ${UPLOAD_TOOL}, upload the file with curl -T, then pass the "upload:<id>" it returns. Also accepted: an absolute local path (when you run on the same machine as this server), an http(s) URL to download, or (small files only) a data:<type>;base64,… URI`;
