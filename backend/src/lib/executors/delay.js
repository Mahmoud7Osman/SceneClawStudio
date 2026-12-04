import { getProject } from '../storage.js';

const UNITS = { s: 1, m: 60, h: 3600 };
export const MIN_DELAY_SEC = 1; // a 0 s delay in a loop would hammer whatever it is wired to
export function delaySeconds(data) {
  const n = Number(data?.amount); const u = UNITS[data?.unit] || 1;
  return Number.isFinite(n) && n > 0 ? Math.max(MIN_DELAY_SEC, n * u) : 0;
}

// "Delay" node: waits, then finishes (its On Finish fires). It is an ordinary background run: it never blocks other runs, a preview
// generation or a render, and cancelling it stops a loop built from it. params: { node }
export default async function delayExecutor({ projectId, meta, params, emit, signal }) {
  const node = getProject(projectId).nodes.find((n) => n.id === params.node && n.type === 'delay');
  if (!node) throw new Error('Delay node not found.');
  const total = delaySeconds(node.data); if (!total) throw new Error('Set a delay of at least 1 second.');
  meta.label = `delay · ${node.data.amount}${node.data.unit || 's'}`;
  emit({ type: 'phase', phase: 'waiting' });
  const end = Date.now() + total * 1000; const tick = total > 120 ? 10000 : 1000;
  await new Promise((resolve) => {
    const iv = setInterval(() => { const left = Math.max(0, end - Date.now()); emit({ type: 'progress', value: 1 - left / (total * 1000), label: `${Math.ceil(left / 1000)}s left` }); }, tick);
    // setTimeout fires at once beyond 2^31-1 ms (24.8 days): wait in steps no longer than that
    let to; const arm = () => { const left = end - Date.now(); if (left <= 0) done(); else to = setTimeout(arm, Math.min(left, 2 ** 31 - 1)); };
    function done() { clearInterval(iv); clearTimeout(to); signal?.removeEventListener('abort', done); resolve(); }
    arm();
    if (signal?.aborted) done(); else signal?.addEventListener('abort', done, { once: true });
  });
  if (signal?.aborted) throw new Error('cancelled');
  return {};
}
