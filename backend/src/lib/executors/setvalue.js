import { getProject } from '../storage.js';
import { parseMap, parseList } from '../stringmap.js';

// Set Value: a value typed into the node itself (text, number, true / false, choice or file name: the Variable types). No inputs: when triggered it puts the
// value into the Variable wired to its output port (a new one when nothing is wired), then On Finish fires. params: { node }
export const VALUE_TYPES = ['text', 'number', 'boolean', 'choice', 'file', 'map', 'list'];
export function readValue(node) {
  const d = node.data || {}; const type = VALUE_TYPES.includes(d.type) ? d.type : 'text'; const raw = d.value; const s = raw == null ? '' : String(raw);
  if (type === 'boolean') return { type, value: raw === true || s === 'true' ? 'true' : 'false' };
  if (type === 'number') { if (!s.trim() || !Number.isFinite(Number(s))) throw new Error(`“${s.slice(0, 30)}” is not a number.`); return { type, value: s.trim() }; }
  if (type === 'list') { parseList(s); return { type, value: s }; } // must be a valid list (a bad one throws)
  if (type === 'map') { parseMap(s); return { type, value: s }; } // must be a valid list of rules (a bad one throws)
  if (!s.trim() && type !== 'text') throw new Error(`Choose a ${type === 'file' ? 'file' : 'value'} first: it is empty.`);
  const choices = type === 'choice' ? (d.choices || []).map(String).filter(Boolean) : undefined;
  if (type === 'choice' && !choices.includes(s)) throw new Error(`“${s}” is not one of its choices.`);
  return { type, value: s, choices };
}
export default async function setValueExecutor({ projectId, meta, params, emit }) {
  const node = getProject(projectId).nodes.find((n) => n.id === params.node && n.type === 'setvalue'); if (!node) throw new Error('Set Value node not found.');
  meta.label = 'set value'; const r = readValue(node);
  emit({ type: 'log', text: `${r.type}: ${r.value.slice(0, 200)}` });
  return { setvalue: r };
}
