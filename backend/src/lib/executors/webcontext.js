// ToolBox → Context from web. Claude reads a web page in a headless browser (scrolling, opening the key links, typing when the Prompt says so)
// and writes down the information it finds. The result is a markdown file in outputs/ that the UI turns into a Context node.
// Nothing about the page is kept besides those notes: no screenshots, no HTML copies.
// Privacy: the model only gets text (URL, title, a list of interactive elements, visible text); it has NO tools of its own, the script performs
// its JSON actions. goto is limited to the hosts of links the user supplied.
// params: { node, model?, maxSteps? }
import fs from 'node:fs';
import path from 'node:path';
import { getTool } from '../toolbox.js';
import { getProject, projectDir } from '../storage.js';
import { effective } from '../graph.js';
import { runClaude, pickEffort } from '../claude.js';
import { openBrowser } from '../webcontext/browser.js';
import { observe, settle } from '../webcontext/page-scripts.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const httpUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };

// page.evaluate that survives a navigation happening underneath it
async function ev(page, fn, ...args) {
  for (let i = 0; ; i++) {
    try { return await page.evaluate(fn, ...args); }
    catch (e) { if (i >= 6 || !/context was destroyed|navigation|Target closed|detached/i.test(e.message)) throw e; await sleep(400); }
  }
}
async function waitReady(page) { try { await page.waitForFunction(() => document.readyState !== 'loading', { timeout: 8000 }); } catch { /* ignore */ } }

// Perform one action. `handle` is the located element (when the action needs one). Returns { target?, typed? }.
async function perform(page, a, handle, allowedHosts) {
  const need = () => { if (!handle) throw new Error(`${a.action}: element ${a.ref ?? a.selector ?? ''} was not found on the page`); return handle; };
  const out = {};
  switch (a.action) {
    case 'click': {
      const h = need(); await h.evaluate((e) => { e.scrollIntoView({ block: 'center', inline: 'center' }); if (e.tagName === 'A') e.removeAttribute('target'); });
      await sleep(120); await h.click({ delay: 40 }); break;
    }
    case 'hover': { const h = need(); await h.evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(100); await h.hover(); break; }
    case 'type': {
      const h = need(); await h.evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(100); await h.click({ delay: 30 });
      if (a.clear !== false) { await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace'); }
      await page.keyboard.type(String(a.text ?? ''), { delay: 18 });
      if (a.submit) { await sleep(150); await page.keyboard.press('Enter'); }
      out.typed = String(a.text ?? ''); break;
    }
    case 'press': { if (handle) await handle.focus().catch(() => {}); await page.keyboard.press(String(a.key || 'Enter')); break; }
    case 'select': {
      const h = need(); const val = await h.evaluate((e, want) => { const o = [...e.options].find((x) => x.text.trim().toLowerCase() === String(want).trim().toLowerCase() || x.value === want); return o ? o.value : null; }, a.value);
      if (val == null) throw new Error(`select: no option "${a.value}"`); await h.select(val); break;
    }
    case 'scroll': {
      const dir = a.direction || 'down';
      const run = (el, d) => { const t = el || document.scrollingElement; const step = (el ? el.clientHeight : innerHeight) * 0.8; if (d === 'top') t.scrollTo({ top: 0 }); else if (d === 'bottom') t.scrollTo({ top: t.scrollHeight }); else t.scrollBy({ top: d === 'up' ? -step : step }); };
      if (handle) await handle.evaluate(run, dir); else await page.evaluate((d) => { const t = document.scrollingElement; const s = innerHeight * 0.8; if (d === 'top') t.scrollTo({ top: 0 }); else if (d === 'bottom') t.scrollTo({ top: t.scrollHeight }); else t.scrollBy({ top: d === 'up' ? -s : s }); }, dir);
      break;
    }
    case 'wait': await sleep(Math.min(Math.max(Number(a.ms) || 1500, 300), 6000)); break;
    case 'goto': {
      const u = httpUrl(a.url); if (!u) throw new Error('goto: not an http(s) URL');
      if (!allowedHosts.has(new URL(u).hostname)) throw new Error(`goto: ${new URL(u).hostname} is not one of the sites you were given; click a link on the page instead`);
      await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 30000 }); break;
    }
    default: throw new Error(`unknown action ${a.action}`);
  }
  return out;
}

