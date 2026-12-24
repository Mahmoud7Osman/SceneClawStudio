// The Virtual Desktop Agent's signed-in browser (lib/vdesktop/profile.js): open it so the person can sign in, or forget it. It opens on this computer's
// screen when there is one, otherwise (a container, a server) on your own virtual desktop, seen through the viewer (routes/vnc.js).
import express from 'express';
import { getProject } from '../lib/storage.js';
import { hasProfile, profileInUse, openSignIn, forgetProfile, hasScreen } from '../lib/vdesktop/profile.js';
import { viewStatus, openView, closeDesktop, liveDesktop } from '../lib/vdesktop/viewer.js';

export const mount = '/api/projects/:id/vdesktop';
export default function vdesktop() {
  const r = express.Router({ mergeParams: true });
  const handle = (fn) => async (q, res) => {
    try { getProject(q.params.id); const extra = await fn(q); res.json({ saved: hasProfile(q.params.id), open: profileInUse(q.params.id), desktop: viewStatus(q.params.id), ...extra }); }
    catch (e) { res.status(e.status || 400).json({ error: e.message }); }
  };
  // the agent's screen while it records, for a Preview Screen node. View only by construction: a picture has no way to send a click or a key.
  r.get('/live/:node', (q, res) => {
    try { getProject(q.params.id); } catch (e) { return res.status(404).json({ error: e.message }); }
    const desktop = liveDesktop(q.params.id, q.params.node); if (!desktop) return res.status(404).json({ error: 'It is not recording' });
    if (desktop.watchers >= 4) return res.status(429).json({ error: 'Too many are watching this desktop' });
    const c = desktop.watchStream(); desktop.watchers = (desktop.watchers || 0) + 1; c.on('exit', () => { desktop.watchers--; });
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace;boundary=ffmpeg', 'Cache-Control': 'no-store', Connection: 'close' });
    c.stdout.pipe(res); res.on('close', () => c.kill('SIGKILL'));
  });
  r.get('/profile', handle(() => {}));
  r.post('/signin', express.json(), handle(async (q) => {
    if (hasScreen()) return void openSignIn(q.params.id, q.body?.url);
    await openView(q.params.id, { url: q.body?.url }); return { view: `/vnc/?project=${encodeURIComponent(q.params.id)}` };
  }));
  r.post('/desktop/close', handle((q) => closeDesktop(q.params.id)));
  r.delete('/profile', handle((q) => forgetProfile(q.params.id)));
  return r;
}
