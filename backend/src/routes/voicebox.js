import express from 'express';
import path from 'node:path';
import { readJson, writeJson } from '../lib/fsx.js';
import { scopeDir } from '../lib/storage.js';
import { restProfiles, profileEngine, listProfiles, loadedModels, unloadModels, VOICEBOX, voiceboxEndpoint, saveVoiceboxEndpoint, DEFAULT_HOST, DEFAULT_PORT } from '../lib/voicebox.js';

export const mount = '/api/voicebox';
export default function voicebox() {
  const r = express.Router();
  // Where Voicebox is expected (Settings → Voice). Saved globally; defaults 127.0.0.1:17493.
  r.get('/config', (_q, res) => res.json({ ...voiceboxEndpoint(), defaults: { host: DEFAULT_HOST, port: DEFAULT_PORT }, url: VOICEBOX.url }));
  r.put('/config', express.json(), (q, res) => {
    try { res.json({ ...saveVoiceboxEndpoint(q.body || {}), url: VOICEBOX.url }); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  // Voice profiles for the Narrator's picker. { ok:false, error } when Voicebox isn't running.
  r.get('/profiles', async (_q, res) => {
    try {
      const p = await listProfiles();
      const list = (Array.isArray(p) ? p : p.profiles || p.result || p.items || []).map((x) => (typeof x === 'string' ? { name: x } : x)).filter((x) => x?.name);
      const eng = new Map((await restProfiles().catch(() => [])).map((x) => [x.name, profileEngine(x)]));
      res.json({ ok: true, url: VOICEBOX.url, profiles: list.map((x) => ({ ...x, engine: eng.get(x.name) || null })) });
    } catch (e) { res.json({ ok: false, url: VOICEBOX.url, error: e.message, profiles: [] }); }
  });
  // Which Voicebox models hold GPU/CPU memory right now, and a one-click unload (Voicebox keeps running, models reload on next use).
  r.get('/models', async (_q, res) => {
    try { res.json({ ok: true, loaded: (await loadedModels()).map((m) => m.display_name || m.model_name) }); }
    catch (e) { res.json({ ok: false, error: e.message, loaded: [] }); }
  });
  r.post('/unload', async (_q, res) => {
    try { res.json({ ok: true, unloaded: await unloadModels() }); }
    catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });
  // Saved Speech Instructions (Qwen CustomVoice tone presets): speech_instructions.json in the project folder, or in the global folder (shared by every project).
  const file = (scope) => path.join(scopeDir(scope), 'speech_instructions.json');
  const load = (scope) => { const v = readJson(file(scope), []); return Array.isArray(v) ? v.filter((x) => x?.name && x?.text) : []; };
  r.get('/instructions', (q, res) => {
    try {
      const project = String(q.query.project || '');
      res.json({ items: [...load('global').map((x) => ({ ...x, scope: 'global' })), ...(project ? load(project).map((x) => ({ ...x, scope: 'project' })) : [])] });
    } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  r.post('/instructions', express.json(), (q, res) => {
    try {
      const name = String(q.body?.name || '').trim().slice(0, 80), text = String(q.body?.text || '').trim().slice(0, 500);
      if (!name || !text) return res.status(400).json({ error: 'A name and an instruction are both required.' });
      const scope = q.body?.global ? 'global' : String(q.body?.project || '');
      if (!scope) return res.status(400).json({ error: 'No project to save into.' });
      const list = load(scope).filter((x) => x.name.toLowerCase() !== name.toLowerCase()); // same name = replace
      writeJson(file(scope), [...list, { name, text }]);
      res.json({ ok: true });
    } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  r.delete('/instructions', express.json(), (q, res) => {
    try {
      const scope = q.body?.scope === 'global' ? 'global' : String(q.body?.project || '');
      if (!scope) return res.status(400).json({ error: 'No project given.' });
      writeJson(file(scope), load(scope).filter((x) => x.name !== q.body?.name));
      res.json({ ok: true });
    } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  return r;
}