const observation = (o, last) => [
  last && `Result of the last action: ${last}`,
  `URL: ${o.url}\nTitle: ${o.title}\nScroll: ${o.scroll.y}px of ${o.scroll.height}px (viewport ${o.scroll.viewportHeight}px)`,
  `Interactive elements:\n${o.elements.map((e) => `[${e.ref}] ${e.tag}${e.type ? `(${e.type})` : ''}${e.label ? ` "${e.label}"` : ''}${e.placeholder ? ` placeholder="${e.placeholder}"` : ''}${e.value ? ` value="${e.value}"` : ''}${e.checked != null ? ` checked=${e.checked}` : ''}${e.options ? ` options=[${e.options.join(' | ')}]` : ''}${e.href ? ` → ${e.href}` : ''}${e.disabled ? ' (disabled)' : ''}${e.inView ? '' : ' (offscreen)'}`).join('\n') || '(none visible)'}${o.more > 0 ? `\n…and ${o.more} more (scroll to see them)` : ''}`,
  `Visible text:\n${o.text || '(none)'}`,
].filter(Boolean).join('\n\n');

function parseReply(text) {
  const m = String(text).match(/\{[\s\S]*\}/); if (!m) return null;
  try { const j = JSON.parse(m[0]); return j && typeof j === 'object' ? j : null; } catch { return null; }
}

