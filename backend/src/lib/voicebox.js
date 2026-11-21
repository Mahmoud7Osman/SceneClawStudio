// Minimal MCP (streamable HTTP) client for the local Voicebox server. Config mirrors the .mcp.json entry:
//   { "voicebox": { "url": "http://127.0.0.1:17493/mcp", "headers": { "X-Voicebox-Client-Id": "claude-code" } } }
export const VOICEBOX = {
  url: (process.env.VOICEBOX_URL || 'http://127.0.0.1:17493/mcp').replace(/\/?$/, '/'),
  headers: { 'X-Voicebox-Client-Id': process.env.VOICEBOX_CLIENT_ID || 'claude-code' },
};

async function rpc(method, params, id, session) {
  const r = await fetch(VOICEBOX.url, {
    method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...VOICEBOX.headers, ...(session ? { 'mcp-session-id': session } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(id ? { id } : {}) }),
  });
  if (!r.ok) throw new Error(`Voicebox answered HTTP ${r.status}`);
  const text = await r.text();
  const data = text.match(/^data: (.+)$/m)?.[1] || text;
  const msg = data.trim() ? JSON.parse(data) : {};
  if (msg.error) throw new Error(msg.error.message || 'Voicebox error');
  return { msg, session: r.headers.get('mcp-session-id') || session };
}

// Runs fn(call) inside one MCP session. call(name, args) -> structured result (or parsed text).
export async function withVoicebox(fn) {
  let s;
  try { s = (await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'sceneflow', version: '1' } }, 1)).session; }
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
  return fn(call);
}

// Voicebox's REST API (same host as the MCP endpoint): used to free GPU memory without stopping Voicebox.
const REST = VOICEBOX.url.replace(/mcp\/?$/, '').replace(/\/$/, '');
async function rest(path, method = 'GET') {
  let r;
  try { r = await fetch(`${REST}${path}`, { method, headers: VOICEBOX.headers, signal: AbortSignal.timeout(30000) }); }
  catch (e) { throw new Error(`Cannot reach Voicebox at ${REST} (${e.message}). Is Voicebox running?`); }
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
