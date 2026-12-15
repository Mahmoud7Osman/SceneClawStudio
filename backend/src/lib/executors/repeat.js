import { getProject } from '../storage.js';
import { hooks, openSession, closeSession, idleOrAbort, MAX_REPEATS } from '../iterator.js';

// Repeat (Logic): a while loop. When triggered:
//   1. "Evaluate condition" fires: the Comparison Operator wired to it runs. Its TRUE or FALSE output is wired to the Repeat's "Condition" input
//      (True: loop while it holds; False: loop while it does NOT hold). A boolean Variable can be wired to "Condition" too: it holds when the Variable is true.
//   2. it waits until everything that evaluation started has ended.  Condition held (a wired Comparison output fired, or a wired boolean Variable is true)  ->  3.   Not  ->  the loop is over: On Finish.
//   3. "Do" fires: the nodes wired to it run. The loop waits until everything they started has ended, then goes back to 1.
// A comparison that cannot be evaluated (e.g. a Variable that is not a number) fails the loop: On Fail. After 10 000 repetitions it stops with a failure (a safety net).
// A node inside the loop that fails does NOT stop the loop by itself. params: { node }
export const hasWire = (p, node, kind) => (kind === 'evaluate' ? p.edges.some((e) => e.source === node.id && e.sourceHandle === 'evaluate') : p.edges.some((e) => e.target === node.id && e.targetHandle === 'trigger-condition'));
const condVars = (p, node) => p.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger-condition' && e.sourceHandle === 'value').map((e) => p.nodes.find((n) => n.id === e.source && n.type === 'variable')).filter(Boolean);
export const repeatMissing = (p, node) => (!hasWire(p, node, 'condition') ? 'nothing is wired to its Condition input (a Comparison Operator\'s True or False output, or a boolean Variable)' : !hasWire(p, node, 'evaluate') && !condVars(p, node).length ? 'nothing is wired to its Evaluate condition output (wire it to a Comparison Operator\'s trigger)' : null);
export default async function repeatExecutor({ projectId, meta, params, emit, signal }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'repeat'); if (!node) throw new Error('Repeat node not found.');
  meta.label = 'repeat'; const miss = repeatMissing(p, node); if (miss) throw new Error(`Wire it first: ${miss}.`);
  const sess = openSession(projectId, node.id); const ownLin = hooks.lineageOf?.(meta.id) || []; let n = 0;
  hooks.setValues(projectId, node.id, [], { repCount: 0, repDone: false });
  try {
    for (;;) {
      if (signal.aborted) throw new Error('cancelled');
      if (n >= MAX_REPEATS) throw new Error(`Stopped after ${MAX_REPEATS} repetitions: the condition never turned false.`);
      sess.cond = false; const ev = `iter:rep:${meta.id}:e${n}`;
      await hooks.fire(projectId, node.id, 'evaluate', [...ownLin, node.id, ev]);
      await idleOrAbort(ev, signal);
      const bad = hooks.takeFailure?.(ev); if (bad) throw new Error(`The condition could not be evaluated: ${bad}`);
      if (!sess.cond && condVars(getProject(projectId), node).some((v) => v.data?.value === true || v.data?.value === 'true')) sess.cond = true; // a boolean Variable wired to Condition: true holds it
      if (!sess.cond) { emit({ type: 'log', text: `Condition is false after ${n} repetition${n === 1 ? '' : 's'}: the loop is over.` }); break; }
      n++; emit({ type: 'log', text: `Condition is true: repetition ${n}.` }); emit({ type: 'progress', value: 0, label: `repetition ${n}` });
      hooks.setValues(projectId, node.id, [], { repCount: n, repDone: false });
      const bd = `iter:rep:${meta.id}:b${n}`;
      await hooks.fire(projectId, node.id, 'do', [...ownLin, node.id, bd]);
      await idleOrAbort(bd, signal); hooks.takeFailure?.(bd);
    }
  } finally { closeSession(projectId, node.id, sess); hooks.setValues(projectId, node.id, [], { repDone: true }); }
  return { repeated: n };
}
