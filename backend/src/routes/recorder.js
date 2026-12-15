import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { getProject, kindDir } from '../lib/storage.js';
import { deliver } from '../lib/engine.js';
import { recorderBase, nextTake, takeName, stampName, claim } from '../lib/recorder.js';

// The Recorder tool records in the browser; the take is saved HERE so the server can number it ("<name>_1", "<name>_2"...) and hand it to the Media node wired to the Recorder's output.
export const mount = '/api/projects/:id/recorder';
export default function recorder() {
  const r = express.Router({ mergeParams: true });
  const bad = (res, msg, status = 400) => res.status(status).json({ error: msg });
  // the next file name for a typed name (the panel shows it): GET ?name=test&ext=opus -> { name: "test_3.opus", n: 3 }
  r.get('/next', (q, res) => {
    try { getProject(q.params.id); const base = recorderBase(q.query.name); const ext = String(q.query.ext || 'opus'); if (!base) return res.json({ name: stampName(ext), n: null }); res.json({ name: takeName(q.params.id, base, ext), n: nextTake(q.params.id, base) }); }
    catch (e) { bad(res, e.message, e.status || 400); }
  });
  // POST /:node/save?ext=opus&name=test   (raw body = the recording) -> { file }. Saves into Files → Media and puts the file into the Media node(s) wired to the output port.
  r.post('/:node/save', async (q, res) => {
    let part; let claimedName = null;
    try {
      const p = getProject(q.params.id); const node = p.nodes.find((n) => n.id === q.params.node && n.type === 'recorder'); if (!node) return bad(res, 'Recorder node not found.', 404);
      const ext = String(q.query.ext || '').replace(/[^a-z0-9]/gi, '').toLowerCase(); if (!ext) return bad(res, 'ext is required.');
      const base = recorderBase(q.query.name); const dir = kindDir(q.params.id, 'videos'); fs.mkdirSync(dir, { recursive: true });
      const name = claim(q.params.id, dir, base, ext); claimedName = name; // the final name is reserved (an empty placeholder) before the upload, so two takes can never get the same number
      part = path.join(dir, `.${name}.${crypto.randomBytes(4).toString('hex')}.part`);
      await pipeline(q, fs.createWriteStream(part));
      fs.renameSync(part, path.join(dir, name)); part = null; claimedName = null;
      const replaced = deliver(q.params.id, node.id, 'media', { file: name }, undefined, 'The recording is in this Media node. Connect it where you need it.') || [];
      res.json({ ok: true, file: name, delivered: replaced.length });
    } catch (e) { if (part) fs.rmSync(part, { force: true }); if (claimedName) fs.rmSync(path.join(kindDir(q.params.id, 'videos'), claimedName), { force: true }); bad(res, e.message, e.status || 500); }
  });
  return r;
}
