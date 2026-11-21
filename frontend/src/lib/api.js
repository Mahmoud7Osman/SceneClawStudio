const j = async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText); return r.json(); };
const body = (method, data) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const api = {
  projects: () => fetch('/api/projects').then(j),
  groups: () => fetch('/api/groups').then(j),
  saveGroups: (groups) => fetch('/api/groups', body('PUT', { groups })).then(j),
  assignProject: (project, group, after) => fetch('/api/groups/assign', body('POST', { project, group, after })).then(j),
  createProject: (name) => fetch('/api/projects', body('POST', { name })).then(j),
  project: (id) => fetch(`/api/projects/${id}`).then(j),
  saveProject: (id, data) => fetch(`/api/projects/${id}`, body('PUT', data)).then(j),
  renameMedia: (scope, data) => fetch(`/api/files/${scope}/videos/rename`, body('POST', data)).then(j),
  mediaTranscripts: (scope, name) => fetch(`/api/files/${scope}/videos/transcripts-of?name=${encodeURIComponent(name)}`).then(j),
  files: (scope, kind = '') => fetch(`/api/files/${scope}/${kind}`).then(j),
  upload: (scope, kind, file) => fetch(`/api/files/${scope}/${kind}?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file }).then(j),
  remove: (scope, kind, name) => fetch(`/api/files/${scope}/${kind}/${encodeURIComponent(name)}`, { method: 'DELETE' }).then(j),
  previews: (id) => fetch(`/api/projects/${id}/previews`).then(j),
  agents: () => fetch('/api/agents').then(j),
  agentsFull: () => fetch('/api/agents?full=1').then(j),
  agentsMeta: () => fetch('/api/agents-meta').then(j),
  saveAgent: (a) => fetch(`/api/agents/${encodeURIComponent(a.id)}`, body('PUT', a)).then(j),
  deleteAgent: (id) => fetch(`/api/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(j),
  brand: () => fetch('/api/brand').then(j),
  saveBrand: (b) => fetch('/api/brand', body('PUT', b)).then(j),
  duplicateProject: (id, name) => fetch(`/api/projects/${id}/duplicate`, body('POST', { name })).then(j),
  deleteProject: (id) => fetch(`/api/projects/${id}`, { method: 'DELETE' }).then(j),
  usage: (id) => fetch(`/api/projects/${id}/usage`).then(j),
  cleanup: (id, targets) => fetch(`/api/projects/${id}/cleanup`, body('POST', { targets })).then(j),
  previewBundle: (id) => fetch(`/api/projects/${id}/preview-bundle`).then(j),
  scene: (id, node) => fetch(`/api/projects/${id}/nodes/${node}/scene`).then(j),
  versions: (id, node) => fetch(`/api/projects/${id}/nodes/${node}/versions`).then(j),
  version: (id, node, v) => fetch(`/api/projects/${id}/nodes/${node}/versions/${v}`).then(j),
  restoreVersion: (id, node, v) => fetch(`/api/projects/${id}/nodes/${node}/versions/${v}/restore`, { method: 'POST' }).then(j),
  toolbox: () => fetch('/api/toolbox').then(j),
  voiceboxModels: () => fetch('/api/voicebox/models').then(j),
  voiceboxUnload: () => fetch('/api/voicebox/unload', { method: 'POST' }).then(j),
  voiceboxProfiles: () => fetch('/api/voicebox/profiles').then(j),
  skillSources: () => fetch('/api/skill-sources').then(j),
  checkSkillUpdates: () => fetch('/api/skill-sources/check', { method: 'POST' }).then(j),
  installSkillSource: (id) => fetch(`/api/skill-sources/${encodeURIComponent(id)}/install`, { method: 'POST' }).then(j),
  removeSkillSource: (id) => fetch(`/api/skill-sources/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(j),
  clips: () => fetch('/api/clips').then(j),
  saveClip: (id, node, name) => fetch(`/api/projects/${id}/nodes/${node}/save-clip`, body('POST', { name })).then(j),
  useClip: (id, node, clipId) => fetch(`/api/projects/${id}/nodes/${node}/use-clip`, body('POST', { clipId })).then(j),
  renameClip: (id, name) => fetch(`/api/clips/${encodeURIComponent(id)}`, body('PUT', { name })).then(j),
  deleteClip: (id) => fetch(`/api/clips/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(j),
  tools: () => fetch('/api/tools').then(j),
  slice: (id, data) => fetch(`/api/projects/${id}/transcript-slice`, body('POST', data)).then(j),
};


// project file ref -> URL. Refs are "kind/name" (project) or "global/name".
export const mediaUrl = (projectId, ref) => (ref.startsWith('sfx/') ? `/api/sfx/file/${ref.slice(4)}` : ref.startsWith('global/') ? `/media/${ref}` : `/media/${projectId}/${ref}`);

export const runsApi = {
  // start a run and resolve with its final meta (e.g. split results)
  startAndWait: async (pid, data, onStart) => {
    const m = await runsApi.start(pid, data); onStart?.(m.id);
    await new Promise((resolve) => followRun(pid, m.id, () => {}, resolve));
    return runsApi.get(pid, m.id);
  },
  list: (pid, q = {}) => fetch(`/api/projects/${pid}/runs?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`).then(j),
  start: (pid, data) => fetch(`/api/projects/${pid}/runs`, body('POST', data)).then(j),
  get: (pid, id) => fetch(`/api/projects/${pid}/runs/${id}`).then(j),
  cancel: (pid, id) => fetch(`/api/projects/${pid}/runs/${id}/cancel`, { method: 'POST' }).then(j),
};

// Follow a run's event stream (history replay + live). Returns a stop() function.
export function followRun(pid, id, onEvent, onEnd) {
  const ac = new AbortController();
  (async () => {
    try {
      const r = await fetch(`/api/projects/${pid}/runs/${id}/events`, { signal: ac.signal });
      const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf('\n\n')) >= 0) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const m = blk.match(/^data: (.+)$/m); if (m) onEvent(JSON.parse(m[1])); }
      }
      onEnd?.();
    } catch (e) { if (e.name !== 'AbortError') onEnd?.(); }
  })();
  return () => ac.abort();
}
export const fmt = (s) => (s == null ? '--:--' : `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`);

// Upload with progress (fetch has no upload progress events).
export function uploadWithProgress(scope, kind, file, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/files/${scope}/${kind}?name=${encodeURIComponent(file.name)}`);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => (x.status < 300 ? resolve(JSON.parse(x.responseText)) : reject(new Error(x.statusText || `HTTP ${x.status}`)));
    x.onerror = () => reject(new Error('network error'));
    x.send(file);
  });
}
