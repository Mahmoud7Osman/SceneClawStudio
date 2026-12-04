import React, { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';

// Small, safe Markdown renderer (builds React elements — never injects HTML).
// Supports: front matter, headings, paragraphs, bold/italic/code/links, fenced code, lists (nested), blockquotes, tables, rules.
const safeHref = (u) => (/^(https?:|mailto:|#|\/)/i.test(u) ? u : null);

function inline(text, key = 'i') {
  const out = []; let rest = text; let n = 0;
  const re = /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|\*([^\s*][\s\S]*?)\*|(?<![\w])_([^\s_][\s\S]*?)_(?![\w])|\[([^\]]+)\]\(([^)\s]+)\)|~~([\s\S]+?)~~/;
  while (rest) {
    const m = re.exec(rest);
    if (!m) { out.push(rest); break; }
    if (m.index) out.push(rest.slice(0, m.index));
    const k = `${key}-${n++}`;
    if (m[2] != null) out.push(<code key={k}>{m[2]}</code>);
    else if (m[3] != null || m[4] != null) out.push(<strong key={k}>{inline(m[3] ?? m[4], k)}</strong>);
    else if (m[5] != null || m[6] != null) out.push(<em key={k}>{inline(m[5] ?? m[6], k)}</em>);
    else if (m[7] != null) { const h = safeHref(m[8]); out.push(h ? <a key={k} href={h} target="_blank" rel="noreferrer noopener">{inline(m[7], k)}</a> : <span key={k}>{m[7]}</span>); }
    else out.push(<del key={k}>{inline(m[9], k)}</del>);
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

const LI = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
function blocks(lines, key = 'b') {
  const out = []; let i = 0;
  const push = (el) => out.push(React.cloneElement(el, { key: `${key}-${out.length}` }));
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = line.match(/^\s*(```|~~~)\s*(\S*)/))) { // fenced code
      const fence = m[1]; const code = []; i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) code.push(lines[i++]);
      i++; push(<pre className="md-code" data-lang={m[2] || undefined}><code>{code.join('\n')}</code></pre>); continue;
    }
    if ((m = line.match(/^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/))) { const H = `h${m[1].length}`; push(<H>{inline(m[2])}</H>); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { push(<hr />); i++; continue; }
    if (line.trim().startsWith('>')) {
      const q = []; while (i < lines.length && lines[i].trim().startsWith('>')) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      push(<blockquote>{blocks(q, `${key}q`)}</blockquote>); continue;
    }
    if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] || '')) { // table
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line); i += 2; const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      push(<div className="md-table"><table><thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{rows.map((r, a) => <tr key={a}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody></table></div>); continue;
    }
    if (LI.test(line)) { // list (nested by indentation)
      const base = line.match(LI)[1].length; const ordered = /\d/.test(line.match(LI)[2]); const startAt = ordered ? parseInt(line.match(LI)[2], 10) : 1; const items = [];
      while (i < lines.length) {
        const mm = lines[i].match(LI);
        if (mm && mm[1].length === base) { items.push({ text: mm[3], sub: [] }); i++; }
        else if (mm && mm[1].length > base && items.length) { const sub = []; while (i < lines.length && (LI.test(lines[i]) ? lines[i].match(LI)[1].length > base : /^\s+\S/.test(lines[i]) && lines[i].search(/\S/) > base)) sub.push(lines[i++]); items.at(-1).sub.push(...sub); }
        else if (lines[i].trim() && !mm && /^\s+\S/.test(lines[i]) && items.length) items.at(-1).text += ` ${lines[i++].trim()}`; // wrapped item text
        else break;
      }
      const L = ordered ? 'ol' : 'ul';
      push(<L start={ordered && startAt !== 1 ? startAt : undefined}>{items.map((it, a) => <li key={a}>{inline(it.text)}{it.sub.length > 0 && blocks(it.sub, `${key}l${a}`)}</li>)}</L>); continue;
    }
    const p = [line]; i++; // paragraph
    while (i < lines.length && lines[i].trim() && !/^\s*(```|~~~|#{1,6}\s|>|([-*_])(\s*\2){2,}\s*$)/.test(lines[i]) && !LI.test(lines[i])) p.push(lines[i++]);
    push(<p>{inline(p.join(' '))}</p>);
  }
  return out;
}

// "---\nname: x\n---" header (skills use it) -> shown as a small key/value card.
function splitFront(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return [null, text];
  const kv = m[1].split('\n').map((l) => l.match(/^([\w-]+):\s*(.*)$/)).filter(Boolean).map((x) => [x[1], x[2]]);
  return kv.length ? [kv, text.slice(m[0].length)] : [null, text];
}

export default function Markdown({ text = '' }) {
  const [front, body] = splitFront(String(text).replace(/\r\n/g, '\n'));
  return (<div className="md">
    {front && <div className="md-front">{front.map(([k, v]) => <div key={k}><span>{k}</span>{v}</div>)}</div>}
    {blocks(body.split('\n'))}
  </div>);
}

// Rendered / raw toggle + copy, for use inside panels.
export function MdView({ text, filename }) {
  const [raw, setRaw] = useState(false);
  const copy = () => navigator.clipboard?.writeText(text);
  const download = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' })); a.download = filename || 'document.md'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  return (<div className="md-view">
    <div className="row"><div className="seg"><button className={!raw ? 'on' : ''} onClick={() => setRaw(false)}>Rendered</button><button className={raw ? 'on' : ''} onClick={() => setRaw(true)}>Markdown</button></div>
      <span className="grow" /><button className="mini" onClick={copy}>Copy</button>{filename && <button className="mini" onClick={download}><Icon name="download" /> Download</button>}</div>
    {raw ? <pre className="output">{text}</pre> : <Markdown text={text} />}
  </div>);
}

// Modal that loads a project .md file (url) — or shows `text` — as rendered Markdown.
export function MdModal({ title, url, text, filename, onClose }) {
  const [body, setBody] = useState(text ?? null); const [err, setErr] = useState('');
  useEffect(() => {
    if (text != null || !url) return;
    fetch(url).then((r) => { if (!r.ok) throw new Error(r.statusText); return r.text(); }).then(setBody).catch((e) => setErr(e.message));
  }, [url, text]);
  return (<Modal wide title={title} onClose={onClose}>
    {err ? <div className="err">{err}</div> : body == null ? <div className="muted small">Loading…</div> : <MdView text={body} filename={filename} />}
  </Modal>);
}
