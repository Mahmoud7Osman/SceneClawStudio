import { getProject } from '../storage.js';
import { serializeList } from '../stringmap.js';

// String Splitter: Python's text.split(separator). The separator is a literal piece of text (not a pattern), case-sensitive, and it disappears:
//   "a.b.c".split(".")  ->  ["a", "b", "c"]          "a..b".split(".")  ->  ["a", "", "b"]  (nothing is trimmed, empty pieces stay)
//   ".a.".split(".")    ->  ["", "a", ""]            "".split(".")      ->  [""]            "abc".split(".")  ->  ["abc"]
// "Remove empty values" (on by default; the removeEmpty option, also a Variable input) then drops the pieces that are empty text: "a..b" gives ["a", "b"].
// Only truly empty pieces go: a piece of spaces stays. Switch it off for the exact Python result.
// "On Intact" fires INSTEAD of On Finish when the separator was not found in the text, i.e. nothing was split (no list is delivered: the output Variable is left untouched). An empty separator is refused, like Python ("ValueError: empty separator"). The separator comes from a text Variable wired to its split-on input,
// else from the node's own field; it is used exactly as written (spaces and line breaks included). The engine puts the list into the Variable wired
// to its output port (type List). params: { node }  ->  { items, count }
const wired = (p, node, handle) => { const e = p.edges.find((x) => x.target === node.id && x.targetHandle === handle && x.sourceHandle === 'value'); return e && p.nodes.find((n) => n.id === e.source && n.type === 'variable'); };
export const splitInputs = (p, node) => ({ text: wired(p, node, 'in:text'), sep: wired(p, node, 'in:sep') });
export const separatorOf = (p, node) => { const { sep } = splitInputs(p, node); return sep ? (sep.data?.value == null ? '' : String(sep.data.value)) : (node.data?.separator == null ? '' : String(node.data.separator)); };
export const pythonSplit = (text, sep) => { if (sep === '') throw new Error('The separator is empty: it needs at least one character to split on (Python refuses an empty separator too).'); return String(text ?? '').split(sep); };
export default async function strSplitExecutor({ projectId, meta, params, emit }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'strsplit'); if (!node) throw new Error('String Splitter node not found.');
  const { text } = splitInputs(p, node); if (!text) throw new Error('Wire the Variable holding the text to its text input.');
  meta.label = 'string split'; const sep = separatorOf(p, node);
  const all = pythonSplit(text.data?.value, sep); const strip = node.data?.removeEmpty !== false && node.data?.removeEmpty !== 'false'; const items = strip ? all.filter((x) => x !== '') : all;
  if (strip && all.length !== items.length) emit({ type: 'log', text: `Removed ${all.length - items.length} empty value${all.length - items.length === 1 ? '' : 's'}.` });
  emit({ type: 'log', text: `Split on ${JSON.stringify(sep)}: ${items.length} item${items.length === 1 ? '' : 's'}${items.length ? ` — ${items.slice(0, 5).map((x) => JSON.stringify(x.length > 30 ? `${x.slice(0, 30)}…` : x)).join(', ')}${items.length > 5 ? ', …' : ''}` : ''}` });
  const intact = all.length === 1; // the separator was not found: nothing was split (On Intact fires)
  if (intact) emit({ type: 'log', text: 'The separator was not found: the text is intact.' });
  if (intact) return { intact: true }; // nothing was split: no list is delivered (whatever follows On Intact can use the text Variable's give port)
  return { list: serializeList(items), count: items.length, intact: false };
}
