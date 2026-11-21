import express from 'express';
import { listTools } from '../lib/tools.js';

export const mount = '/api';
// Running a tool: POST /api/projects/:id/runs {kind:'tool', tool, file, saveAs?}
export default function tools() {
  return express.Router().get('/tools', (_q, res) => res.json(listTools().map(({ path: _p, ...t }) => t)));
}
