import { getProject } from '../storage.js';

// Comparison Operator: its inputs are Variable nodes (all of ONE type). With 3+ inputs, "==" means all equal, "!=" all different from each other,
// "and" / "or" every / any is true; the others (<, <=, >, >=, contains, starts with, ends with) must hold between each neighbouring pair, in port order.
export const OPS = {
  number: ['==', '!=', '<', '<=', '>', '>='],
  text: ['==', '!=', 'contains', 'starts with', 'ends with', '<', '>'],
  boolean: ['==', '!=', 'and', 'or'],
};
const PAIR = {
  '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b,
  contains: (a, b) => a.includes(b), 'starts with': (a, b) => a.startsWith(b), 'ends with': (a, b) => a.endsWith(b),
};
export const varType = (n) => (n?.data?.type === 'number' || n?.data?.type === 'boolean' ? n.data.type : 'text'); // a choice or a file name compares as text
export function varValue(n) {
  const t = varType(n); const v = n.data?.value; const name = n.data?.title || 'Variable';
  if (t === 'number') { const x = Number(String(v ?? '').trim()); if (String(v ?? '').trim() === '' || Number.isNaN(x)) throw new Error(`“${name}” is not a number (its value is “${String(v ?? '').slice(0, 30)}”).`); return x; }
  if (t === 'boolean') return v === true || v === 'true';
  return String(v ?? '');
}

// -> { result: boolean, values: [...], type }
export function evaluate(project, node) {
  const inputs = (node.data?.inputs || []).filter((i) => i?.id);
  const vars = inputs.map((i) => {
    const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${i.id}` && x.sourceHandle === 'value');
    return e && project.nodes.find((n) => n.id === e.source && n.type === 'variable');
  }).filter(Boolean);
  if (vars.length < 2) throw new Error('Wire at least 2 Variable nodes to its inputs.');
  const types = [...new Set(vars.map(varType))];
  if (types.length > 1) throw new Error(`Its inputs must all be the same type, but they are ${types.join(' and ')}.`);
  const type = types[0]; const op = node.data?.op || '=='; if (!OPS[type].includes(op)) throw new Error(`“${op}” does not work on ${type} variables.`);
  let values = vars.map(varValue);
  if (type === 'text' && node.data?.ignoreCase) values = values.map((s) => s.toLowerCase());
  let result;
  if (op === 'and') result = values.every(Boolean); else if (op === 'or') result = values.some(Boolean);
  else if (op === '==') result = values.every((v) => v === values[0]);
  else if (op === '!=') result = new Set(values).size === values.length;
  else result = values.slice(1).every((v, i) => PAIR[op](values[i], v));
  return { result, values, type, op };
}

// "Comparison Operator" node: runs when triggered, then fires its True or False port. params: { node }
export default async function compareExecutor({ projectId, meta, params, emit }) {
  const node = getProject(projectId).nodes.find((n) => n.id === params.node && n.type === 'compare');
  if (!node) throw new Error('Comparison Operator node not found.');
  meta.label = 'compare';
  const r = evaluate(getProject(projectId), node);
  emit({ type: 'log', text: `${r.values.map((v) => JSON.stringify(v)).join(` ${r.op} `)}  →  ${r.result ? 'True' : 'False'}` });
  return { result: r.result };
}
