import express from 'express';
import { getAgentLimits, saveAgentLimits } from '../lib/agentlimits.js';

export const mount = '/api/agent-limits';
export default function agentLimits() {
  const r = express.Router();
  r.get('/', (q, res) => res.json(getAgentLimits()));
  r.put('/', express.json(), (q, res) => res.json(saveAgentLimits(q.body || {})));
  return r;
}
