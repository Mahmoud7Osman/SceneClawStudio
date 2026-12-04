import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { getRun } from '../lib/runs.js';
import { getProject, projectDir } from '../lib/storage.js';
import { safeJoin, slug } from '../lib/fsx.js';
import { MIME } from '../lib/exporter.js';
import { latestVideo } from '../lib/placeholders.js';

export const mount = '/api/download';
// Shareable one-click download links for RENDERED VIDEOS (renders and exports only; no transcripts or other media):
//   GET /api/download/<project>/latest   the newest finished full render / export of the project (the link keeps working after new renders)
//   GET /api/download/<project>/<run>    that exact render
// The download starts at once (Content-Disposition: attachment) and the file always stays on disk: a link can be opened many times.
const isFinal = (r) => ((r.kind === 'render' && r.scope !== 'node') || r.kind === 'export') && r.status === 'done' && r.output;
const stamp = (t) => { const d = new Date(t || Date.now()); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };
export default function share() {
  const r = express.Router();
  r.get('/:project/:run', (q, res) => {
    let project; try { project = getProject(q.params.project); } catch { return res.status(404).type('text').send('Project not found.'); }
    let file, run;
    if (q.params.run === 'latest') { const v = latestVideo(project.id); if (!v) return res.status(404).type('text').send('This project has no rendered video yet.'); file = v.file; run = getRun(project.id, v.runId); }
    else {
      run = getRun(project.id, q.params.run);
      if (!run || !isFinal(run)) return res.status(404).type('text').send('No rendered video for this link.');
      try { file = safeJoin(projectDir(project.id), run.output); } catch { return res.status(404).type('text').send('No rendered video for this link.'); }
    }
    if (!fs.existsSync(file)) return res.status(410).type('text').send('This video was removed from the project folder (downloaded and removed, or cleaned up).');
    const ext = path.extname(file).slice(1).toLowerCase() || 'mp4'; const name = `${slug(project.name || project.id) || 'video'}-${stamp(run?.endedAt)}${run?.draft ? '-draft' : ''}.${ext}`;
    res.set({ 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    pipeline(fs.createReadStream(file), res, (err) => { if (err && !res.headersSent) res.status(500).end(); });
  });
  return r;
}
