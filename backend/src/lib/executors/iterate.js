import { getProject } from '../storage.js';
import { parseList, parseMap } from '../stringmap.js';
import { hooks, openSession, closeSession, MAX_ITEMS } from '../iterator.js';

// List Iterator / Map Iterator (Logic). One run walks the list (or the rules of a map) from the first item to the last:
//   1. the current item goes into its Variable(s)        (List: the item.  Map: the key and the value)
//   2. "Next" fires: the nodes wired to it run and read those Variables
//   3. it waits until EVERYTHING that Next started (the whole chain behind it) has ended, then moves to the next item
//      A "Continue" trigger arriving meanwhile moves on at once; a "Break" trigger stops the iteration.
// After the last item (or a Break) the run ends: On Finish fires. A list / map that is not valid, or a missing Variable, fails the run: On Fail.
// A node inside the loop that fails does NOT stop the iteration: wire its On Fail to Break if it should.   params: { node }
const wired = (p, node, handle) => { const e = p.edges.find((x) => x.target === node.id && x.targetHandle === handle && x.sourceHandle === 'value'); return e && p.nodes.find((n) => n.id === e.source && n.type === 'variable'); };
export const PORTS = { listiter: [['list', 'list'], ['item', 'item']], mapiter: [['map', 'map'], ['key', 'key'], ['value', 'value']] };
export function iterInputs(p, node) { const o = {}; for (const [id] of PORTS[node.type] || []) o[id] = wired(p, node, `in:${id}`); return o; }
export function missingPort(p, node) { const i = iterInputs(p, node); const m = (PORTS[node.type] || []).find(([id]) => !i[id]); return m ? (m[0] === 'list' || m[0] === 'map' ? `no ${m[0]} Variable is wired to its ${m[0]} input` : `no Variable is wired to its ${m[0]} input (it receives the current ${m[0]})`) : null; }

export default async function iterateExecutor({ projectId, meta, params, emit, signal }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && (n.type === 'listiter' || n.type === 'mapiter')); if (!node) throw new Error('Iterator node not found.');
  const isList = node.type === 'listiter'; meta.label = isList ? 'list iterator' : 'map iterator';
  const miss = missingPort(p, node); if (miss) throw new Error(`Wire it first: ${miss}.`);
  const v = iterInputs(p, node); const src = v[isList ? 'list' : 'map'];
  let items; try { items = isList ? parseList(src.data?.value).map((x) => ({ item: x })) : parseMap(src.data?.value).filter((r) => r.key).map((r) => ({ key: r.key, value: r.value })); } catch (e) { throw new Error(`“${src.data?.title || (isList ? 'List' : 'Map')}”: ${e.message}`); }
  if (items.length > MAX_ITEMS) throw new Error(`Too many items (${items.length}): at most ${MAX_ITEMS} per iteration.`);
  const total = items.length; const sess = openSession(projectId, node.id); const ownLin = hooks.lineageOf?.(meta.id) || []; let done = 0; let broke = false;
  emit({ type: 'log', text: total ? `${total} ${isList ? 'item' : 'rule'}${total === 1 ? '' : 's'} to go through.` : `The ${isList ? 'list' : 'map'} is empty: nothing to iterate, On Finish fires.` });
  hooks.setValues(projectId, node.id, [], { iterIndex: 0, iterTotal: total, iterDone: false });
  try {
    for (let i = 0; i < total; i++) {
      if (signal.aborted) throw new Error('cancelled');
      if (sess.brk) { broke = true; break; }
      sess.cont = false; const it = items[i];
      const preview = (isList ? it.item : `${it.key} → ${it.value}`).replace(/\s+/g, ' ').slice(0, 80);
      hooks.setValues(projectId, node.id, isList ? [{ id: v.item.id, value: it.item }] : [{ id: v.key.id, value: it.key }, { id: v.value.id, value: it.value }], { iterIndex: i + 1, iterTotal: total, iterDone: false });
      emit({ type: 'log', text: `${i + 1}/${total}: ${preview}` }); emit({ type: 'progress', value: i / total, label: `${i + 1}/${total}` });
      const marker = `iter:${meta.id}:${i}`;
      await hooks.fire(projectId, node.id, 'next', [...ownLin, node.id, marker]);
      await new Promise((resolve, reject) => { // until the chain behind Next has ended, a Continue / Break arrives, or the run is cancelled
        let over = false; const end = (err) => { if (over) return; over = true; sess.wake = null; signal.removeEventListener('abort', onAbort); err ? reject(err) : resolve(); };
        const onAbort = () => end(new Error('cancelled')); signal.addEventListener('abort', onAbort);
        sess.wake = () => end();
        if (sess.brk || sess.cont || signal.aborted) return end(signal.aborted ? new Error('cancelled') : undefined);
        hooks.whenIdle(marker, () => end());
      });
      done = i + 1;
      if (sess.brk) { broke = true; emit({ type: 'log', text: `Break after item ${i + 1}/${total}.` }); break; }
      if (sess.cont) emit({ type: 'log', text: `Continue: skipped the rest of item ${i + 1}.` });
    }
  } finally { closeSession(projectId, node.id, sess); hooks.setValues(projectId, node.id, [], { iterDone: true }); }
  emit({ type: 'log', text: `${broke ? 'Stopped' : 'Finished'}: ${done}/${total} item${total === 1 ? '' : 's'}.` });
  return { iterated: done, total, broke };
}
