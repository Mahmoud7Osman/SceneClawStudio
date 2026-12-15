import express from 'express';
import { fishStatus, saveFishKey, fishClient, fishError, fishCredit, myVoices, searchVoices, deleteVoice, FISH_MODELS } from '../lib/fish.js';

// Fish Audio account settings, shared by the Fish Audio nodes. The key itself is never sent back: only whether one is set and its last 4 characters.
export const mount = '/api/fish';
export default function fish() {
  const r = express.Router();
  r.get('/config', (_q, res) => res.json({ ...fishStatus(), models: FISH_MODELS }));
  r.put('/config', express.json(), (q, res) => {
    try { res.json({ ...saveFishKey(q.body?.apiKey), models: FISH_MODELS }); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  // Checks the key against the account and reports the API credit left (GET /wallet/self/api-credit)
  r.post('/test', async (_q, res) => {
    try { const c = fishCredit(await fishClient().user.get_api_credit()); res.json({ ok: true, credit: c.balance, hasFreeCredit: c.hasFreeCredit }); }
    catch (e) { res.json({ ok: false, error: fishError(e) }); }
  });
  // The voices of this account, for the Fish Voice Clone picker
  // ?library=1 searches every PUBLIC voice instead (switch in the panel): &language=ar &title=emirati &sort=task_count|created_at|score &page=2
  r.get('/voices', async (q, res) => {
    try {
      if (q.query.library === '1') return res.json({ ok: true, ...(await searchVoices({ language: q.query.language, title: q.query.title, sort: q.query.sort, page: q.query.page, size: q.query.size })) });
      res.json({ ok: true, voices: await myVoices() });
    }
    catch (e) { res.json({ ok: false, error: e.status === 400 ? e.message : fishError(e), voices: [] }); }
  });
  // Permanently deletes one voice of this account (fish.audio keeps nothing: it cannot be undone)
  r.delete('/voices/:id', async (q, res) => {
    try { await deleteVoice(q.params.id); res.json({ ok: true }); }
    catch (e) { res.status(e.status || (e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500)).json({ ok: false, error: e.status === 400 ? e.message : fishError(e) }); }
  });
  return r;
}
