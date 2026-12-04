import { useEffect, useState } from 'react';
import { api } from './api.js';

// Agents (enabled only). refreshAgents() re-fetches for every mounted component, e.g. after editing in Settings.
let agentsCache; const agentSubs = new Set();
export const refreshAgents = () => api.agents().then((a) => { agentsCache = a.filter((x) => x.enabled !== false).sort((x, y) => (x.stage ?? 9) - (y.stage ?? 9)); agentSubs.forEach((f) => f(agentsCache)); }).catch((e) => console.warn('Could not load the agents:', e.message)); // callers fire and forget: never an unhandled rejection (the next mount retries)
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
// Remembered effort choice per agent ('' = default).
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export function useEffort(agent) {
  const key = `sf.effort.${agent?.id}`;
  const [e, setE] = useState(() => localStorage.getItem(key) || '');
  return [EFFORTS.includes(e) ? e : '', (v) => { setE(v); if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); }];
}
// {agentId: effort} for the agents with a remembered choice (sent with pipeline runs).
export const storedEfforts = (agents) => Object.fromEntries(agents.map((a) => [a.id, localStorage.getItem(`sf.effort.${a.id}`)]).filter(([, v]) => EFFORTS.includes(v)));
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

// App-wide render preferences (Render video dialog: format / quality / size, render engine, hardware, remote render). NOT per project:
// they live in <home>/render_prefs.json, so they are the same in every project and survive reloads, undo and new projects.
//   const [prefs, savePref] = useRenderPrefs();   prefs = null until loaded;  savePref('hardware', { ...prefs.hardware, gpuChromium: true })
let renderPrefs = null; const prefSubs = new Set();
const emitPrefs = () => prefSubs.forEach((f) => f());
export function useRenderPrefs() {
  const [, tick] = useState(0);
  useEffect(() => {
    prefSubs.add(() => tick((x) => x + 1)); const mine = [...prefSubs].at(-1);
    fetch('/api/render-prefs').then((r) => r.json()).then((p) => { renderPrefs = p; emitPrefs(); }).catch(() => {});
    return () => prefSubs.delete(mine);
  }, []);
  const save = (section, value) => {
    renderPrefs = { export: {}, render: {}, hardware: {}, ...(renderPrefs || {}), [section]: value }; emitPrefs();
    return fetch('/api/render-prefs', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [section]: value }) }).catch(() => {});
  };
  return [renderPrefs, save];
}
