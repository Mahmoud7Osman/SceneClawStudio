// Minimal MCP (streamable HTTP) client for the local Voicebox server. Config mirrors the .mcp.json entry:
//   { "voicebox": { "url": "http://127.0.0.1:17493/mcp", "headers": { "X-Voicebox-Client-Id": "claude-code" } } }
// Where Voicebox runs. Precedence: Settings → Voice (saved in <data folder>/voicebox_config.json) > VOICEBOX_URL env (Docker) > 127.0.0.1:17493.
import path from 'node:path';
import { config } from '../config.js';
import { readJson, writeJson } from './fsx.js';
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 17493;
const cfgFile = () => path.join(config.home, 'voicebox_config.json');
function envEndpoint() {
  try { const u = new URL(process.env.VOICEBOX_URL); return { host: u.hostname, port: Number(u.port) || DEFAULT_PORT }; } catch { return {}; }
}
// { host, port } actually in use; `saved` tells whether Settings overrides the env/default
export function voiceboxEndpoint() {
  const saved = readJson(cfgFile(), {}) || {}; const env = envEndpoint();
  return { host: saved.host || env.host || DEFAULT_HOST, port: Number(saved.port) || env.port || DEFAULT_PORT };
}
export function saveVoiceboxEndpoint({ host, port }) {
  host = String(host || '').trim() || DEFAULT_HOST; port = Number(port) || DEFAULT_PORT;
  if (!/^[A-Za-z0-9._-]+$/.test(host)) throw Object.assign(new Error('Host must be a name or IP address, without http:// or a port.'), { status: 400 });
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Object.assign(new Error('Port must be between 1 and 65535.'), { status: 400 });
  writeJson(cfgFile(), { host, port }); return { host, port };
}
// Read on every access, so a change in Settings applies to the next call without a restart.
export const VOICEBOX = {
  get url() { const e = voiceboxEndpoint(); return `http://${e.host}:${e.port}/mcp/`; },
  get base() { const e = voiceboxEndpoint(); return `http://${e.host}:${e.port}`; },
  get headers() { return { 'X-Voicebox-Client-Id': process.env.VOICEBOX_CLIENT_ID || 'claude-code' }; },
};

// An SSE reply can carry several events (progress notifications, then the answer), and one event's data can span several "data:" lines:
// the answer is the message with our request id (else the last one with a result or an error).
function fromSse(text, id) {
  const msgs = [];
  for (const ev of text.split(/\r?\n\r?\n/)) {
    const d = ev.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
    if (d.trim()) { try { msgs.push(JSON.parse(d)); } catch { /* not JSON: skip */ } }
  }
  return msgs.find((m) => id != null && m?.id === id) || msgs.filter((m) => m && ('result' in m || 'error' in m)).pop() || msgs.pop() || {};
}
async function rpc(method, params, id, session) {
  const r = await fetch(VOICEBOX.url, {
    method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...VOICEBOX.headers, ...(session ? { 'mcp-session-id': session } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(id ? { id } : {}) }),
  });
  if (!r.ok) throw new Error(`Voicebox answered HTTP ${r.status}`);
  const text = await r.text();
  const msg = /event-stream/.test(r.headers.get('content-type') || '') || /^data:/m.test(text) ? fromSse(text, id) : text.trim() ? JSON.parse(text) : {};
  if (msg.error) throw new Error(msg.error.message || 'Voicebox error');
  return { msg, session: r.headers.get('mcp-session-id') || session };
}

// Runs fn(call) inside one MCP session. call(name, args) -> structured result (or parsed text).
export async function withVoicebox(fn) {
  let s;
  try { s = (await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'sceneclaw', version: '1' } }, 1)).session; }
  catch (e) { throw new Error(`Cannot reach Voicebox at ${VOICEBOX.url} (${e.message}). Is Voicebox running?`); }
  await rpc('notifications/initialized', {}, null, s).catch(() => {});
  let n = 2;
  const call = async (name, args = {}) => {
    const { msg } = await rpc('tools/call', { name, arguments: args }, n++, s);
    const res = msg.result || {};
    if (res.isError) throw new Error(res.content?.map((c) => c.text).join(' ') || `${name} failed`);
    if (res.structuredContent) return res.structuredContent;
    const t = (res.content || []).map((c) => c.text || '').join('');
    try { return JSON.parse(t); } catch { return { text: t }; }
  };
  try { return await fn(call); }
  finally { if (s) fetch(VOICEBOX.url, { method: 'DELETE', headers: { ...VOICEBOX.headers, 'mcp-session-id': s }, signal: AbortSignal.timeout(5000) }).catch(() => {}); } // end the MCP session (Voicebox would keep it otherwise)
}

// Voicebox's REST API (same host as the MCP endpoint): used to free GPU memory without stopping Voicebox.
async function rest(path, method = 'GET') {
  let r;
  try { r = await fetch(`${VOICEBOX.base}${path}`, { method, headers: VOICEBOX.headers, signal: AbortSignal.timeout(30000) }); }
  catch (e) { throw new Error(`Cannot reach Voicebox at ${VOICEBOX.base} (${e.message}). Is Voicebox running?`); }
  if (!r.ok) throw new Error(`Voicebox answered HTTP ${r.status} for ${path}`);
  return r.json();
}
// Models currently held in memory ([{model_name, display_name}]).
export async function loadedModels() {
  const d = await rest('/models/status');
  return (Array.isArray(d) ? d : d.models || []).filter((m) => m.loaded);
}
// Unload every loaded model (TTS, STT, LLM) from memory; nothing is deleted from disk. Returns the display names unloaded.
export async function unloadModels() {
  const done = [];
  for (const m of await loadedModels()) { await rest(`/models/${encodeURIComponent(m.model_name)}/unload`, 'POST'); done.push(m.display_name || m.model_name); }
  return done;
}

export const listProfiles = () => withVoicebox((call) => call('voicebox.list_profiles'));

// REST profile list: carries what the MCP list omits (id, language, engine). Preset Qwen CustomVoice profiles have engine "qwen_custom_voice".
export const restProfiles = async () => { const d = await rest('/profiles'); return Array.isArray(d) ? d : d.profiles || []; };
export const profileEngine = (p) => p?.preset_engine || p?.default_engine || null;
// Speak through REST /generate (the MCP speak tool has no tone field). Returns { generation_id }.
export async function generateWithInstruct({ profile, text, instruct }) {
  const p = (await restProfiles()).find((x) => x.name === profile);
  if (!p) throw new Error(`Voicebox has no voice profile named "${profile}".`);
  let r;
  try {
    r = await fetch(`${VOICEBOX.base}/generate`, { method: 'POST', signal: AbortSignal.timeout(60000), headers: { 'Content-Type': 'application/json', ...VOICEBOX.headers },
      body: JSON.stringify({ profile_id: p.id, text, language: p.language || 'en', engine: profileEngine(p) || 'qwen_custom_voice', instruct: String(instruct).slice(0, 500) }) });
  } catch (e) { throw new Error(`Cannot reach Voicebox at ${VOICEBOX.base} (${e.message}). Is Voicebox running?`); }
  if (!r.ok) throw new Error(`Voicebox answered HTTP ${r.status} for /generate: ${(await r.text()).slice(0, 300)}`);
  const d = await r.json(); return { generation_id: d.id || d.generation_id, ...d };
}
