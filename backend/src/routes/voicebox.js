import express from 'express';
import { listProfiles, loadedModels, unloadModels, VOICEBOX } from '../lib/voicebox.js';

export const mount = '/api/voicebox';
export default function voicebox() {
  const r = express.Router();
  // Voice profiles for the Narrator's picker. { ok:false, error } when Voicebox isn't running.
  r.get('/profiles', async (_q, res) => {
    try {
      const p = await listProfiles();
      const list = (Array.isArray(p) ? p : p.profiles || p.result || p.items || []).map((x) => (typeof x === 'string' ? { name: x } : x)).filter((x) => x?.name);
      res.json({ ok: true, url: VOICEBOX.url, profiles: list });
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
  return r;
}
