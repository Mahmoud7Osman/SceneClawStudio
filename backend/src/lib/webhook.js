// Webhook delivery for the Finish node: POST the rendered file to a URL the user chose.
//   multipart  multipart/form-data: the file under the key the user names, plus optional extra text fields
//   json       a JSON body the user writes; $$media_data$$ becomes the file as base64 (JSON only)
//   binary     the raw file as the request body (Content-Type = the video's type)
// Placeholders (headers, fields, JSON): $$media_data$$ (JSON only), $$media_name$$, $$media_mime$$, $$media_size$$, $$project$$, $$project_id$$, $$run_id$$, $$format$$.
import fs from 'node:fs';
import path from 'node:path';
import { MIME } from './exporter.js';
import { checkHeader } from './outwebhook.js';

export const MAX_JSON_BYTES = 256 * 1024 * 1024; // base64 grows the file by a third and the whole body is held in memory
const BODY = ['multipart', 'json', 'binary'];
const FORBIDDEN_HEADERS = /^(host|content-length|connection|transfer-encoding|keep-alive|upgrade|expect)$/i;
export const DEFAULT_JSON = '{\n  "video": "$$media_data$$"\n}';

export function normalizeWebhook(d) {
  const w = d || {};
  const list = (a) => (Array.isArray(a) ? a : []).map((x) => ({ key: String(x?.key || '').trim(), value: String(x?.value ?? '') })).filter((x) => x.key);
  return {
    enabled: !!w.enabled, auto: !!w.auto, url: String(w.url || '').trim(),
    headers: list(w.headers), body: BODY.includes(w.body) ? w.body : 'multipart',
    fileField: String(w.fileField || 'file').trim() || 'file', fields: list(w.fields),
    json: typeof w.json === 'string' && w.json.trim() ? w.json : DEFAULT_JSON,
    retries: Math.min(3, Math.max(0, Math.round(Number(w.retries) || 0))),
  };
}

// Is this JSON template valid once the placeholders are filled in? Returns an error message or null.
export function checkJsonTemplate(text) {
  try { JSON.parse(fill(text, { media_data: 'AAAA', media_name: 'a.mp4', media_mime: 'video/mp4', media_size: '1', project: 'p', project_id: 'p', run_id: 'r', format: 'mp4' }, true)); return null; }
  catch (e) { return e.message; }
}
// Replace $$name$$ placeholders. In JSON text, string values are escaped so quotes/newlines in a project name cannot break the document.
function fill(text, vars, asJson, jsonOnly = true) {
  return String(text).replace(/\$\$([a-z_]+)\$\$/g, (m, name) => {
    if (!(name in vars)) return m;
    if (name === 'media_data' && !asJson) throw new Error('$$media_data$$ (the video as base64) only works in a JSON body. Use the “Multipart” or “Raw file” body to send the file itself.');
    const v = String(vars[name]);
    return asJson && name !== 'media_data' && name !== 'media_size' ? JSON.stringify(v).slice(1, -1) : v;
  });
}

export function describe(cfg) { return `POST ${cfg.url} as ${cfg.body === 'multipart' ? `multipart/form-data (file key “${cfg.fileField}”)` : cfg.body === 'json' ? 'JSON' : 'raw file'}`; }

// Send `file` (absolute path). ctx = { name, project, projectId, runId, format }. Returns { status, snippet, attempts }.
export async function sendWebhook({ cfg, file, ctx, signal, log = () => {} }) {
  let url; try { url = new URL(cfg.url); } catch { throw new Error('The webhook URL is not a valid URL.'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('The webhook URL must start with http:// or https://');
  if (!fs.existsSync(file)) throw new Error('The rendered file is gone from the project folder (downloaded and removed?). Render again.');
  const size = fs.statSync(file).size; const ext = path.extname(file).slice(1).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  const vars = { media_data: '', media_name: ctx.name, media_mime: mime, media_size: size, project: ctx.project, project_id: ctx.projectId, run_id: ctx.runId, format: ctx.format || ext };

  const headers = {};
  for (const h of cfg.headers) {
    if (FORBIDDEN_HEADERS.test(h.key)) { log(`Header “${h.key}” is set by the system and was ignored.`); continue; }
    if (cfg.body === 'multipart' && /^content-type$/i.test(h.key)) { log('Content-Type header ignored: multipart needs its own boundary.'); continue; }
    const v = fill(h.value, vars, false); checkHeader(h.key, v); headers[h.key] = v; // a bad name / value is a settings error: reported as such, not retried
  }
  const build = async () => {
    if (cfg.body === 'json') {
      if (size > MAX_JSON_BYTES) throw new Error(`The video is ${(size / 1048576).toFixed(0)} MB; as base64 it would be ${(size * 1.37 / 1048576).toFixed(0)} MB, over the ${MAX_JSON_BYTES / 1048576} MB limit for JSON bodies. Lower the quality/size in the Render dialog or use the Multipart or Raw file body.`);
      const needsData = cfg.json.includes('$$media_data$$');
      const text = fill(cfg.json, { ...vars, media_data: needsData ? (await fs.promises.readFile(file)).toString('base64') : '' }, true);
      try { JSON.parse(text); } catch (e) { throw new Error(`The JSON body is not valid: ${e.message}`); }
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
      return text;
    }
    if (cfg.body === 'binary') {
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = mime;
      return fs.openAsBlob(file, { type: mime });
    }
    const fd = new FormData(); // text fields first, the file last (some servers stop reading at the file)
    for (const f of cfg.fields) fd.append(f.key, fill(f.value, vars, false));
    fd.append(cfg.fileField, await fs.openAsBlob(file, { type: mime }), ctx.name);
    return fd;
  };

  log(`${describe(cfg)} · ${(size / 1048576).toFixed(1)} MB${cfg.body === 'json' && cfg.json.includes('$$media_data$$') ? ' (≈' + (size * 1.37 / 1048576).toFixed(1) + ' MB as base64)' : ''}`);
  if (Object.keys(headers).length) log(`Headers: ${Object.keys(headers).join(', ')}`);
  let last;
  for (let attempt = 0; attempt <= cfg.retries; attempt++) {
    if (signal?.aborted) throw new Error('cancelled');
    if (attempt) { log(`Retry ${attempt} of ${cfg.retries} in ${2 * attempt}s…`); await new Promise((r) => setTimeout(r, 2000 * attempt)); }
    try {
      const body = await build();
      const res = await fetch(url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(30 * 60 * 1000)]) });
      const snippet = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 500);
      if (res.status >= 300 && res.status < 400) throw Object.assign(new Error(`The server answered ${res.status} (redirect to ${res.headers.get('location') || '?'}). Redirects are not followed for a POST: put the final URL in the webhook.`), { final: true });
      log(`Response ${res.status} ${res.statusText}${snippet ? `: ${snippet}` : ''}`);
      if (res.ok) return { status: res.status, snippet, attempts: attempt + 1 };
      last = Object.assign(new Error(`The server answered ${res.status} ${res.statusText}${snippet ? `: ${snippet.slice(0, 200)}` : ''}`), { final: res.status < 500 && res.status !== 429 });
    } catch (e) {
      if (signal?.aborted) throw new Error('cancelled');
      last = e;
      if (e.final || /\$\$media_data\$\$|not valid|limit for JSON|gone from/.test(e.message)) throw e; // retrying cannot fix these
      if (!e.final && e.name !== 'Error') last = new Error(`Could not reach the webhook: ${e.cause?.code || e.cause?.errors?.[0]?.code || e.cause?.message || e.message}`);
    }
    if (last.final) throw last;
  }
  throw last;
}
