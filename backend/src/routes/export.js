import express from 'express';
import { exportCapabilities } from '../lib/exporter.js';

export const mount = '/api/export';
export default function exportRoutes() {
  const r = express.Router();
  // GET /api/export/capabilities?refresh=1 -> which output formats this computer can encode, with their quality ranges
  r.get('/capabilities', async (q, res) => { try { res.json(await exportCapabilities(q.query.refresh === '1')); } catch (e) { res.status(500).json({ error: e.message }); } });
  return r;
}
