import express from 'express';
import * as fl from '../lib/fixlist.js';

// The fix list of a project ("Suggest changes", Accumulative mode). The run itself is started like any run: POST /api/projects/:id/runs { kind: 'fixlist', node?, models?, efforts? }.
export const mount = '/api/projects/:id/fixlist';
export default function fixlist() {
  const r = express.Router({ mergeParams: true });
  const h = (fn) => (q, res) => { try { res.json(fn(q)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } };
  r.get('/', h((q) => fl.view(q.params.id)));
  r.post('/', express.json(), h((q) => fl.add(q.params.id, q.body, 'canvas')));
  r.post('/reorder', express.json(), h((q) => fl.reorder(q.params.id, q.body?.ids)));
  r.post('/clear', express.json(), h((q) => fl.clear(q.params.id, q.body?.which === 'all' ? 'all' : 'finished')));
  r.put('/:item', express.json(), h((q) => fl.update(q.params.id, q.params.item, q.body)));
  r.delete('/:item', h((q) => fl.remove(q.params.id, q.params.item)));
  r.get('/:item/frame', (q, res) => { // the picture taken when the item was added
    let f = null; try { f = fl.frameFile(q.params.id, q.params.item); } catch { /* unknown project */ }
    if (!f) return res.sendStatus(404);
    res.sendFile(f, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-cache' } });
  });
  return r;
}
