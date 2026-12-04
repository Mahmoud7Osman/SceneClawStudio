import { getProject } from '../storage.js';

// Arithmetic Operator: its inputs are Variable nodes holding WHOLE numbers (integers only). The operator is applied left to right,
// in port order: + - * / over input 1, input 2, input 3 … ("/" gives the exact result, e.g. 7 / 2 = 3.5; dividing by 0 fails).
export const ARITH_OPS = ['+', '-', '*', '/'];
const APPLY = { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b };

export function intValue(n) {
  const raw = String(n?.data?.value ?? '').trim(); const name = n?.data?.title || 'Variable';
  if (!/^[+-]?\d+$/.test(raw)) throw new Error(`“${name}” must be a whole number (integer), but its value is “${raw.slice(0, 30)}”.`);
  const x = Number(raw); if (!Number.isSafeInteger(x)) throw new Error(`“${name}” is too large (${raw.slice(0, 30)}).`);
  return x;
}

// -> { result, values, op }
export function calculate(project, node) {
  const inputs = (node.data?.inputs || []).filter((i) => i?.id);
  const vars = inputs.map((i) => {
    const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${i.id}` && x.sourceHandle === 'value');
    return e && project.nodes.find((n) => n.id === e.source && n.type === 'variable');
  }).filter(Boolean);
  if (vars.length < 2) throw new Error('Wire at least 2 Variable nodes (whole numbers) to its inputs.');
  const op = ARITH_OPS.includes(node.data?.op) ? node.data.op : '+';
  const values = vars.map(intValue);
  if (op === '/' && values.slice(1).some((v) => v === 0)) throw new Error('Division by zero.');
  const result = values.slice(1).reduce((acc, v) => APPLY[op](acc, v), values[0]);
  if (!Number.isFinite(result)) throw new Error('The result is not a finite number.');
  return { result: Number.isInteger(result) ? result : Number(result.toPrecision(15)), values, op };
}

// "Arithmetic Operator" node: runs when triggered; the engine puts the result into the Variable wired to its result port. params: { node }
export default async function arithmeticExecutor({ projectId, meta, params, emit }) {
  const node = getProject(projectId).nodes.find((n) => n.id === params.node && n.type === 'arithmetic');
  if (!node) throw new Error('Arithmetic Operator node not found.');
  meta.label = 'arithmetic';
  const r = calculate(getProject(projectId), node);
  emit({ type: 'log', text: `${r.values.join(` ${r.op} `)}  =  ${r.result}` });
  return { result: r.result };
}
