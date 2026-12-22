// Agent turn limits (Settings → Agents): ONE set for the whole app, kept in <home>/agent_limits.json and read at every agent run.
//   { off: boolean — no limit at all, turns: number|null — allow at least this many turns }
// A turn is one reply from Claude plus the tools it calls. Each agent / tool has its own built-in limit; this can only raise or remove it.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { readJson } from './fsx.js';

const file = () => path.join(config.home, 'agent_limits.json');
export const MAX_TURNS_SETTING = 1000;
const clean = (j) => { const n = Math.floor(Number(j?.turns)); return { off: j?.off === true, turns: n >= 1 ? Math.min(n, MAX_TURNS_SETTING) : null }; };
export const getAgentLimits = () => clean(fs.existsSync(file()) ? readJson(file(), {}) : {});
export function saveAgentLimits(patch) {
  const next = clean({ ...getAgentLimits(), ...patch });
  fs.writeFileSync(file(), JSON.stringify(next, null, 2));
  return next;
}
// the limit a run really gets (null = none) from the agent's own limit
export function turnLimit(own, lim = getAgentLimits()) {
  if (!own || lim.off) return null;
  return Math.max(own, lim.turns || 0);
}
