// Outgoing Webhook: builds an HTTP request from a node's settings + project-wide placeholders and sends it.
//   body 'json'      the fields become a JSON object (keys may be dotted paths: data.project); each field has an optional type
//   body 'multipart' the fields become form parts; a field of type "file" attaches the latest render
//   body 'raw'       the latest render is the request body
import fs from 'node:fs';
import { projectVars, expand, placeholdersIn } from './placeholders.js';
import { normalizeInputs, resolveInputs, typed } from './outinputs.js';

export const METHODS = ['POST', 'PUT', 'PATCH'];
export const BODIES = ['json', 'multipart', 'raw'];
export const TYPES = ['text', 'number', 'boolean', 'json', 'file'];
const FORBIDDEN = /^(host|content-length|connection|transfer-encoding|keep-alive|upgrade|expect)$/i;
// HTTP only carries header names made of token characters and values in Latin-1 without line breaks: anything else is a settings error, not a network one
export function checkHeader(key, value) {
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key)) throw new Error(`Header name “${key}” is not allowed in HTTP (letters, digits and - only; no spaces).`);
  if (!/^[\t\x20-\x7e\x80-\xff]*$/.test(value)) throw new Error(`Header “${key}”: its value contains characters HTTP headers cannot carry (non-Latin text such as an Arabic $$project$$, or a line break). Put it in the body, or percent-encode it.`);
}
const MAX_JSON_BYTES = 256 * 1024 * 1024;

export function normalizeOut(d, nodeId) {
  const o = d || {};
  return {
    nodeId, inputs: normalizeInputs(o.inputs),
    url: String(o.url || '').trim(), method: METHODS.includes(o.method) ? o.method : 'POST',
    headers: (Array.isArray(o.headers) ? o.headers : []).map((x) => ({ key: String(x?.key || '').trim(), value: String(x?.value ?? '') })).filter((x) => x.key),
    body: BODIES.includes(o.body) ? o.body : 'json',
    fields: (Array.isArray(o.fields) ? o.fields : []).map((f) => ({ id: f?.id, key: String(f?.key || '').trim(), type: TYPES.includes(f?.type) ? f.type : 'text', value: String(f?.value ?? '') })).filter((f) => f.key),
    rawJson: typeof o.rawBody === 'string', rawBody: String(o.rawBody ?? '').trim() || '{}', // JSON body edited in the panel (visual tree or raw text; a template with $$placeholders$$). Without it, built from the fields (older projects)
    retries: Math.min(3, Math.max(0, Math.round(Number(o.retries) || 0))), timeoutSec: Math.min(1800, Math.max(5, Math.round(Number(o.timeoutSec) || 120))),
  };
}
const toks = (p) => String(p).replace(/\[(\d+)\]/g, '.$1').split('.').map((s) => s.trim()).filter(Boolean);
const BAD_KEY = new Set(['__proto__', 'prototype', 'constructor']);
function setPath(obj, p, v) {
  const t = toks(p); if (!t.length) return; if (t.some((k) => BAD_KEY.has(k))) throw new Error(`The key “${p}” uses a reserved name (__proto__, prototype or constructor).`);
  let o = obj;
  for (let i = 0; i < t.length - 1; i++) { const k = t[i]; if (!Object.hasOwn(o, k)) o[k] = /^\d+$/.test(t[i + 1]) ? [] : {}; o = o[k]; if (o === null || typeof o !== 'object') throw new Error(`The key “${p}” goes inside “${t.slice(0, i + 1).join('.')}”, which another field or input already sets to a value.`); }
  const k = t[t.length - 1]; if (Object.hasOwn(o, k) && o[k] !== null && typeof o[k] === 'object') throw new Error(`The key “${p}” would replace the keys other fields or inputs put inside it.`); o[k] = v;
}

