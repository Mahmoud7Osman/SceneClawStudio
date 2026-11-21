import express from 'express';
import { sfxAvailable, sfxPacks, sfxCues, defaultPack, providerIds, providerRoot } from '../lib/sfx.js';

export const mount = '/api/sfx';
// GET /api/sfx                       -> { available, defaultPack, providers, packs, cues: { "<provider>/<pack>": [...] } }
// GET /api/sfx/file/<provider>/<pack>/<cue>.mp3  -> the sound (for auditioning in the UI)
export default function sfx() {
  const r = express.Router();
  r.get('/', (q, res) => {
    if (!sfxAvailable()) return res.json({ available: false, packs: [], cues: {} });
    const packs = sfxPacks();
    res.json({ available: true, defaultPack: defaultPack(), providers: providerIds(), packs, cues: Object.fromEntries(packs.map((p) => [p.id, sfxCues(p.id)])) });
  });
  for (const id of ['sensory-ui', 'uisfx']) {
    r.use(`/file/${id}`, (q, res, next) => (/^\/[a-z0-9-]+\/(?:[a-z0-9-]+\/)?[a-z0-9-]+\.(mp3|ogg)$/.test(q.path) && providerRoot(id) ? next() : res.sendStatus(404)),
      (q, res, next) => express.static(providerRoot(id), { dotfiles: 'deny', index: false, maxAge: '1d' })(q, res, next));
  }
  return r;
}
