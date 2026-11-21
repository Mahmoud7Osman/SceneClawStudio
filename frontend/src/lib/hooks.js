import { useEffect, useState } from 'react';
import { api } from './api.js';

// Agents (enabled only). refreshAgents() re-fetches for every mounted component, e.g. after editing in Settings.
let agentsCache; const agentSubs = new Set();
export const refreshAgents = () => api.agents().then((a) => { agentsCache = a.filter((x) => x.enabled !== false).sort((x, y) => (x.stage ?? 9) - (y.stage ?? 9)); agentSubs.forEach((f) => f(agentsCache)); });
export function useAgents() {
  const [agents, setAgents] = useState(agentsCache || []);
  useEffect(() => { agentSubs.add(setAgents); if (!agentsCache) refreshAgents(); return () => agentSubs.delete(setAgents); }, []);
  return agents;
}
// Remembered model choice per agent.
export function useModel(agent) {
  const key = `sf.model.${agent?.id}`;
  const [m, setM] = useState(() => localStorage.getItem(key));
  const model = agent?.models.some((x) => x.id === m) ? m : agent?.defaultModel;
  return [model, (v) => { setM(v); localStorage.setItem(key, v); }];
}
// Latest run matching a predicate (runs are newest-first)
export const latest = (runs, pred) => runs.find(pred);

// Tiny cross-component signal: "the file lists changed" (upload, delete, transcription finished).
let filesVersion = 0; const subs = new Set();
export const bumpFiles = () => { filesVersion++; subs.forEach((f) => f(filesVersion)); };
export function useFilesVersion() {
  const [v, setV] = useState(filesVersion);
  useEffect(() => { subs.add(setV); return () => subs.delete(setV); }, []);
  return v;
}
