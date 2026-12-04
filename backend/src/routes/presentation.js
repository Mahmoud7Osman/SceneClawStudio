import express from 'express';
import { viewDeck } from '../lib/presentation.js';

export const mount = '/api/presentation';
// GET /api/presentation/:scope/view?file=assets/deck.pptx   (scope: a project id, or 'global' with file=<name>)
// -> { name, total, slides: [{ index, title, notes, hidden, image }], hidden: [{ index, title }], base }   image URL = `${base}/${image}`
export default function presentation() {
  const r = express.Router();
  r.get('/:scope/view', async (q, res) => {
    try { res.json(await viewDeck(q.params.scope, q.query.file)); }
    catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  return r;
}