export default async function webcontextExecutor({ projectId, meta, params, emit, signal }) {
  const tool = getTool('webcontext'); if (!tool) throw new Error('Context from web definition is missing (backend/toolbox/webcontext.json)');
  const model = tool.models.some((m) => m.id === params.model) ? params.model : tool.defaultModel;
  meta.model = model; meta.label = 'context from web';
  const project = getProject(projectId); const node = project.nodes.find((n) => n.id === params.node); if (!node) throw new Error('Context from web node not found');
  const e = effective(project, node, 'tool:webcontext', true);
  const startUrl = httpUrl(node.data?.url) || e.links.map(httpUrl).find(Boolean);
  if (!startUrl) throw new Error('Give it a link: type it in the node, or attach a Context node with a link.');
  const task = (e.prompt || '').trim() || 'Read the page and write down everything useful it says: what it is, the key facts, figures, names and wording.';
  const allowedHosts = new Set([startUrl, ...e.links.map(httpUrl).filter(Boolean)].map((u) => new URL(u).hostname));
  const viewport = { width: 1280, height: 900 };
  const maxSteps = Math.min(Math.max(Number(params.maxSteps || node.data?.maxSteps) || tool.maxSteps || 8, 1), 25);

  emit({ type: 'phase', phase: 'starting-browser' });
  const { page, close } = await openBrowser({ ...viewport, signal });
  // Every top-level navigation (a goto, a clicked link, a submitted form, a script) must stay on the sites the user gave.
  // A redirect that starts on one of them may land elsewhere (e.g. example.com -> www.example.com); the landing host of the start page is then allowed too.
  let blocked = null;
  const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
  try {
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (req.isInterceptResolutionHandled?.()) return;
      if (req.isNavigationRequest() && req.frame() === page.mainFrame() && /^https?:/i.test(req.url())) {
        const chain = req.redirectChain(); const host = hostOf(req.url()); const from = chain.length ? hostOf(chain[0].url()) : host;
        if (!allowedHosts.has(host) && !allowedHosts.has(from)) { blocked = host; req.abort('blockedbyclient').catch(() => {}); return; }
      }
      req.continue().catch(() => {});
    });
  } catch (err) { await close(); throw err; }
  const sections = []; const visited = []; // sections: { url, title, notes[] }
  const addNotes = (o, text) => {
    const t = String(text || '').trim(); if (!t) return;
    let s = sections.find((x) => x.url === o.url); if (!s) { s = { url: o.url, title: o.title, notes: [] }; sections.push(s); }
    s.notes.push(t); emit({ type: 'text', text: `**${clip(o.title, 70) || o.url}**\n${t}` });
  };
  try {
    emit({ type: 'phase', phase: 'opening' });
    await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((err) => { throw new Error(`Could not open ${startUrl}: ${err.message}`); });
    if (hostOf(page.url())) allowedHosts.add(hostOf(page.url()));
    await waitReady(page); await ev(page, settle, 900, 9000);
    let session = null; let last = ''; let steps = 0; let fails = 0; let badReplies = 0;
    for (;;) {
      if (signal.aborted) throw new Error('cancelled');
      const obs = await ev(page, observe, 9000);
      if (!visited.includes(obs.url)) visited.push(obs.url);
      const prompt = !session
        ? `# Task\n${task}\n\nStart URL: ${startUrl}\nYou have at most ${maxSteps} views of the page (this is view 1).\n\n## Current page\n${observation(obs, '')}\n\nReply with the JSON object only.`
        : `View ${steps + 1} of at most ${maxSteps}.\n\n${observation(obs, last)}\n\nReply with the JSON object only.`;
      emit({ type: 'phase', phase: 'thinking' });
      emit({ type: 'prompt', text: `${!session ? `----- system prompt -----\n${tool.systemPrompt}\n\n` : ''}----- prompt (view ${steps + 1}) -----\n${prompt}` });
      const reply = String(await runClaude({ cwd: projectDir(projectId), prompt, system: tool.systemPrompt, model, effort: pickEffort(params.effort), allowedTools: [], resume: session || undefined, onSession: (s) => { session = s; }, signal, maxTurns: 1, onEvent: (ev2) => { if (ev2.type === 'usage') emit(ev2); } }) || '');
      steps++; emit({ type: 'progress', value: Math.min(0.95, steps / maxSteps) });
      const j = parseReply(reply);
      if (!j || !j.next || typeof j.next.action !== 'string') { if (++badReplies > 2) throw new Error('Claude did not answer with a usable action.'); last = 'Your last reply was not a valid JSON object. Reply with the JSON object only.'; steps--; continue; }
      badReplies = 0; addNotes(obs, j.notes);
      const a = j.next;
      if (a.action === 'done') break;
      if (steps >= maxSteps) { emit({ type: 'log', text: `stopped after ${maxSteps} views (limit)` }); break; }
      emit({ type: 'phase', phase: 'acting' });
      try {
        let h = null;
        if (a.ref != null) { h = await page.$(`[data-sf-id="${Number(a.ref)}"]`); if (!h) throw new Error(`element [${a.ref}] is not on the page any more`); }
        const before = page.url(); blocked = null;
        await perform(page, a, h, allowedHosts).catch((err) => { if (!blocked) throw err; });
        await sleep(250); await waitReady(page); await ev(page, settle, 700, 9000);
        if (blocked) { // Chrome shows its error page for a blocked navigation: go back to where the page was
          if (page.url() !== before) { await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null); if (page.url() !== before) await page.goto(before, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {}); await waitReady(page); }
          throw new Error(`that leads to ${blocked}, which is not one of the sites you were given; the page stayed where it was`);
        }
        fails = 0; last = page.url() !== before ? `ok (navigated to ${page.url()})` : 'ok';
      } catch (err) {
        if (signal.aborted) throw err;
        last = `FAILED: ${err.message}`; emit({ type: 'log', text: last });
        if (++fails >= 3) { emit({ type: 'log', text: 'three actions in a row failed, stopping' }); break; }
      }
    }
  } finally { await close(); }

  if (!sections.length) throw new Error('Nothing useful was found on the page.');
  const out = [`# Context from web`, `Source: ${startUrl}`, `Task: ${task}`,
    ...sections.map((s) => `## ${s.title || s.url}\n${s.url}\n\n${s.notes.join('\n\n')}`)].join('\n\n') + '\n';
  const cwd = projectDir(projectId); const rel = `outputs/${params.node}-webcontext-${meta.id}.md`;
  fs.mkdirSync(path.join(cwd, 'outputs'), { recursive: true }); fs.writeFileSync(path.join(cwd, rel), out);
  emit({ type: 'file', path: rel, action: 'Output' });
  emit({ type: 'text', text: `Gathered notes from ${sections.length} page${sections.length === 1 ? '' : 's'}.`, final: true });
  return { output: rel, pages: sections.length };
}
