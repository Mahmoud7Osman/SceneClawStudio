const j = async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText); return r.json(); };
const body = (method, data) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const api = {
  projects: () => fetch('/api/projects').then(j),
  groups: () => fetch('/api/groups').then(j),
  saveGroups: (groups) => fetch('/api/groups', body('PUT', { groups })).then(j),
  assignProject: (project, group, after) => fetch('/api/groups/assign', body('POST', { project, group, after })).then(j),
  createProject: (name) => fetch('/api/projects', body('POST', { name })).then(j),
  project: (id, open) => fetch(`/api/projects/${id}${open ? '?open=1' : ''}`).then(j), // open: the project is being opened (fires its Startup Trigger)
  saveProject: (id, data) => fetch(`/api/projects/${id}`, body('PUT', data)).then(j),
  moveFile: (scope, data) => fetch(`/api/files/${scope}/move`, body('POST', data)).then(j),
  renameMedia: (scope, data) => fetch(`/api/files/${scope}/videos/rename`, body('POST', data)).then(j),
  mediaTranscripts: (scope, name) => fetch(`/api/files/${scope}/videos/transcripts-of?name=${encodeURIComponent(name)}`).then(j),
  files: (scope, kind = '') => fetch(`/api/files/${scope}/${kind}`).then(j),
  recorderNext: (id, name, ext) => fetch(`/api/projects/${id}/recorder/next?name=${encodeURIComponent(name || '')}&ext=${encodeURIComponent(ext || 'opus')}`).then(j),
  recorderSave: (id, node, blob, ext, name) => fetch(`/api/projects/${id}/recorder/${encodeURIComponent(node)}/save?ext=${encodeURIComponent(ext)}&name=${encodeURIComponent(name || '')}`, { method: 'POST', body: blob }).then(j), // the server numbers the take (<name>_1, _2...) and hands it to the Media node wired to the output
  upload: (scope, kind, file) => fetch(`/api/files/${scope}/${kind}?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file }).then(j),
  // folders inside a Files category (global ignores the kind); files and folders are named by paths relative to the category ("logos/dark/a.png")
  importFiles: (id, data) => fetch(`/api/projects/${id}/import-files`, body('POST', data)).then(j), // { from, files: [{ kind, name }], withTranscripts }
  folders: (scope, kind = '') => fetch(`/api/folders/${scope}/${kind}`).then(j),
  createFolder: (scope, kind, parent, name) => fetch(`/api/folders/${scope}/${kind || 'x'}`, body('POST', { parent, name })).then(j),
  removeFolder: (scope, kind, path) => fetch(`/api/folders/${scope}/${kind || 'x'}?path=${encodeURIComponent(path)}`, { method: 'DELETE' }).then(j),
  relocate: (scope, kind, from, to) => fetch(`/api/files/${scope}/${kind || 'x'}/relocate`, body('POST', { from, to })).then(j),
  remove: (scope, kind, name) => fetch(`/api/files/${scope}/${kind}/${encodeURIComponent(name)}`, { method: 'DELETE' }).then(j),
  previews: (id) => fetch(`/api/projects/${id}/previews`).then(j),
  agents: () => fetch('/api/agents').then(j),
  agentsFull: () => fetch('/api/agents?full=1').then(j),
  agentsMeta: () => fetch('/api/agents-meta').then(j),
  saveAgent: (a) => fetch(`/api/agents/${encodeURIComponent(a.id)}`, body('PUT', a)).then(j),
  deleteAgent: (id) => fetch(`/api/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(j),
  brand: () => fetch('/api/brand').then(j),
  saveBrand: (b) => fetch('/api/brand', body('PUT', b)).then(j),
  duplicateProject: (id, name, parts) => fetch(`/api/projects/${id}/duplicate`, body('POST', { name, ...parts })).then(j),
  deleteProject: (id) => fetch(`/api/projects/${id}`, { method: 'DELETE' }).then(j),
  usage: (id) => fetch(`/api/projects/${id}/usage`).then(j),
  cleanup: (id, targets) => fetch(`/api/projects/${id}/cleanup`, body('POST', { targets })).then(j),
  previewBundle: (id, template) => fetch(`/api/projects/${id}/preview-bundle${template ? `?template=${encodeURIComponent(template)}` : ''}`).then(j),
  scene: (id, node) => fetch(`/api/projects/${id}/nodes/${node}/scene`).then(j),
  versions: (id, node) => fetch(`/api/projects/${id}/nodes/${node}/versions`).then(j),
  version: (id, node, v) => fetch(`/api/projects/${id}/nodes/${node}/versions/${v}`).then(j),
  restoreVersion: (id, node, v) => fetch(`/api/projects/${id}/nodes/${node}/versions/${v}/restore`, { method: 'POST' }).then(j),
  toolbox: () => fetch('/api/toolbox').then(j),
  voiceboxModels: () => fetch('/api/voicebox/models').then(j),
  voiceboxUnload: () => fetch('/api/voicebox/unload', { method: 'POST' }).then(j),
  voiceboxConfig: () => fetch('/api/voicebox/config').then(j),
  saveVoiceboxConfig: (b) => fetch('/api/voicebox/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(j),
  speechInstructions: (project) => fetch(`/api/voicebox/instructions?project=${encodeURIComponent(project)}`).then(j),
  saveSpeechInstruction: (b) => fetch('/api/voicebox/instructions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(j),
  deleteSpeechInstruction: (b) => fetch('/api/voicebox/instructions', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(j),
  webhookFormats: () => fetch('/api/webhook-in/formats').then(j),
  webhookDoc: (pid, node) => fetch(`/api/projects/${pid}/webhook-in/${node}`).then(j),
  webhookLiveDoc: (pid, node, body) => fetch(`/api/projects/${pid}/webhook-in/${node}/doc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(j),
  outwebhookInfo: () => fetch('/api/outwebhook/placeholders').then(j),
  outwebhookValues: (pid) => fetch(`/api/projects/${pid}/outwebhook/values`).then(j),
  outwebhookPreview: (pid, data, event, nodeId) => fetch(`/api/projects/${pid}/outwebhook/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data, event, nodeId }) }).then(j),
  mcpInfo: () => fetch('/api/mcp/info').then(j),
  mcpDoc: (pid, node, body) => fetch(`/api/projects/${pid}/mcp/${node}/doc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(j),
  mcpToken: (pid, node) => fetch(`/api/projects/${pid}/mcp/${node}/token`, { method: 'POST' }).then(j),
  mcpCall: (pid, node, name, args) => fetch(`/api/projects/${pid}/mcp/${node}/call`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, arguments: args }) }).then(j),
  webhookToken: (pid, node) => fetch(`/api/projects/${pid}/webhook-in/${node}/token`, { method: 'POST' }).then(j),
  webhookTest: (pid, node, body) => fetch(`/api/projects/${pid}/webhook-in/${node}/test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) }).then(j),
  webhookConfig: () => fetch('/api/webhook-in/config').then(j),
  saveWebhookConfig: (b) => fetch('/api/webhook-in/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(j),
  engine: (pid, since) => fetch(`/api/projects/${pid}/engine?since=${since}`).then(j),
  webhookOptions: () => fetch('/api/webhook-in/options').then(j),
  voiceboxProfiles: () => fetch('/api/voicebox/profiles').then(j),
  // the fix list (Suggest changes, Accumulative mode): one list per project, shared with the web page
  fixlist: (pid) => fetch(`/api/projects/${pid}/fixlist`).then(j),
  fixlistAdd: (pid, item) => fetch(`/api/projects/${pid}/fixlist`, body('POST', item)).then(j),
  fixlistUpdate: (pid, id, patch) => fetch(`/api/projects/${pid}/fixlist/${id}`, body('PUT', patch)).then(j),
  fixlistRemove: (pid, id) => fetch(`/api/projects/${pid}/fixlist/${id}`, { method: 'DELETE' }).then(j),
  fixlistReorder: (pid, ids) => fetch(`/api/projects/${pid}/fixlist/reorder`, body('POST', { ids })).then(j),
  fixlistClear: (pid, which) => fetch(`/api/projects/${pid}/fixlist/clear`, body('POST', { which })).then(j),
  fishConfig: () => fetch('/api/fish/config').then(j),
  fishSaveKey: (apiKey) => fetch('/api/fish/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey }) }).then(j),
  fishTest: () => fetch('/api/fish/test', { method: 'POST' }).then(j),
  fishVoices: () => fetch('/api/fish/voices').then(j),
  vdesktopProfile: (pid) => fetch(`/api/projects/${pid}/vdesktop/profile`).then(j),
  vdesktopSignIn: (pid, url) => fetch(`/api/projects/${pid}/vdesktop/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }).then(j),
  vdesktopForget: (pid) => fetch(`/api/projects/${pid}/vdesktop/profile`, { method: 'DELETE' }).then(j),
  vdesktopClose: (pid) => fetch(`/api/projects/${pid}/vdesktop/desktop/close`, { method: 'POST' }).then(j),
  fishVoiceLibrary: (o = {}) => fetch('/api/fish/voices?' + new URLSearchParams({ library: '1', ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)])) })).then(j), // every PUBLIC voice: { language, title, sort, page }
  fishDeleteVoice: (id) => fetch('/api/fish/voices/' + encodeURIComponent(id), { method: 'DELETE' }).then(j),
  skillSources: () => fetch('/api/skill-sources').then(j),
  checkSkillUpdates: () => fetch('/api/skill-sources/check', { method: 'POST' }).then(j),
  installSkillSource: (id) => fetch(`/api/skill-sources/${encodeURIComponent(id)}/install`, { method: 'POST' }).then(j),
  removeSkillSource: (id) => fetch(`/api/skill-sources/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(j),
  clipScene: (id) => fetch(`/api/clips/${encodeURIComponent(id)}/scene`).then(j),
  clips: () => fetch('/api/clips').then(j),
  saveTemplate: (id, name, code, durationSec, isStatic, lang) => fetch(`/api/projects/${id}/save-template`, body('POST', { name, code, durationSec, static: !!isStatic, lang })).then(j),
  // node presets (Global): a configured node saved without its media; shared as .json, or .zip with the files
  presets: () => fetch('/api/presets').then(j),
  savePreset: (id, data) => fetch(`/api/projects/${id}/presets`, body('POST', data)).then(j),
  renamePreset: (pid, name) => fetch(`/api/presets/${pid}`, body('PUT', { name })).then(j),
  deletePreset: (pid) => fetch(`/api/presets/${pid}`, { method: 'DELETE' }).then(j),
  resolvePreset: (id, pid) => fetch(`/api/projects/${id}/presets/${pid}/resolve`, { method: 'POST' }).then(j),
  inspectPreset: (id, data) => fetch(`/api/projects/${id}/presets/inspect`, body('POST', data)).then(j),
  exportPreset: (id, data) => fetch(`/api/projects/${id}/presets/export`, body('POST', data)).then(j),
  importPreset: (id, file) => fetch(`/api/projects/${id}/presets/import?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file }).then(j),
  saveClip: (id, node, name) => fetch(`/api/projects/${id}/nodes/${node}/save-clip`, body('POST', { name })).then(j),
  useClip: (id, node, clipId) => fetch(`/api/projects/${id}/nodes/${node}/use-clip`, body('POST', { clipId })).then(j),
  setSavedFolder: (kind, id, folder) => fetch(kind === 'preset' ? `/api/presets/${encodeURIComponent(id)}` : `/api/clips/${encodeURIComponent(id)}`, body('PUT', { folder })).then(j), // file a saved preset / clip / template into a Global folder ('' = top)
  renameClip: (id, name) => fetch(`/api/clips/${encodeURIComponent(id)}`, body('PUT', { name })).then(j),
  deleteClip: (id) => fetch(`/api/clips/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(j),
  tools: () => fetch('/api/tools').then(j),
  transcriptItems: (id, file) => fetch(`/api/projects/${id}/transcript-items?file=${encodeURIComponent(file)}`).then(j),
  saveTranscriptItems: (id, file, texts) => fetch(`/api/projects/${id}/transcript-items`, body('PUT', { file, texts })).then(j),
  slice: (id, data) => fetch(`/api/projects/${id}/transcript-slice`, body('POST', data)).then(j),
};


// project file ref -> URL. Refs are "kind/name" (project) or "global/name".
// Every path segment is URL-encoded, so names with "#", "?" or "%" (kept by the upload) load too.
const encPath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
export const mediaUrl = (projectId, ref) => (ref.startsWith('sfx/') ? `/api/sfx/file/${encPath(ref.slice(4))}` : ref.startsWith('global/') ? `/media/${encPath(ref)}` : `/media/${projectId}/${encPath(ref)}`);

export const runsApi = {
  // start a run and resolve with its final meta (e.g. split results)
  startAndWait: async (pid, data, onStart) => {
    const m = await runsApi.start(pid, data); onStart?.(m.id);
    for (;;) { // the event stream can end (dropped connection) before the run has finished: follow it again until it has
      await new Promise((resolve) => followRun(pid, m.id, () => {}, resolve));
      const r = await runsApi.get(pid, m.id); if (r.status !== 'running') return r;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  },
  list: (pid, q = {}) => fetch(`/api/projects/${pid}/runs?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`).then(j),
  start: (pid, data) => fetch(`/api/projects/${pid}/runs`, body('POST', data)).then(j),
  get: (pid, id) => fetch(`/api/projects/${pid}/runs/${id}`).then(j),
  cancel: (pid, id) => fetch(`/api/projects/${pid}/runs/${id}/cancel`, { method: 'POST' }).then(j),
};

// Follow a run's event stream (history replay + live). Returns a stop() function.
export function followRun(pid, id, onEvent, onEnd, after = -1) { // after: resume after this event seq (a reconnect)
  const ac = new AbortController();
  (async () => {
    try {
      const r = await fetch(`/api/projects/${pid}/runs/${id}/events${after >= 0 ? `?after=${after}` : ''}`, { signal: ac.signal });
      if (!r.ok || !r.body) throw new Error(`events: HTTP ${r.status}`);
      const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
      // The server pings every 5 s. A backend that died behind the dev proxy can leave this stream open but silent forever: after 12 s of
      // nothing, drop it and report the end, so the terminal re-checks the run (and reconnects if it is still going).
      let dog; const pet = () => { clearTimeout(dog); dog = setTimeout(() => reader.cancel().catch(() => {}), 12000); };
      pet();
      for (;;) {
        const { value, done } = await reader.read(); pet(); if (done) { clearTimeout(dog); break; }
        buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf('\n\n')) >= 0) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const m = blk.match(/^data: (.+)$/m); if (m) onEvent(JSON.parse(m[1])); }
      }
      onEnd?.();
    } catch (e) { if (e.name !== 'AbortError') onEnd?.(); }
  })();
  return () => ac.abort();
}
// m:ss.s — rounded to tenths BEFORE splitting into minutes and seconds, so 59.96 s is "01:00.0", never "00:60.0"
export const fmt = (s) => { if (s == null) return '--:--'; const t = Math.round(s * 10); return `${String(Math.floor(t / 600)).padStart(2, '0')}:${((t % 600) / 10).toFixed(1).padStart(4, '0')}`; };

// Upload with progress (fetch has no upload progress events).
// dir: a folder inside the category ("logos/dark"), created if missing.
export function uploadWithProgress(scope, kind, file, onProgress, dir = '') {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/files/${scope}/${kind}?name=${encodeURIComponent(file.name)}${dir ? `&dir=${encodeURIComponent(dir)}` : ''}`);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => { if (x.status < 300) return resolve(JSON.parse(x.responseText)); let m = ''; try { m = JSON.parse(x.responseText).error; } catch { /* not json */ } reject(new Error(m || x.statusText || `HTTP ${x.status}`)); };
    x.onerror = () => reject(new Error('network error'));
    x.send(file);
  });
}

// Share a project / group as a ZIP (backend lib/package.js). kind: 'project' | 'group'
const pkgBase = (kind, id) => `/api/${kind === 'group' ? 'groups' : 'projects'}/${encodeURIComponent(id)}/package`;
// opts: { videos, transcripts, assets, examples, outputs, history, globals, clips: bool, missing: 'empty' | 'prompt' } (what travels in the ZIP)
const pkgQuery = (o) => `?${new URLSearchParams(Object.entries(o || {}).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v)]))}`;
api.packageInfo = (kind, id, opts) => fetch(pkgBase(kind, id) + pkgQuery(opts)).then(j);
api.buildPackage = (kind, id, opts) => fetch(pkgBase(kind, id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts || {}) }).then(j);
// Import a package ZIP with upload progress. group: a group id a single project is filed into.
export function importPackage(file, onProgress, group = '') {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/package/import${group ? `?group=${encodeURIComponent(group)}` : ''}`);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => { if (x.status < 300) return resolve(JSON.parse(x.responseText)); let m = ''; try { m = JSON.parse(x.responseText).error; } catch { /* not json */ } reject(new Error(m || x.statusText || `HTTP ${x.status}`)); };
    x.onerror = () => reject(new Error('network error'));
    x.send(file);
  });
}

// Web Interface node (backend lib/webapp.js).
api.webappDoc = (pid, node, body) => fetch(`/api/projects/${pid}/webapp/${node}/doc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(j);
api.webappToken = (pid, node) => fetch(`/api/projects/${pid}/webapp/${node}/token`, { method: 'POST' }).then(j);
export const fixlistFrameUrl = (pid, id, v) => `/api/projects/${pid}/fixlist/${id}/frame${v ? `?v=${v}` : ''}`;