// Build the request. preview=true never reads the video: base64 / file parts are described instead (dry run for the panel).
export async function buildRequest(projectId, cfg, ctx = {}, { preview = false, log = () => {} } = {}) {
  const pv = projectVars(projectId, ctx); const video = pv.video; const warn = (m) => log(m);
  const stub = preview ? { vars: pv.vars, video: video && { ...video, file: null } } : pv;
  const ex = async (t, mode) => {
    if (preview && placeholdersIn(t).includes('video_data')) { // describe the video, and still fill in every other placeholder
      if (mode === 'form') throw new Error('$$video_data$$ cannot go into a text field of a multipart body: use a field of type “File”.');
      const MARK = '\u0000video_data\u0000'; const desc = video ? `<base64 of ${video.name}, ${video.size} bytes>` : '';
      return (await expand(String(t).replace(/\$\$video_data\$\$/g, MARK), stub, mode, warn)).split(MARK).join(mode === 'json' ? JSON.stringify(desc).slice(1, -1) : mode === 'url' ? encodeURIComponent(desc) : desc);
    }
    return expand(t, stub, mode, warn);
  };
  let url; try { url = new URL(await ex(cfg.url, 'url')); } catch { throw new Error('The webhook URL is not a valid URL (check it and any placeholders in it).'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('The webhook URL must start with http:// or https://');
  const headers = {};
  for (const h of cfg.headers) { if (FORBIDDEN.test(h.key)) { warn(`Header “${h.key}” is set by the system and was ignored.`); continue; } if (cfg.body === 'multipart' && /^content-type$/i.test(h.key)) { warn('Content-Type header ignored: multipart needs its own boundary.'); continue; } const v = await ex(h.value, 'plain'); checkHeader(h.key, v); headers[h.key] = v; }
  const hasCT = () => Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
  const needVideo = (what) => { if (!video) throw new Error(`${what} needs a rendered video, and this project has none yet. Render it first.`); };
  let body; let shown; const files = [];
  // inputs supplied by other nodes (wired to the node's input ports). A missing / empty one is left out of the request, with a note.
  const ins = [];
  if (cfg.body === 'raw' && cfg.inputs?.length) warn('Inputs are not sent with a raw body (the video is the whole body).');
  else if (cfg.inputs?.length && cfg.nodeId) for (const r of resolveInputs(projectId, cfg.nodeId, cfg.inputs.filter((i) => i.include !== false))) {
    if (r.error) throw new Error(`input “${r.input.name}” (${r.supplier}): ${r.error}.`);
    if (r.empty) { warn(`input “${r.input.name}”: ${r.empty}, so it was left out.`); continue; }
    ins.push(r);
  }
  if (cfg.body === 'json') {
    let obj = {};
    if (cfg.rawJson) {
      const t = await ex(cfg.rawBody, 'json');
      try { obj = JSON.parse(t); } catch (e) { throw new Error(`The hand-written JSON body is not valid JSON (${e.message}).`); }
      if (ins.length && (obj === null || typeof obj !== 'object' || Array.isArray(obj))) throw new Error('Inputs can only be added to a JSON body whose top level is an object { … }.');
    }
    for (const f of cfg.rawJson ? [] : cfg.fields) {
      let v; const where = `field “${f.key}”`;
      if (f.type === 'file') {
        if (f.value.trim() !== '$$video_data$$') throw new Error(`${where}: a File field must hold exactly $$video_data$$.`);
        if (!video) { warn(`${where}: no rendered video yet, sent as null.`); v = null; } else if (preview) v = `<base64 of ${video.name}, ${video.size} bytes>`; else { if (video.size > MAX_JSON_BYTES) throw new Error(`The video is ${(video.size / 1048576).toFixed(0)} MB: too big for a JSON body (limit ${MAX_JSON_BYTES / 1048576} MB as base64). Use a multipart or raw body.`); v = (await fs.promises.readFile(video.file)).toString('base64'); }
      } else if (f.type === 'number') { const t = (await ex(f.value, 'plain')).trim(); v = Number(t); if (t === '' || Number.isNaN(v)) throw new Error(`${where}: “${t}” is not a number.`); }
      else if (f.type === 'boolean') { const t = (await ex(f.value, 'plain')).trim().toLowerCase(); if (!['true', 'false', '1', '0', 'yes', 'no'].includes(t)) throw new Error(`${where}: “${t}” is not true or false.`); v = ['true', '1', 'yes'].includes(t); }
      else if (f.type === 'json') { const t = await ex(f.value, 'json'); try { v = JSON.parse(t); } catch (e) { throw new Error(`${where}: not valid JSON (${e.message}).`); } }
      else v = await ex(f.value, 'plain');
      setPath(obj, f.key, v);
    }
    for (const r of ins) {
      if (r.files) {
        const enc = [];
        for (const f of r.files) { if (f.size > MAX_JSON_BYTES) throw new Error(`input “${r.input.name}”: ${f.name} is ${(f.size / 1048576).toFixed(0)} MB: too big for a JSON body. Use a multipart body.`); enc.push(preview ? `<base64 of ${f.name}, ${f.size} bytes>` : (await fs.promises.readFile(f.file)).toString('base64')); }
        setPath(obj, r.input.name, enc.length === 1 ? enc[0] : enc);
      } else setPath(obj, r.input.name, typed(r.input, r.text));
    }
    body = shown = JSON.stringify(obj, null, preview ? 2 : 0); if (!hasCT()) headers['Content-Type'] = 'application/json';
    if (!preview) shown = body;
  } else if (cfg.body === 'multipart') {
    const fd = new FormData(); const parts = [];
    for (const f of cfg.fields.filter((x) => x.type !== 'file')) { const v = await ex(f.value, 'form'); fd.append(f.key, v); parts.push(`${f.key} = ${v}`); }
    for (const f of cfg.fields.filter((x) => x.type === 'file')) {
      if (f.value.trim() !== '$$video_data$$') throw new Error(`field “${f.key}”: a File field must hold exactly $$video_data$$.`);
      if (!video) { warn(`field “${f.key}”: no rendered video yet, the file part was left out.`); continue; }
      if (!preview) fd.append(f.key, await fs.openAsBlob(video.file, { type: video.mime }), video.name); files.push(f.key); parts.push(`${f.key} = <file ${video.name}, ${video.size} bytes, ${video.mime}>`);
    }
    for (const r of ins) {
      if (r.files) for (const f of r.files) { if (!preview) fd.append(r.input.name, await fs.openAsBlob(f.file, { type: f.mime }), f.name); files.push(r.input.name); parts.push(`${r.input.name} = <file ${f.name}, ${f.size} bytes, ${f.mime}>`); }
      else { const val = typed(r.input, r.text); const v = r.input.type === 'json' ? JSON.stringify(val) : String(val); fd.append(r.input.name, v); parts.push(`${r.input.name} = ${v.length > 300 ? `${v.slice(0, 300)}… (${v.length} chars)` : v}`); }
    }
    body = fd; shown = parts.join('\n');
  } else {
    needVideo('A raw body');
    if (!hasCT()) headers['Content-Type'] = video.mime; body = preview ? null : fs.openAsBlob(video.file, { type: video.mime }); shown = `<the file ${video.name}, ${video.size} bytes, ${video.mime}>`;
  }
  return { method: cfg.method, url: url.toString(), headers, body, shown, files, vars: pv.vars };
}

export async function sendOut({ projectId, cfg, ctx, signal, log = () => {} }) {
  let last;
  for (let attempt = 0; attempt <= cfg.retries; attempt++) {
    if (signal?.aborted) throw new Error('cancelled');
    if (attempt) { log(`Retry ${attempt} of ${cfg.retries} in ${2 * attempt}s…`); await new Promise((r) => setTimeout(r, 2000 * attempt)); }
    const req = await buildRequest(projectId, cfg, ctx, { log: attempt ? () => {} : log }); // build errors (bad template, no video) cannot be fixed by retrying: they throw out
    if (!attempt) { log(`${req.method} ${req.url} · ${cfg.body}${req.files.length ? ` · file part ${req.files.join(', ')}` : ''}`); if (Object.keys(req.headers).length) log(`Headers: ${Object.keys(req.headers).join(', ')}`); if (cfg.body === 'json') { const b = req.shown.replace(/([?&](?:token|reverse_proxy)=)[^&"\s\\]+/g, '$1…'); log(`Body: ${b.slice(0, 400)}${b.length > 400 ? '…' : ''}`); } } // link keys ($$video_url$$) stay out of the run log
    try {
      const res = await fetch(req.url, { method: req.method, headers: req.headers, body: await req.body, redirect: 'manual', signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(cfg.timeoutSec * 1000)]) });
      const snippet = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 500);
      if (res.status >= 300 && res.status < 400) throw Object.assign(new Error(`The server answered ${res.status} (redirect to ${res.headers.get('location') || '?'}). Redirects are not followed: use the final URL.`), { final: true });
      log(`Response ${res.status} ${res.statusText}${snippet ? `: ${snippet}` : ''}`);
      if (res.ok) return { status: res.status, snippet, attempts: attempt + 1 };
      last = Object.assign(new Error(`The server answered ${res.status} ${res.statusText}${snippet ? `: ${snippet.slice(0, 200)}` : ''}`), { final: res.status < 500 && res.status !== 429 });
    } catch (e) {
      if (signal?.aborted) throw new Error('cancelled');
      last = e.final || e.message?.startsWith('The server') ? e : new Error(`Could not reach the webhook: ${e.name === 'TimeoutError' ? `no answer within ${cfg.timeoutSec}s` : e.cause?.code || e.cause?.errors?.[0]?.code || e.cause?.message || e.message}`);
    }
    if (last.final) throw last;
  }
  throw last;
}
