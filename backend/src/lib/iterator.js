// List Iterator / Map Iterator: shared state between the iteration run (executors/iterate.js) and the flow engine (engine.js).
// engine.js fills `hooks` at start-up (the executor cannot import the engine: the engine imports the executors).
//   hooks.fire(pid, nodeId, handle, lineage)   follow the trigger wires leaving a port; resolves when every wired tool has been launched
//   hooks.setValues(pid, nodeId, [{ id, value }], nodePatch)   put the current item into its Variables (and a note on the node itself)
//   hooks.whenIdle(marker, cb)                 call cb once NOTHING started under this iteration's marker is still running (the whole chain behind Next)
//   hooks.lineageOf(runId)                     the lineage of a run (how it was started)
export const hooks = {};
export const ITERATORS = ['listiter', 'mapiter', 'repeat']; // nodes that run a loop (they take Break / Continue / Condition signals)
export const MAX_ITEMS = 10000;
const sessions = new Map(); const keyOf = (pid, id) => `${pid}/${id}`;
export function openSession(pid, nodeId) { const s = { brk: false, cont: false, cond: false, wake: null }; sessions.set(keyOf(pid, nodeId), s); return s; }
export function closeSession(pid, nodeId, s) { if (sessions.get(keyOf(pid, nodeId)) === s) sessions.delete(keyOf(pid, nodeId)); }
// A Break / Continue trigger arrived. -> true when an iteration is running (false: nothing to break / continue, the trigger is ignored)
export function signalIteration(pid, nodeId, what) {
  const s = sessions.get(keyOf(pid, nodeId)); if (!s) return false;
  if (what === 'condition') { s.cond = true; return true; } // Repeat: the condition held (no wake-up: the evaluation is still being waited for)
  if (what === 'break') s.brk = true; else s.cont = true;
  s.wake?.(); return true;
}

// Repeat (while loop): a "Condition" signal means the Comparison wired to it came out True during this evaluation.
export const MAX_REPEATS = 10000; // safety: a loop whose condition never turns false would run for ever
// Resolves once nothing started under `marker` is still running; rejects when the run is cancelled.
export function idleOrAbort(marker, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('cancelled'));
    let over = false; const end = (err) => { if (over) return; over = true; signal.removeEventListener('abort', onAbort); err ? reject(err) : resolve(); };
    const onAbort = () => end(new Error('cancelled')); signal.addEventListener('abort', onAbort);
    hooks.whenIdle(marker, () => end());
  });
}
