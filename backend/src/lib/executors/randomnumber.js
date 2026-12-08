import { getProject } from '../storage.js';
import { intValue } from './arithmetic.js';

// Random Number: a whole number between min and max, both included. min / max come from the Variables wired to its inputs (whole numbers),
// else from the values typed in its panel (default 0 and 100). The engine puts the result into the Variable wired to its output port. params: { node }
const typed = (v, d) => { const n = Number(v); return v !== '' && v != null && Number.isSafeInteger(n) ? n : d; };
export function pick(project, node) {
  const val = (id, fallback) => {
    const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${id}` && x.sourceHandle === 'value');
    if (!e) return fallback; const v = project.nodes.find((n) => n.id === e.source && n.type === 'variable');
    if (!v) throw new Error(`Wire a Variable (a whole number) to its ${id} input.`);
    return intValue(v);
  };
  const min = val('min', typed(node.data?.min, 0)); const max = val('max', typed(node.data?.max, 100));
  if (min > max) throw new Error(`min (${min}) is greater than max (${max}).`);
  return { min, max, result: min + Math.floor(Math.random() * (max - min + 1)) };
}
export default async function randomNumberExecutor({ projectId, meta, params, emit }) {
  const node = getProject(projectId).nodes.find((n) => n.id === params.node && n.type === 'randomnumber');
  if (!node) throw new Error('Random Number node not found.');
  meta.label = 'random number';
  const r = pick(getProject(projectId), node);
  emit({ type: 'log', text: `random in [${r.min}, ${r.max}]  =  ${r.result}` });
  return { result: r.result };
}
