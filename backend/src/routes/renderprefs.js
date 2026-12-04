import express from 'express';
import { getRenderPrefs, saveRenderPrefs } from '../lib/renderprefs.js';

export const mount = '/api/render-prefs';
export default function renderPrefs() {
  const r = express.Router();
  r.get('/', (q, res) => res.json(getRenderPrefs()));
  r.put('/', express.json(), (q, res) => res.json(saveRenderPrefs(q.body || {})));
  return r;
}
