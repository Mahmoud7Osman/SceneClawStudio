import express from 'express';
import { detectHardware } from '../lib/hardware.js';
import { compatStatus, prepareCompat } from '../lib/nvenc-compat.js';

export const mount = '/api/hardware';
export default function hardware() {
  const r = express.Router();
  // GET /api/hardware?refresh=1 -> what the GPU / system ffmpeg / Remotion can do (cached 60 s)
  r.get('/', async (q, res) => { try { res.json(await detectHardware(q.query.refresh === '1')); } catch (e) { res.status(500).json({ error: e.message }); } });
  // The experimental nvenv_compatibility folder (a private copy of Remotion's compositor + the system ffmpeg)
  r.get('/nvenc-compat', (_q, res) => res.json(compatStatus()));
  r.post('/nvenc-compat/prepare', async (_q, res) => { try { res.json(await prepareCompat()); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } });
  return r;
}
