import { listTools } from '../lib/toolbox.js';

export const mount = '/api/toolbox';
import express from 'express';
export default function toolbox() {
  const r = express.Router();
  r.get('/', (_q, res) => res.json(listTools().map(({ systemPrompt, ...t }) => t)));
  return r;
}
