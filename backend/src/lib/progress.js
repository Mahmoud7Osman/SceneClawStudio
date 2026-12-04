// Honest progress for long runs. A Claude agent run takes minutes and gives no completion percentage, so progress is ESTIMATED:
//   - time: how long runs of the same agent usually take in this project (median of recent finished runs, with a default for a new project),
//   - milestones: reaching a phase (reading context, writing the scene, fixing errors, rendering Manim) sets a floor the bar never drops below.
// The estimate rises smoothly, never reaches 100% before the run really ends, and never goes backwards.
import { listRuns } from './runs.js';

const DEFAULT_MS = { agent: 90_000, sceneAgent: 150_000, render: 40_000 };
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

// Typical duration (ms) of a finished run: this agent's recent runs (kind 'agent'), or this kind's recent runs (e.g. 'render').
export function expectedMs(projectId, { kind = 'agent', agent } = {}) {
  let list = [];
  try { list = listRuns(projectId, { kind, ...(agent ? { agent: agent.id } : {}), status: 'done' }); } catch { /* no history */ }
  const d = median(list.slice(0, 10).map((r) => (r.endedAt || 0) - (r.startedAt || 0)).filter((x) => x > 2000));
  if (d) return d;
  return kind === 'render' ? DEFAULT_MS.render : agent?.producesScene ? DEFAULT_MS.sceneAgent : DEFAULT_MS.agent;
}

// Fraction (0..0.97) of a run that is `elapsed` ms into an expected `expected` ms, at least `floor`.
export const estimate = (elapsed, expected, floor = 0) => Math.min(0.97, Math.max(floor, 0.9 * (1 - Math.exp((-1.2 * elapsed) / Math.max(1000, expected)))));

export const fmtDur = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };

// What the agent is doing, per phase: [short label, progress floor].
export const PHASES = {
  preparing: ['preparing', 0], 'building-context': ['reading the project', 0.03], thinking: ['planning', 0.05], 'gathering-context': ['studying the context', 0.15],
  'creating-content': ['writing', 0.5], checking: ['checking the result', 0.78], repairing: ['fixing errors', 0.8], 'rendering-manim': ['rendering the Manim clip', 0.85],
};

// Tracks one run: call phase(p) on phase changes, wrote() once the output file exists; tick() gives { value, label }.
export function runTracker(expected) {
  const t0 = Date.now(); let floor = 0, phase = 'preparing', best = 0;
  return {
    phase(p) { if (PHASES[p]) { phase = p; floor = Math.max(floor, PHASES[p][1]); } },
    wrote() { floor = Math.max(floor, 0.7); },
    tick() {
      const el = Date.now() - t0; best = Math.max(best, estimate(el, expected, floor));
      return { value: best, label: `${PHASES[phase]?.[0] || phase} · ${fmtDur(el)} (usually ~${fmtDur(expected)})` };
    },
  };
}
