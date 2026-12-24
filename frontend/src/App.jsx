import { FloatEditCtx } from './lib/floatLive.js';
import { usePanelHelp } from './lib/panelHelp.js';
import { createPortal } from 'react-dom';
import Icon from './components/Icon.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState, Suspense, lazy } from 'react';
import LiveEdge from './components/LiveEdge.jsx';
import Reroutes from './components/Reroutes.jsx';
import { RerouteCtx, buildRerouteView, toggleVia } from './lib/reroute.js';
import { ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, addEdge, NodeChangeset, EdgeChangeset, useReactFlow } from '@xyflow/react';
import { api, runsApi } from './lib/api.js';
import { nodeTypes, defaultNodeData, NOT_IN_PREVIEW } from './lib/registry.js';
import NodePanel from './components/NodePanel.jsx';
import VideoPanel from './components/VideoPanel.jsx';
import FilesMenu from './components/FilesMenu.jsx';
import RunDrawer from './components/RunDrawer.jsx';
import SettingsPanel from './components/SettingsPanel.jsx';
import ProjectMenu from './components/ProjectMenu.jsx';
import { useUndo, graphDelta } from './lib/undo.js';
import { bumpFiles, useAgents } from './lib/hooks.js';
import { renameRefs, moveRefs, relocateRefs } from './lib/mediaRefs.js';
import { notify, toast, Toasts, NotifyToggle } from './lib/notify.jsx';
import { AgentsCtx } from './components/AgentCards.jsx';
import { NodeActions } from './components/AttachDot.jsx';
import Modal from './components/Modal.jsx';
import ClipsList from './components/ClipsList.jsx';
import { PresetPicker, MissingFilesDialog, SharePresetDialog, saveNodePreset, saveGroupPreset, selectedGroup, canSavePreset } from './components/NodePresets.jsx';
import NodeContextMenu from './components/NodeContextMenu.jsx';
import { NODE_DRAG, getDrag, setDrag } from './lib/dragNode.js';
import RenderDialog from './components/RenderDialog.jsx';
import AddMenu from './components/AddMenu.jsx';
import Annotations from './components/Annotations.jsx';
import { syncLinks } from './lib/sync.js';
import { spliceIn, continueRest } from './lib/chain.js';
import { orderNodes, timelineChain, isTerminal, validateChain } from './lib/order.js';
import { PreviewCtx } from './lib/previewCtx.js';
import { START_TRIGGERS, setAgentList, startAgentOptions, previewSourceOf, previewKind, videoFilter, cmpType, varKind, inputInfo, lockOf, wireTarget, retypeVariable, ATTACH_LABEL, isMain, isTool, isAttachment, isVideo, isTransition, attachmentsOf, chromaParams, TOOL_OUTPUTS, hasTriggerIn, hasFinishOut, isTriggerSource, webhookFormats, setWebhookFormats, setToolOptions, optionOf, isOptionHandle, parentOf, promptOf, parentType, nodeTitle, PARENTS, mainEdges } from './lib/graph.js';
import { GroupPicker, ProjectTabs, NONE } from './components/GroupBar.jsx';
import Home from './components/Home.jsx';
import { pushRecent } from './lib/homeData.js';
const AboutStudio = lazy(() => import('./components/AboutStudio.jsx')); // the animated tour loads only when the logo is clicked

// Changes that only affect the view (selection, measured size) don't need to be saved.
const VIEW_ONLY = new Set(['select', 'dimensions']);

const SHOW_FEEDERS = ['prompt', 'context', 'transcript', 'media', 'assets', 'examples', 'skill', 'music']; // sub-nodes whose give port can feed a Web Interface output (a Variable's value port can too)
const EDGE_TYPES = { default: LiveEdge }; // every wire: React Flow's bezier + the comet shown when something flows through it
function Editor({ projectId, onMissing, onProject, toolSlot, reopened }) {
  const [project, setProject] = useState(null); const [loadErr, setLoadErr] = useState('');
  const agents = useAgents(); setAgentList(agents); // the Start node's Model / Effort ports are per agent
  const [saveState, setSaveState] = useState('saved'); // saved | pending | saving | error
  const [tab, setTabRaw] = useState((() => { const t = new URLSearchParams(location.search).get('tab'); return !t || t === 'files' ? 'video' : t; })());
  // Right panel: 'shown' = always visible; 'auto' = hidden until a node (or any panel action) is clicked, hidden again by a click on the empty canvas.
  const [asideMode, setAsideMode] = useState(() => { try { return localStorage.getItem('sf.asideMode') === 'auto' ? 'auto' : 'shown'; } catch { return 'shown'; } });
  const [asidePeek, setAsidePeek] = useState(false);
  const [asideW, setAsideW] = useState(() => { try { return Math.min(900, Math.max(320, Number(localStorage.getItem('sf.asideW')) || 440)); } catch { return 440; } });
  const asideVisible = asideMode === 'shown' || asidePeek;
  const toggleAside = () => { const m = asideMode === 'shown' ? 'auto' : 'shown'; setAsideMode(m); setAsidePeek(false); try { localStorage.setItem('sf.asideMode', m); } catch {} };
  const startAsideResize = (e) => {
    e.preventDefault(); const x0 = e.clientX; const w0 = asideW; let w = w0;
    const move = (ev) => { w = Math.min(Math.max(320, window.innerWidth - 300), Math.max(320, w0 + (x0 - ev.clientX))); setAsideW(w); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.style.userSelect = ''; try { localStorage.setItem('sf.asideW', String(Math.round(w))); } catch {} };
    document.body.style.userSelect = 'none'; window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const setTab = (t) => { setTabRaw(t); setAsidePeek(true); }; const [filesOpen, setFilesOpen] = useState(new URLSearchParams(location.search).get('tab') === 'files'); // Files moved from a tab to the "+ Files" button
  const [runs, setRuns] = useState([]); const [runId, setRunId] = useState(null); const [previews, setPreviews] = useState({});
  const [termOpen, setTermOpen] = useState(true); const [paintTool, setPaintTool] = useState('select'); const [rrSel, setRrSel] = useState(null); const [rrPick, setRrPick] = useState(false);
  const [agentsOpenId, setAgentsOpenId] = useState(null); const [clipPicker, setClipPicker] = useState(false); const [tplPicker, setTplPicker] = useState(false); const [shareGroup, setShareGroup] = useState(null); const [shareSaved, setShareSaved] = useState(null); const [presetPicker, setPresetPicker] = useState(false); const [ctxMenu, setCtxMenu] = useState(null); const [shareNode, setShareNode] = useState(null); const [presetMissing, setPresetMissing] = useState(null); const [renderDlg, setRenderDlg] = useState(null); // {mode:'render'} | {mode:'export', run}; hooks must stay above the early returns
  const [termH, setTermH] = useState(() => Number(localStorage.getItem('sf.termH')) || 320);
  const [backendDown, setBackendDown] = useState(false);
  const rf = useReactFlow(); const timer = useRef(); const latest = useRef(); const knownRev = useRef(0); const engSince = useRef(null); const dirty = useRef(false); const version = useRef(0); const runsJson = useRef('');
  const splitNote = useRef(null); // set by continueRest (inside a state update), shown once the new state has rendered
  const history = useUndo(); const [saveCount, setSaveCount] = useState(0); const prevRuns = useRef(null);

  useEffect(() => { localStorage.setItem('sf.termH', String(termH)); }, [termH]);
  const openRun = useCallback((id) => { setRunId(id); setTermOpen(true); }, []);
  useEffect(() => { // Ctrl+` toggles the terminal, like VS Code
    const k = (e) => { if (e.ctrlKey && e.key === '`') { e.preventDefault(); setTermOpen((o) => !o); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);

  useEffect(() => {
    // reopened: the same project reloaded after a rename / menu action — not an "open" (no Startup Trigger)
    api.project(projectId, !reopened).then((p) => { latest.current = p; knownRev.current = p.rev || 0; setProject(p); onProject?.(p); })
      .catch((e) => (/not found/i.test(e.message) ? onMissing() : setLoadErr(e.message)));
  }, [projectId]);

  useEffect(() => { api.webhookFormats().then(setWebhookFormats).catch(() => {}); api.webhookOptions().then(setToolOptions).catch(() => {}); }, []);
  useEffect(() => { if (splitNote.current) { const n = splitNote.current; splitNote.current = null; toast(n.title, n.body, n.kind); } }, [project]);

  // Poll runs; only re-render when something actually changed (keeps the canvas smooth).
  useEffect(() => {
    let alive = true; const openedAt = Date.now();
    const load = () => runsApi.list(projectId).then((r) => {
      if (!alive) return; setBackendDown(false);
      const j = JSON.stringify(r); if (j !== runsJson.current) { runsJson.current = j; setRuns(r); }
    }).catch(() => alive && setBackendDown(true));
    const sync = () => api.engine(projectId, engSince.current ?? 0).then((r) => {
      if (!alive || !r || r.error) return;
      const first = engSince.current == null; if (first) engSince.current = r.last ?? 0;
      for (const e of r.events || []) { engSince.current = Math.max(engSince.current, e.id); if (first && !(e.ts >= openedAt - 2000)) continue; toast(e.title, e.body, e.kind === 'error' ? 'error' : undefined); } // first poll: what happened before the editor opened is not toasted again
      if (r.rev > knownRev.current && !dirty.current) api.project(projectId).then((p) => { if (!alive || dirty.current) return; knownRev.current = p.rev || 0; setProject((cur) => { const sel = new Map((cur?.nodes || []).map((n) => [n.id, n.selected])); const n = { ...p, nodes: p.nodes.map((x) => ({ ...x, selected: sel.get(x.id) })) }; latest.current = n; const d = cur && graphDelta(cur, n); if (d) history.rebase(d); return n; }); /* engine changes are kept by undo */ setTimeout(() => { const st = structOf(latest.current); if (st !== lastStruct.current) { lastStruct.current = st; setSaveCount((c) => c + 1); } }, 0); bumpFiles(); }).catch(() => {});
    }).catch(() => {});
    load(); sync(); const h = setInterval(() => { load(); sync(); }, 1500); return () => { alive = false; clearInterval(h); };
  }, [projectId]);
  // Notify when long jobs finish (pipelines, full renders, tools, splits)
  useEffect(() => {
    const before = prevRuns.current; prevRuns.current = new Map(runs.map((r) => [r.id, r.status]));
    if (!before) return;
    for (const r of runs) {
      if (before.get(r.id) !== 'running' || r.status === 'running') continue;
      if (['speech', 'tool', 'research', 'webcontext', 'glbmaker'].includes(r.kind) && r.status === 'done') bumpFiles(); // the imported audio shows up in file lists / media pickers right away
      const big = (r.kind === 'pipeline' && !r.parent) || (r.kind === 'render' && r.scope !== 'node') || r.kind === 'export' || r.kind === 'webhook' || r.kind === 'tool' || r.kind === 'split' || r.kind === 'templategen' || r.kind === 'globalfix' || r.kind === 'framefix'; // a sub-run is announced by its parent
      if (!big) continue;
      const what = { globalfix: r.label && r.label !== 'globalfix' ? r.label : 'Whole-video change', framefix: 'Frame fix', pipeline: r.node ? 'Node pipeline' : 'Generate video', render: 'Render', export: 'Export', webhook: 'Webhook', tool: r.label || 'Tool', templategen: 'Template generator', split: 'Split', skill: 'Save as skill' }[r.kind];
      notify(`${what} ${r.status === 'done' ? 'finished' : r.status}`, r.status === 'failed' ? (r.error || '').slice(0, 140) : '', r.status === 'done' ? 'ok' : 'error', { onClick: () => { if (r.kind === 'render' || r.kind === 'export') setTab('video'); openRun(r.id); } });
    }
  }, [runs]);
  const sig = runs.filter((r) => r.kind === 'render').map((r) => r.id + r.status).join();
  // a tool's panel can ask for a new output node (e.g. Web capture → Context node) without any plumbing
  useEffect(() => { api.previews(projectId).then(setPreviews).catch(() => {}); }, [projectId, sig]);

  const liveJson = useRef('');
  // Live chroma key: the Player reads these straight away (window.__SF_LIVE_CHROMA, keyed by node id), so tuning the key never needs a new preview bundle.
  useEffect(() => {
    if (!project) return;
    const m = {};
    for (const n of project.nodes) { if (!isVideo(n) && !isTransition(n)) continue; const f = videoFilter(project.nodes, project.edges, n.id); if (f && f.data?.enabled !== false) m[n.id] = chromaParams(f.data); }
    const j = JSON.stringify(m); if (j === liveJson.current) return; // node drags etc. must not wake the preview
    liveJson.current = j; window.__SF_LIVE_CHROMA = m; window.dispatchEvent(new Event('sf-chroma'));
  }, [project]);
  const lastStruct = useRef('');
  // Everything except the four key values of Filter nodes: a save that changes only those must not rebuild the preview.
  // Selection, React Flow's transient fields and the contents of tool nodes (ToolBox, agents, Variables, MCP, webhooks) never reach the
  // preview: a change to only those must not rebuild it. The Chroma Key is the one tool the preview uses (minus its live key values).
  const structOf = (p) => JSON.stringify([p.nodes.map(({ selected, dragging, measured, width, height, ...n }) => (n.type === 'chromakey' ? { ...n, data: { ...n.data, keyColor: 0, similarity: 0, smoothness: 0, spillSuppression: 0 } } : NOT_IN_PREVIEW.has(n.type) ? { id: n.id, type: n.type } : n)), p.edges.map((e) => (e.data?.via ? { ...e, data: { ...e.data, via: undefined } } : e)), p.settings]); // how wires are drawn through Rerouters is not part of the preview
  // Saving: versioned so "saved" is only shown when the newest edit is on disk.
  const save = useCallback(async () => {
    clearTimeout(timer.current);
    const p = latest.current; if (!p) return;
    const v = version.current; setSaveState('saving');
    try { const r = await api.saveProject(p.id, { nodes: p.nodes, edges: p.edges, settings: p.settings, annotations: p.annotations || [], reroutes: p.reroutes || [], baseRev: knownRev.current }); if (v === version.current) { setSaveState('saved'); dirty.current = false; }
      if (!r.merged) { knownRev.current = r.rev || knownRev.current; if (r.synced?.length && v === version.current) { const by = new Map(r.synced.map((x) => [x.id, x])); setProject((cur) => { const n = { ...cur, nodes: cur.nodes.map((x) => (by.has(x.id) ? { ...x, data: by.get(x.id).data } : x)) }; latest.current = n; return n; }); } } // Variable values written into their targets by this save
      else if (v === version.current) { knownRev.current = r.rev; setProject((cur) => { const n = { ...cur, nodes: r.nodes.map((x) => ({ ...x, selected: cur.nodes.find((y) => y.id === x.id)?.selected })) }; latest.current = n; const d = graphDelta({ nodes: p.nodes, edges: [] }, { nodes: r.nodes, edges: [] }); if (d) history.rebase(d); return n; }); } // the engine changed nodes meanwhile: its version wins (also in the undo history)
      const st = structOf(p); if (st !== lastStruct.current) { lastStruct.current = st; setSaveCount((c) => c + 1); } }
    catch { setSaveState('error'); throw new Error('Could not save the project — is the backend running?'); }
  }, [history.rebase]);
  const change = useCallback((fn, persist = true, rec = true) => { // rec = false: save without a new undo step (the end of a Rerouter drag, whose start was recorded)
    setProject((p) => {
      const n = syncLinks(fn(p)); latest.current = n;
      if (persist && rec && (n.nodes !== p.nodes || n.edges !== p.edges || n.annotations !== p.annotations || n.reroutes !== p.reroutes)) history.record({ nodes: p.nodes, edges: p.edges, annotations: p.annotations, reroutes: p.reroutes });
      if (persist) { dirty.current = true; version.current++; setSaveState('pending'); clearTimeout(timer.current); timer.current = setTimeout(() => save().catch(() => {}), 600); }
      return n;
    });
  }, [save, history.record]);
  useEffect(() => { // flush pending edits when leaving the page
    const h = (e) => { if (saveState !== 'saved') { save().catch(() => {}); e.preventDefault(); } };
    window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h);
  }, [saveState, save]);

  const applyHistory = useCallback((dir) => {
    setProject((p) => {
      const cur = { nodes: p.nodes, edges: p.edges, annotations: p.annotations, reroutes: p.reroutes };
      const snap = dir === 'undo' ? history.undo(cur) : history.redo(cur);
      if (!snap) return p;
      const n = { ...p, nodes: snap.nodes, edges: snap.edges, annotations: snap.annotations ?? p.annotations, reroutes: snap.reroutes ?? p.reroutes }; latest.current = n;
      dirty.current = true; version.current++; /* dirty: the background refresh must not replace the undone state before it is saved */ setSaveState('pending'); clearTimeout(timer.current); timer.current = setTimeout(() => save().catch(() => {}), 600);
      return n;
    });
  }, [history.undo, history.redo, save]);
  useEffect(() => {
    const k = (e) => {
      const t = e.target; if (t.closest?.('input, textarea, select, [contenteditable]')) return; // native text undo there
      const mod = e.ctrlKey || e.metaKey; if (!mod) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); applyHistory('undo'); }
      else if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') { e.preventDefault(); applyHistory('redo'); }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [applyHistory]);

  const lastAgentStatus = useMemo(() => { const m = {}; for (const r of runs) if (['agent', 'narration', 'speech'].includes(r.kind) && r.node && !m[r.node]) m[r.node] = r.status; return m; }, [runs]);
  // ---- Live activity on the canvas: running nodes glow; when a run starts its incoming wires fire (triggers + inputs),
  // when it ends its On Finish / On Fail / True / False and output wires fire. Each run is animated once, when the poll first sees it
  // (fast runs such as a Comparison may already be over by then: they still play start + end).
  const [fire, setFire] = useState({}); const [flash, setFlash] = useState({}); const seenRuns = useRef(null);
  const runningIds = useMemo(() => { const s = new Set(); for (const r of runs) if (r.status === 'running') { if (r.node) s.add(r.node); else if (r.kind === 'pipeline') { const st = project?.nodes.find((n) => n.type === 'start'); if (st) s.add(st.id); } } return s; }, [runs, project?.nodes]);
  useEffect(() => {
    if (!project) return; const first = !seenRuns.current; if (first) seenRuns.current = new Map(); const seen = seenRuns.current;
    const edges = project.edges; const isTrigIn = (e) => e.targetHandle === 'trigger' || String(e.targetHandle).startsWith('trigger-');
    const steps = []; // { at: real time, fe: { edgeId: kind }, fl: { nodeId: kind } }: replayed in order, so fast chains seen in one poll still cascade
    const step = (at) => { const x = { at: Number(at) || Date.now(), fe: {}, fl: {} }; steps.push(x); return x; };
    const hit = (x, e, kind) => { if (!x.fe[e.id] || kind !== 'data') x.fe[e.id] = kind; };
    for (const r of runs) {
      if (!r.node) continue; const before = seen.get(r.id); seen.set(r.id, r.status); if (first) continue;
      const started = before === undefined; const ended = r.status !== 'running' && (before === undefined || before === 'running');
      if (started) {
        const x = step(r.startedAt); x.fl[r.node] = 'start';
        for (const e of edges) if (e.target === r.node) { if (isTrigIn(e)) { hit(x, e, 'trigger'); if (!x.fl[e.source]) x.fl[e.source] = 'fire'; } else hit(x, e, 'data'); }
      }
      if (ended) {
        const ok = r.status === 'done'; const x = step(r.endedAt || r.startedAt + 1); x.fl[r.node] = ok ? 'done' : 'fail';
        const outs = ok ? (r.kind === 'compare' ? [r.result ? 'true' : 'false'] : ['finish']) : ['fail'];
        for (const e of edges) if (e.source === r.node) {
          if (outs.includes(e.sourceHandle)) hit(x, e, ok ? 'trigger' : 'fail');
          else if (ok && (e.sourceHandle === 'output' || e.sourceHandle === 'actions' || e.sourceHandle === 'transcript' || /^(split|tsplit|out):/.test(String(e.sourceHandle || '')))) { hit(x, e, 'data'); for (const g of edges) if (g.source === e.target && (g.sourceHandle === 'value' || g.sourceHandle === 'give')) hit(x, g, 'data'); } // a value delivered into a Variable flows on through its give port
        }
      }
    }
    if (seen.size > 2000) for (const id of [...seen.keys()].slice(0, seen.size - 1000)) seen.delete(id);
    steps.sort((x, y) => x.at - y.at);
    steps.forEach((x, i) => setTimeout(() => {
      const key = `${Date.now()}-${i}`; const fe = Object.fromEntries(Object.entries(x.fe).map(([id, kind]) => [id, { kind, key }]));
      setFire((cur) => ({ ...cur, ...fe })); setFlash((cur) => ({ ...cur, ...x.fl }));
      setTimeout(() => { setFire((cur) => { const n = { ...cur }; for (const id of Object.keys(fe)) if (n[id]?.key === key) delete n[id]; return n; }); setFlash((cur) => { const n = { ...cur }; for (const id of Object.keys(x.fl)) if (n[id] === x.fl[id]) delete n[id]; return n; }); }, 2600);
    }, Math.min(i, 12) * 450)); // one step every 0.45 s (a long burst is capped so the canvas never lags far behind)
  }, [runs]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = useMemo(() => {
    if (!project) return [];
    const { nodes, edges } = project;
    return nodes.map((n) => {
      if (n.type === 'mcptool') { // a parameter wired to a typed input (a tool option, a Variable locked to one, a file node) takes that input's type: show it on the node
        const ptype = Object.fromEntries((n.data?.params || []).map((p) => { const w = wireTarget(nodes, edges, n.id, `out:${p.id}`); const k = w?.option ? ({ enum: 'choice', number: 'number', boolean: 'true/false' })[w.option.kind] || 'text' : w?.kind === 'file' ? 'file' : null; return [p.id, k]; }).filter(([, k]) => k));
        if (JSON.stringify(ptype) !== JSON.stringify(n.data?._ptype || {})) n = { ...n, data: { ...n.data, _ptype: ptype } };
      }
      if (n.type === 'webapp') { // what each input is on the page, from what it is wired to: a trigger = a button; otherwise the kind of the input it feeds
        const trig = (e) => e.targetHandle === 'trigger' || String(e.targetHandle).startsWith('trigger-');
        const ptype = Object.fromEntries((n.data?.inputs || []).map((p) => {
          if (edges.some((e) => e.source === n.id && e.sourceHandle === `out:${p.id}` && trig(e))) return [p.id, 'button'];
          const w = wireTarget(nodes, edges, n.id, `out:${p.id}`);
          const k = w?.option ? ({ enum: 'choice', number: 'number', boolean: 'switch' })[w.option.kind] || 'text' : w?.kind === 'file' ? (p.fileMode === 'pick' ? 'choice' : 'file') : w ? 'text' : null; return [p.id, k];
        }).filter(([, k]) => k));
        if (JSON.stringify(ptype) !== JSON.stringify(n.data?._ptype || {})) n = { ...n, data: { ...n.data, _ptype: ptype } };
      }
      if (n.type === 'webapp') { // what each OUTPUT shows, from the node feeding it
        const otype = Object.fromEntries((n.data?.outputs || []).map((o) => { const e = edges.find((x) => x.target === n.id && x.targetHandle === `show:${o.id}`); const s = e && nodes.find((x) => x.id === e.source); if (!s) return [o.id, null];
          const k = s.type === 'variable' ? ({ text: 'text', choice: 'text', number: 'number', boolean: 'yes/no', list: 'list', map: 'map', file: 'file' })[s.data?.type] || 'text' : ({ prompt: 'text', context: 'text', transcript: 'transcript', media: 'media', assets: 'files', examples: 'images', skill: 'text', music: 'audio' })[s.type] || 'file'; return [o.id, k]; }).filter(([, k]) => k));
        if (JSON.stringify(otype) !== JSON.stringify(n.data?._otype || {})) n = { ...n, data: { ...n.data, _otype: otype } };
      }
      if (isAttachment(n)) { const par = parentOf(nodes, edges, n.id); const orphan = (!par || !PARENTS[n.type].includes(parentType(par))) && !edges.some((e) => e.source === n.id && e.sourceHandle === 'give'); /* wired by its give port into a tool's input (Media Merger, Media Injector, Outgoing Webhook…) = in use */ const shared = par?.type === 'start'; return orphan === !!n.data._orphan && shared === !!n.data._shared ? n : { ...n, data: { ...n.data, _orphan: orphan, _shared: shared } }; }
      if (n.type === 'start') { const k = attachmentsOf(nodes, edges, n.id).length; const ao = startAgentOptions(nodes); const same = JSON.stringify(ao) === JSON.stringify(n.data._agentOpts || []); return k === (n.data._shared || 0) && same && n.deletable === false ? n : { ...n, deletable: false, data: { ...n.data, _shared: k, _agentOpts: ao } }; }
      if (n.type === 'finish') return n.deletable === false ? n : { ...n, deletable: false }; // Start and Finish can never be deleted
      if (n.type === 'setvalue') return { ...n, data: { ...n.data, _pid: project.id, _set: (patch) => change((p) => ({ ...p, nodes: p.nodes.map((x) => (x.id === n.id ? { ...x, data: { ...x.data, ...patch } } : x)) })) } };
      if (n.type === 'variable') { const lock = lockOf(nodes, edges, n); const fed = edges.some((e) => e.target === n.id && e.targetHandle === 'input'); return { ...n, data: { ...n.data, _pid: project.id, _lock: lock ? { type: lock.type, key: lock.key, label: lock.label } : null, _fed: fed, _set: (patch) => change((p) => ({ ...p, nodes: p.nodes.map((x) => (x.id === n.id ? { ...x, data: { ...x.data, ...patch } } : x)) })) } }; }
      if (isTool(n)) { const atts = attachmentsOf(nodes, edges, n.id); const att = { prompt: atts.some((a) => a.type === 'prompt'), context: atts.filter((a) => a.type === 'context').length, skill: atts.some((a) => a.type === 'skill'), media: atts.some((a) => a.type === 'media'), transcript: atts.some((a) => a.type === 'transcript'), tools: atts.filter((a) => a.type === 'mcptool').length, narration: n.type === 'vdesktop' && edges.some((e) => e.target === n.id && e.targetHandle === 'in:transcript') }; return { ...n, data: { ...n.data, _att: att, _run: lastAgentStatus[n.id], ...(n.type === 'chromakey' ? { _media: atts.filter((a) => a.type === 'media').map((a) => ({ id: a.id, file: a.data?.file || '' })) } : {}), ...(n.type === 'framepuller' ? { _pct: (() => { const e = edges.find((x) => x.target === n.id && x.targetHandle === 'in:percent' && x.sourceHandle === 'value'); return e ? (nodes.find((x) => x.id === e.source)?.data?.value ?? '') : undefined; })() } : {}), ...(n.type === 'previewscreen' ? { _src: (() => { const l = edges.find((x) => x.target === n.id && x.targetHandle === 'input' && x.sourceHandle === 'live'); if (l) return { kind: 'live', node: l.source, label: nodeTitle(nodes.find((x) => x.id === l.source)) }; const e = edges.find((x) => x.target === n.id && x.targetHandle === 'input' && x.sourceHandle === 'give'); if (e) return previewSourceOf(nodes.find((x) => x.id === e.source)); const f = edges.find((x) => x.target === n.id && x.targetHandle === 'input'); if (!f) return null; const fs = nodes.find((x) => x.id === f.source); if (isVideo(fs) && !f.sourceHandle) { const vf = fs.data?.videoFile; const k = previewKind(vf); return k ? { ref: `videos/${vf}`, kind: k, in: fs.data.in, out: fs.data.out, alpha: fs.data.videoAlpha, label: nodeTitle(fs) } : null; } const sh = n.data?.shown; return sh ? { ...sh, kind: previewKind(sh.ref) } : null; })() } : {}) } }; }
      if (!isMain(n) || isTerminal(n)) return n;
      const atts = attachmentsOf(nodes, edges, n.id); const count = (t) => atts.filter((a) => a.type === t).length;
      const filesIn = (t) => atts.filter((a) => a.type === t).reduce((k, a) => k + (a.data?.files?.length || 0), 0);
      const att = { prompt: count('prompt') > 0, promptText: promptOf(nodes, edges, n).slice(0, 80), examples: filesIn('examples'), assets: filesIn('assets'), skills: filesIn('skill'), context: count('context'), music: count('music'), sfx: count('sfx') };
      return { ...n, data: { ...n.data, _att: att, _run: lastAgentStatus[n.id] } };
    });
  }, [project?.nodes, project?.edges, lastAgentStatus, agents]);
  const edgesView = useMemo(() => project?.edges.filter((e) => { if (agents.length && /^opt:(model|effort):/.test(String(e.targetHandle)) && project.nodes.find((n) => n.id === e.target)?.type === 'start' && !startAgentOptions(project.nodes).some((o) => `opt:${o.key}` === e.targetHandle)) return false; /* an agent port that is not shown (e.g. its Manim node was deleted) */ const t = String(e.targetHandle).startsWith('in:') && project.nodes.find((n) => n.id === e.target); return !((t?.type === 'compare' || t?.type === 'arithmetic' || t?.type === 'mediamerge') && !(t.data?.inputs || []).some((i) => `in:${i.id}` === e.targetHandle)); }).map((e) => ((e.sourceHandle || '').startsWith?.('out:') && (e.targetHandle === 'trigger' || String(e.targetHandle).startsWith('trigger-')) ? { ...e, animated: false, className: 'trig-edge receive' } : e.sourceHandle === 'output' || e.sourceHandle === 'actions' || e.sourceHandle === 'give' || String(e.sourceHandle).startsWith('split:') || String(e.sourceHandle).startsWith('tsplit:') || String(e.sourceHandle).startsWith('out:') ? { ...e, animated: false, className: 'out-edge' } : ['finish', 'fail', 'receive', 'preview', 'render', 'true', 'false'].includes(e.sourceHandle) ? { ...e, animated: false, className: `trig-edge ${e.sourceHandle === 'true' ? 'finish' : e.sourceHandle === 'false' ? 'fail' : e.sourceHandle}` } : isAttachment(project.nodes.find((n) => n.id === e.source)) ? { ...e, animated: false, className: 'attach-edge', targetHandle: 'attach' } : e)) || [], [project?.nodes, project?.edges]);
  // live layer on top of the canvas view (classes only: nothing here is saved)
  const liveView = useMemo(() => view.map((n) => { if (n.data?._src?.kind === 'live') n = { ...n, data: { ...n.data, _recording: runningIds.has(n.data._src.node) } }; const run = runningIds.has(n.id); const f = flash[n.id]; if (!run && !f) return n; return { ...n, className: [n.className, run && 'live-running', f && `live-${f}`].filter(Boolean).join(' ') }; }), [view, runningIds, flash]);
  const rrView = useMemo(() => buildRerouteView(project?.reroutes, project?.edges), [project?.reroutes, project?.edges]);
  const titleOf = useCallback((id) => { const n = latest.current?.nodes.find((x) => x.id === id); return n ? nodeTitle(n) : id; }, []);
  const placeReroute = useCallback((pt) => { const id = `rr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`; change((p) => ({ ...p, reroutes: [...(p.reroutes || []), { id, x: Math.round(pt.x - 21), y: Math.round(pt.y - 21), inSide: 'left', outSide: 'right' }] })); setRrSel(id); setRrPick(true); }, [change]);
  const liveEdges = useMemo(() => edgesView.map((e) => {
    const f = fire[e.id]; const feed = runningIds.has(e.target) && !(e.targetHandle === 'trigger' || String(e.targetHandle).startsWith('trigger-')); // an input of a running node: it is being read
    if (!f && !feed) return e;
    return { ...e, className: [e.className, feed && 'live-feed', f && `live-fire ${f.kind}`].filter(Boolean).join(' '), data: { ...(e.data || {}), _fire: f || null } };
  }), [edgesView, fire, runningIds]);

  // Timeline is a single chain: no self-loops, one way in, one way out, no transition → transition.
  const isSplitHandle = (dst, h) => dst.type === 'mediasplit' && String(h).startsWith('in:') && (dst.data?.splits || []).some((s) => `in:${s.id}` === h);
  const isValidConnection = useCallback((c) => {
    const p = latest.current; if (!p || c.source === c.target) return false;
    const src = p.nodes.find((n) => n.id === c.source); const dst = p.nodes.find((n) => n.id === c.target); if (!src || !dst) return false;
    if (String(c.targetHandle || '').startsWith('show:')) return dst.type === 'webapp' && (dst.data?.outputs || []).some((o) => `show:${o.id}` === c.targetHandle) && ((src.type === 'variable' && c.sourceHandle === 'value') || (c.sourceHandle === 'give' && SHOW_FEEDERS.includes(src.type))) && !p.edges.some((e) => e.target === dst.id && e.targetHandle === c.targetHandle); // a Web Interface OUTPUT: a Variable, or a Prompt / Context / Transcript / Media / Assets / Examples / Skill / Background Track node, is shown on the page (one feed per output)
    if (c.targetHandle === 'trigger-condition' && src.type === 'variable' && c.sourceHandle === 'value') return dst.type === 'repeat' && src.data?.type === 'boolean' && !p.edges.some((e) => e.target === c.target && e.targetHandle === 'trigger-condition'); // a boolean Variable is a Repeat's condition too (it holds while the Variable is true); a value is taken from ONE wire only
    if (src.type === 'finish') { // the Finish node's Preview / Render ports -> a tool's Trigger, or Start's Preview / Render trigger
      if (c.sourceHandle !== 'preview' && c.sourceHandle !== 'render') return false;
      if (dst.type === 'framepuller' && c.targetHandle === 'input') return c.sourceHandle === 'preview' && !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input'); // the Single-Frame Puller's input: the full preview (one feed)
      const ok = dst.type === 'start' ? START_TRIGGERS.includes(c.targetHandle) : hasTriggerIn(dst) && (c.targetHandle === 'trigger' || (dst.type === 'chromakey' && c.targetHandle === 'trigger-render'));
      return ok && !p.edges.some((e) => e.source === c.source && e.sourceHandle === c.sourceHandle && e.target === c.target && e.targetHandle === c.targetHandle);
    }
    if ((src.type === 'mediasplit' && String(c.sourceHandle).startsWith('tsplit:')) || (src.type === 'transcriptsplit' && String(c.sourceHandle).startsWith('split:'))) { // a transcript output (a split's IN/OUT on a transcript) -> ONE Transcript node's input port, and/or a Media Splitter split's timing input
      const to = (t) => p.edges.some((e) => e.source === src.id && e.sourceHandle === c.sourceHandle && p.nodes.find((n) => n.id === e.target)?.type === t);
      if (isSplitHandle(dst, c.targetHandle)) return !to('mediasplit') && !p.edges.some((e) => e.target === dst.id && e.targetHandle === c.targetHandle); // one feed per split input
      return dst.type === 'transcript' && c.targetHandle === 'input' && !to('transcript') && !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input');
    }
    if (src.type === 'mediasplit' && String(c.sourceHandle).startsWith('split:')) { // a split's output -> ONE Media node's input port (and one wire per output)
      return dst.type === 'media' && c.targetHandle === 'input' && !p.edges.some((e) => e.source === src.id && e.sourceHandle === c.sourceHandle) && !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input');
    }
    if ((src.type === 'inwebhook' || src.type === 'webapp' || src.type === 'mcptool') && String(c.sourceHandle).startsWith('out:') && dst.type === 'variable') return c.targetHandle === 'input' && !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input'); // a Variable's input: ONE webhook field / MCP parameter
    if (src.type === 'chromakey' && /^ck-(preview|render):/.test(String(c.sourceHandle))) { // a media's Preview / Render port -> a Media node's input (a port may feed several Media nodes; a Media node takes ONE preview and ONE render feed from this tool)
      const [, kind, mid] = /^ck-(preview|render):(.+)$/.exec(c.sourceHandle) || [];
      const kindOf = (h) => (String(h).startsWith('ck-render:') ? 'render' : 'preview');
      return dst.type === 'media' && c.targetHandle === 'input' && !!mid && attachmentsOf(p.nodes, p.edges, src.id).some((a) => a.id === mid)
        && !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input' && !(e.source === src.id && kindOf(e.sourceHandle) !== kind));
    }
    if (dst.type === 'previewscreen' && c.targetHandle === 'input' && !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input')) { // a tool's output port (image / video / audio / file it made) or a Video node's right-hand connection (its timeline media)
      if (isTool(src) && c.sourceHandle === 'output') return !!TOOL_OUTPUTS[src.type]?.some((t) => t === 'media' || t === 'assets');
      if (src.type === 'vdesktop' && c.sourceHandle === 'live') return true; // the Virtual Desktop Agent's live screen
      if (isVideo(src) && !c.sourceHandle) return true;
    }
    if (isVideo(src) && dst.type === 'framepuller') return !c.sourceHandle && c.targetHandle === 'input' && !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input'); // a Video node's right-hand connection -> the Single-Frame Puller's input (that node only)
    if (isTool(src)) {
      const oneFeed = !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input'); // one source feeds a node
      if (src.type === 'variable') { // a Variable's give port -> an input of a Comparison Operator (all of one type), or any typed input (the Variable then takes that input's type)
        if (c.sourceHandle !== 'value' || p.edges.some((e) => e.target === dst.id && e.targetHandle === c.targetHandle)) return false;
        if (dst.type === 'compare') {
          if (!(dst.data?.inputs || []).some((i) => `in:${i.id}` === c.targetHandle) || ['file', 'map', 'list'].includes(varKind(src))) return false; // a file, a map or a list is not something to compare
          const others = p.edges.filter((e) => e.target === dst.id && String(e.targetHandle).startsWith('in:')).map((e) => p.nodes.find((n) => n.id === e.source)).filter((n) => n?.type === 'variable');
          return others.every((n) => cmpType(n) === cmpType(src));
        }
        const info = inputInfo(dst, c.targetHandle); if (!info) return false;
        const lock = lockOf(p.nodes, p.edges, src); return !lock || lock.key === info.key || (String(lock.source).startsWith('models:') && String(info.source).startsWith('models:')); // already locked to another kind of input: no (every agent's / tool's Model port is the same kind)
      }
      if (isTriggerSource(c)) { // On Finish / On Fail / webhook On Finish -> a tool's Trigger, or Start's Preview / Render trigger
        if (c.sourceHandle === 'next' && !['listiter', 'mapiter'].includes(src.type)) return false; // Next: only the List / Map Iterator has it
        if (c.sourceHandle === 'intact' && src.type !== 'strsplit') return false; // On Intact: only the String Splitter has it
        if ((c.sourceHandle === 'do' || c.sourceHandle === 'evaluate') && src.type !== 'repeat') return false; // Do / Evaluate condition: only Repeat has them
        if (c.targetHandle === 'trigger-condition' && !(dst.type === 'repeat' && src.type === 'compare' && (c.sourceHandle === 'true' || c.sourceHandle === 'false')) ) return false; // Repeat's Condition input takes a Comparison Operator's True (loop while it holds) or False (loop while it does not) output
        if (c.targetHandle === 'trigger-condition' && p.edges.some((e) => e.target === c.target && e.targetHandle === 'trigger-condition' && e.sourceHandle === 'value')) return false; // a Variable already is the condition
        if (c.targetHandle === 'trigger-condition' && p.edges.some((e) => e.source === c.source && e.target === c.target && e.targetHandle === 'trigger-condition' && e.sourceHandle !== c.sourceHandle)) return false; // not True and False of the same comparison: that would always hold
        if (src.type === 'compare' ? !['true', 'false'].includes(c.sourceHandle) : ['true', 'false'].includes(c.sourceHandle) || (src.type === 'startup' && c.sourceHandle === 'fail')) return false;
        if (src.type === 'inwebhook' || src.type === 'webapp' ? c.sourceHandle !== 'receive' : c.sourceHandle === 'receive' || !hasFinishOut(src)) return false;
        if (dst.type === 'start') return START_TRIGGERS.includes(c.targetHandle);
        return hasTriggerIn(dst) && (c.targetHandle === 'trigger' || (dst.type === 'chromakey' && c.targetHandle === 'trigger-render') || (['listiter', 'mapiter'].includes(dst.type) && (c.targetHandle === 'trigger-break' || c.targetHandle === 'trigger-continue')) || (dst.type === 'repeat' && c.targetHandle === 'trigger-condition')) && !p.edges.some((e) => e.source === c.source && e.sourceHandle === c.sourceHandle && e.target === c.target && e.targetHandle === c.targetHandle); // Break / Continue: the List / Map Iterator's signals to its running iteration
      }
      if (src.type === 'webapp' && String(c.sourceHandle).startsWith('out:') && (dst.type === 'start' ? START_TRIGGERS.includes(c.targetHandle) : hasTriggerIn(dst) && (c.targetHandle === 'trigger' || (dst.type === 'chromakey' && c.targetHandle === 'trigger-render')))) { // an input wired to a trigger is a BUTTON on the page: it sends that trigger (one input is a button OR a data field, never both)
        return !p.edges.some((e) => e.source === c.source && e.sourceHandle === c.sourceHandle && !(e.targetHandle === 'trigger' || String(e.targetHandle).startsWith('trigger-'))) && !p.edges.some((e) => e.source === c.source && e.sourceHandle === c.sourceHandle && e.target === c.target && e.targetHandle === c.targetHandle);
      }
      if (src.type === 'inwebhook' || src.type === 'webapp') {
        if (!String(c.sourceHandle).startsWith('out:')) return false;
        if (src.type === 'webapp' && p.edges.some((e) => e.source === c.source && e.sourceHandle === c.sourceHandle && (e.targetHandle === 'trigger' || String(e.targetHandle).startsWith('trigger-')))) return false; // already a button
        if (isSplitHandle(dst, c.targetHandle)) return !p.edges.some((e) => e.target === dst.id && e.targetHandle === c.targetHandle); // a Media Splitter timing: one feed per split
        if (isOptionHandle(c.targetHandle)) return (isTool(dst) || dst.type === 'start') && !!optionOf(dst.type, c.targetHandle) && !p.edges.some((e) => e.target === dst.id && e.targetHandle === c.targetHandle); // a tool option: one feed per option
        return c.targetHandle === 'input' && !!webhookFormats[dst.type] && (isAttachment(dst) || dst.type === 'pptx' || dst.type === 'pptemplate') && oneFeed;
      }
      if (src.type === 'vdesktop') return c.targetHandle === 'input' && oneFeed && ((c.sourceHandle === 'output' && dst.type === 'media') || (c.sourceHandle === 'actions' && dst.type === 'variable')); // recording -> a Media node, the action list -> a Variable
      if (TOOL_OUTPUTS[src.type]?.includes('variable')) return c.sourceHandle === 'output' && dst.type === 'variable' && c.targetHandle === 'input' && oneFeed; // Script Writer -> a Variable's input (its give port then feeds e.g. VoiceBox → Script)
      if (c.sourceHandle === 'transcript') return (src.type === 'fishclone' || src.type === 'actionsync') && dst.type === 'transcript' && c.targetHandle === 'input' && oneFeed; // the Transcript dot of the Fish Voice Clone / Action Sync -> a Transcript node
      if (src.type === 'actionsync') return c.sourceHandle === 'output' && dst.type === 'media' && c.targetHandle === 'input' && oneFeed; // Action Sync's media dot -> a Media node
      return c.sourceHandle === 'output' && c.targetHandle === 'input' && isAttachment(dst) && !!TOOL_OUTPUTS[src.type]?.includes(dst.type) && oneFeed; // ToolBox output port -> a sub-node's input port
    }
    if (src.type === 'mcptool' && c.sourceHandle) { // an MCP Tool's parameter ports and triggers
      if (String(c.sourceHandle).startsWith('out:')) {
        if (isSplitHandle(dst, c.targetHandle)) return !p.edges.some((e) => e.target === dst.id && e.targetHandle === c.targetHandle); // a Media Splitter timing (text): one feed per split
        if (isOptionHandle(c.targetHandle)) return (isTool(dst) || dst.type === 'start') && !!optionOf(dst.type, c.targetHandle) && !p.edges.some((e) => e.target === dst.id && e.targetHandle === c.targetHandle); // a tool option (type + Literal values come from it)
        const kind = webhookFormats[dst.type]?.kind; const otherFile = p.edges.some((e) => e.source === c.source && e.sourceHandle === c.sourceHandle && e.targetHandle === 'input'); // a file target: the parameter's ONLY target
        return c.targetHandle === 'input' && (isAttachment(dst) || dst.type === 'pptemplate') && (kind === 'text' || (kind === 'file' && !otherFile)) && !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input'); // Prompt / Context / Template text, or an existing file for Media / Assets / Background Track…
      }
      if (c.sourceHandle !== 'finish') return false; // no On Fail: a refused call answers the AI with the error
      const ok = dst.type === 'start' ? START_TRIGGERS.includes(c.targetHandle) : hasTriggerIn(dst) && (c.targetHandle === 'trigger' || (dst.type === 'chromakey' && c.targetHandle === 'trigger-render'));
      return ok && !p.edges.some((e) => e.source === c.source && e.sourceHandle === c.sourceHandle && e.target === c.target && e.targetHandle === c.targetHandle);
    }
    if (c.sourceHandle === 'give' && dst.type === 'previewscreen') return c.targetHandle === 'input' && !!previewSourceOf(src) && !p.edges.some((e) => e.target === dst.id && e.targetHandle === 'input'); // a Media node, or an Assets node holding a showable file: one feed
    if (c.sourceHandle === 'give') { // a sub-node's value -> an input port of an Outgoing Webhook (one feed per input; the type decides what can feed it)
      const list = dst.type === 'mediamerge' || dst.type === 'fishprofile' ? (dst.data?.inputs || []).map((i) => ({ ...i, type: 'file', only: ['media'] })) : dst.type === 'fishscript' ? [{ id: 'prompt', type: 'text', only: ['prompt', 'context'] }] : dst.type === 'outwebhook' ? dst.data?.inputs : dst.type === 'shellcmd' ? [{ id: 'cmd', type: 'text' }] : dst.type === 'base64enc' ? [{ id: 'src', type: 'file', only: ['media', 'assets', 'transcript', 'context'] }] : dst.type === 'mediainject' || dst.type === 'transmod' ? [{ id: 'transcript', type: 'file', only: ['transcript'] }] : dst.type === 'vdesktop' ? [{ id: 'transcript', type: 'file', only: ['transcript'] }, { id: 'wallpaper', type: 'file', only: ['assets'] }] : dst.type === 'wpm' ? [{ id: 'media', type: 'file', only: ['media'] }, { id: 'transcript', type: 'file', only: ['transcript'] }] : dst.type === 'actionsync' ? [{ id: 'recording', type: 'file', only: ['media'] }, { id: 'speech', type: 'file', only: ['media'] }, { id: 'transcript', type: 'file', only: ['transcript'] }] : dst.type === 'mediasplit' ? dst.data?.splits?.map((s) => ({ ...s, type: 'text' })) : null; // Media Splitter splits are text inputs
      const inp = list && String(c.targetHandle).startsWith('in:') ? list.find((i) => `in:${i.id}` === c.targetHandle) : null;
      return !!inp && (inp.only || (inp.type === 'file' ? ['media', 'transcript', 'assets'] : ['prompt', 'context', 'transcript'])).includes(src.type) && !p.edges.some((e) => e.target === dst.id && e.targetHandle === c.targetHandle);
    }
    if (isAttachment(src)) { // attachment → the "attach" dot of a legal parent, one parent per attachment
      if (!(isMain(dst) || isTool(dst)) || c.targetHandle !== 'attach' || !PARENTS[src.type].includes(parentType(dst))) return false;
      if (p.edges.some((e) => e.source === src.id && !e.sourceHandle)) return false;
      if (['media', 'transcript'].includes(src.type) && (isVideo(dst) || dst.type === 'transcribe' || dst.type === 'mediasplit' ) && attachmentsOf(p.nodes, p.edges, dst.id).some((a) => a.type === src.type)) return false; // ONE media / transcript per node
      return true; // several prompts (or any other attachment) per node are fine: each can be routed to different agents
    }
    if (!isMain(src) || !isMain(dst) || c.targetHandle === 'attach') return false;
    // timeline chain: one way in, one way out (attachment edges don't count)
    const chain = p.edges.filter((e) => !isTriggerSource(e) && isMain(p.nodes.find((n) => n.id === e.source)) && isMain(p.nodes.find((n) => n.id === e.target)));
    if (chain.some((e) => e.source === src.id || e.target === dst.id)) return false;
    if (dst.type === 'start' || src.type === 'finish') return false; // nothing before Start / after Finish
    return !(src.type === 'transition' && dst.type === 'transition');
  }, []);

  if (loadErr) return <div className="center"><div className="err">Could not load project: {loadErr}</div></div>;
  const panelHelpRef = usePanelHelp(`${tab}:${project?.nodes.find((n) => n.selected)?.id || ''}`); // before the early return: hooks must always run
  if (!project) return <div className="center"><div className="spinner late" /></div>; // spinner only appears if loading is slow (no flash on tab switch)
  const selected = project.nodes.find((n) => n.selected);
  const running = runs.some((r) => r.status === 'running' && r.kind !== 'delay'); // a waiting Delay is not "busy"
  // Render video: the one place the whole timeline is rendered to an MP4 (agents only update the live preview).
  const chainProblems = validateChain(project.nodes, project.edges);
  const fullRender = runs.find((r) => r.kind === 'render' && r.scope !== 'node');
  const rendering = fullRender?.status === 'running';
  // Render video opens the Render dialog (format, quality, size, engine, hardware); the run starts from there.
  const renderVideo = () => {
    if (chainProblems.length) { toast('Can’t render yet', chainProblems[0], 'error'); setTab('video'); return; }
    setRenderDlg({ mode: 'render' });
  };
  const startRender = async (params) => { await save(); openRun((await runsApi.start(project.id, { kind: 'render', ...params })).id); };
  const startExport = async (run, params) => { openRun((await runsApi.start(project.id, { kind: 'export', run: run.id, ...params })).id); };
  const focusNode = (id) => { selectNode(id); setTimeout(() => rf.fitView({ nodes: [{ id }], duration: 400, maxZoom: 1.1, padding: 0.8 }), 30); };
  const missingTerminal = !project.nodes.some((n) => n.type === 'start') || !project.nodes.some((n) => n.type === 'finish');

  // attachments hang below their parent, stacked top to bottom
  const freshName = (nodes, base) => { let i = 1; while (nodes.some((n) => n.type === 'mcptool' && n.data?.name === `${base}_${i}`)) i++; return `${base}_${i}`; };
  const attachTo = (p, parent, type, data = defaultNodeData[type]) => {
    if (type === 'mcptool') data = { ...data, name: freshName(p.nodes, 'tool') }; // every MCP Tool needs its own name
    const k = attachmentsOf(p.nodes, p.edges, parent.id).length; const id = `${parent.id}-${type}-${Date.now().toString(36)}`;
    return { ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), { id, type, selected: true, position: { x: parent.position.x, y: parent.position.y + 170 + k * 120 }, data: { ...data } }],
      edges: [...p.edges, { id: `e-${id}`, source: id, target: parent.id, targetHandle: 'attach' }] };
  };
  const addAttachment = (type, parentId) => {
    change((p) => { const parent = p.nodes.find((n) => n.id === parentId); return parent ? attachTo(p, parent, type) : p; }); setTab('node'); };
  // Variable / Context / Prompt node -> either of the other two (same place, same text). Wires that don't fit the new type are dropped: Context <-> Prompt keep their
  // attach wire (when the parent takes the new type), their input wire (when the source can feed it) and their give wires; everything else goes. A Variable made from an
  // attached node remembers its parent (forNode), and a Variable made by the Presentation Parser already knows its slide, so switching to Context / Prompt re-attaches it.
  const switchNode = (id, type) => {
    const TEXT = ['variable', 'context', 'prompt']; if (!TEXT.includes(type)) return;
    const plan = (p) => {
      const v = p.nodes.find((n) => n.id === id); if (!v || v.type === type || !TEXT.includes(v.type) || (v.type === 'variable' && v.data?.type === 'file')) return null;
      const fromVar = v.type === 'variable'; const toVar = type === 'variable'; const parent = fromVar ? p.nodes.find((n) => n.id === v.data?.forNode) : parentOf(p.nodes, p.edges, id);
      const text = String(fromVar ? v.data?.value ?? '' : v.data?.text ?? ''); const keep = v.data?.madeBy ? { madeBy: v.data.madeBy, batch: v.data.batch } : {};
      const lost = !fromVar && v.type === 'context' && (v.data?.images?.length || String(v.data?.urls || '').trim()) ? true : false;
      const data = toVar ? { ...defaultNodeData.variable, title: v.data?.label || v.data?.title || 'Variable', value: text, ...(parent ? { forNode: parent.id } : {}), ...keep }
        : type === 'context' ? { ...defaultNodeData.context, label: v.data?.title || v.data?.label || '', text, ...keep } : { ...defaultNodeData.prompt, text, ...keep };
      const par = !toVar && parent && PARENTS[type].includes(parentType(parent)) ? parent : null;
      const keepEdge = (e) => { if (e.source !== id && e.target !== id) return true; if (fromVar || toVar) return false;
        if (e.source === id) return e.sourceHandle === 'give' || (!e.sourceHandle && par && e.target === par.id); // attach edge (kept if the parent takes the new type) and give wires
        const src = p.nodes.find((n) => n.id === e.source); return e.targetHandle === 'input' && !!TOOL_OUTPUTS[src?.type]?.includes(type); };
      const attachEdge = par && !(!fromVar && p.edges.some((e) => e.source === id && !e.sourceHandle && e.target === par.id && keepEdge(e)));
      return { v, data, par, toVar, lost, keepEdge, attachEdge, dropped: p.edges.filter((e) => !keepEdge(e) && (e.source === id || e.target === id)).length };
    };
    const info = plan(project); if (!info) return;
    change((p) => { const r = plan(p); if (!r) return p;
      return { ...p, nodes: p.nodes.map((n) => (n.id === id ? { ...n, type, selected: true, data: r.data } : { ...n, selected: false })),
        edges: [...p.edges.filter(r.keepEdge), ...(r.attachEdge ? [{ id: `e-${id}`, source: id, target: r.par.id, targetHandle: 'attach' }] : [])] }; });
    const label = { variable: 'Variable', context: 'Context', prompt: 'Prompt' }[type];
    toast(`Now a ${label} node`, [info.toVar ? '' : info.par ? `Attached to ${info.par.data?.title || 'its video node'}.` : 'Drag it onto the attach dot of a video node to use it.', info.dropped ? `${info.dropped} wire${info.dropped === 1 ? '' : 's'} removed.` : '', info.lost ? 'Its images / links were dropped.' : ''].filter(Boolean).join(' '));
  };
  const actions = { addAttachment };
  const startRun = async (nodeId, spec) => { await save(); const r = await runsApi.start(project.id, spec); openRun(r.id); };
  const agentsCtx = { projectId: project.id, openId: agentsOpenId, setOpenId: setAgentsOpenId, reveal: (id) => focusNode(id), runs, startRun, openRun, openRunId: runId };
  // Removing a timeline node also removes the attachments hanging off it (and every edge touching a removed node).
  const removeWithAttachments = (p, ids) => {
    const gone = new Set(ids.filter((id) => !isTerminal(p.nodes.find((n) => n.id === id)))); // never Start / Finish
    for (const n of p.nodes) if (gone.has(n.id) && (isMain(n) || isTool(n))) attachmentsOf(p.nodes, p.edges, n.id).forEach((a) => gone.add(a.id));
    return { ...p, nodes: p.nodes.filter((n) => !gone.has(n.id)), edges: p.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target)) };
  };
  // Add a saved SceneClaw clip after the selected node: a normal node that already has its scene and is locked out of the agents.
  const addClip = async (c, at) => { const sel = at?.hit ? project.nodes.find((n) => n.id === at.hit) || selected : selected;
    setClipPicker(false);
    const id = `n${Date.now().toString(36)}`; const after = sel && (isAttachment(sel) ? parentOf(project.nodes, project.edges, sel.id) : sel);
    const data = c.type === 'transition' ? { ...defaultNodeData.transition, title: c.name, titleAuto: false, style: 'custom', durationSec: c.durationSec, clipId: c.id, clipName: c.name } : { ...defaultNodeData.video, title: c.name, clipId: c.id, clipName: c.name, clipDuration: c.durationSec, ...(c.engine === 'hyperframes' ? { engine: 'hyperframes' } : {}) };
    try { await api.useClip(project.id, id, c.id); } catch (e) { toast('Could not add the clip', e.message, 'error'); return; }
    change((p) => spliceIn(p, after?.id, [{ id, type: c.type === 'transition' ? 'transition' : 'video', selected: true, data }]));
    setTab('node'); toast('Clip added', `${c.name} — it renders with “Render video”.`);
  };
  // A saved (Global) template becomes a real Template node holding a copy of its code: attached to the selected node when that is legal, else free.
  const addSavedTemplate = async (c, at) => { const sel = at?.hit ? project.nodes.find((n) => n.id === at.hit) || selected : selected;
    setTplPicker(false);
    let code; try { code = (await api.clipScene(c.id)).code; } catch (e) { toast('Could not load the template', e.message, 'error'); return; }
    const data = { ...defaultNodeData.template, mode: 'code', use: 'as-is', code, durationSec: c.durationSec, static: !!c.static, name: c.name };
    const parent = sel && (isAttachment(sel) ? parentOf(project.nodes, project.edges, sel.id) : sel);
    if (parent && (isMain(parent) || isTool(parent)) && PARENTS.template.includes(parentType(parent))) change((p) => attachTo(p, p.nodes.find((n) => n.id === parent.id), 'template', data));
    else { const id = `n${Date.now().toString(36)}`; const pos = (at?.pos ?? rf.screenToFlowPosition({ x: window.innerWidth * 0.3, y: window.innerHeight * 0.55 }));
      change((p) => ({ ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), { id, type: 'template', selected: true, position: pos, data }] })); }
    setTab('node'); toast('Template added', `${c.name} — a Template node with its own copy of the code.`);
  };
  // A saved node preset (Global) becomes a real node with its settings. References to files this project does not have are cleared and reported.
  const addPreset = async (pr, at) => { const sel = at?.hit ? project.nodes.find((n) => n.id === at.hit) || selected : selected;
    setPresetPicker(false);
    let r; try { r = await api.resolvePreset(project.id, pr.id); } catch (e) { toast('Could not add the preset', e.message, 'error'); return; }
    if (r.type === 'group') { // several nodes at once: fresh ids, the wires between them rebuilt, dropped where asked (or in view), NOT spliced into the timeline
      const t = Date.now().toString(36); const map = new Map(); const have = (type) => project.nodes.some((n) => n.type === type);
      const skip = (n) => (n.type === 'startup' && have('startup')) || (n.type === 'mcpserver' && have('mcpserver')); // a project has one Startup Trigger / one MCP Server
      const ns = (r.data.nodes || []).filter((n) => !skip(n)); ns.forEach((n, i) => map.set(n.id, `g${t}${i}`));
      const c = at?.pos ?? rf.screenToFlowPosition({ x: window.innerWidth * 0.3, y: window.innerHeight * 0.3 });
      const nodes = ns.map((n) => ({ id: map.get(n.id), type: n.type, selected: true, position: { x: c.x + (n.position?.x || 0), y: c.y + (n.position?.y || 0) }, data: { ...(defaultNodeData[n.type] || {}), ...n.data } }));
      const edges = (r.data.edges || []).filter((e) => map.has(e.source) && map.has(e.target)).map((e, i) => ({ id: `ge${t}${i}`, source: map.get(e.source), target: map.get(e.target), ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}), ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}) }));
      change((p) => { const names = new Set(p.nodes.filter((n) => n.type === 'mcptool').map((n) => n.data?.name)); const fixed = nodes.map((n) => { if (n.type !== 'mcptool' || !names.has(n.data?.name)) { if (n.type === 'mcptool') names.add(n.data?.name); return n; } const nm = freshName([...p.nodes, ...nodes.filter((x) => x.type === 'mcptool' && x !== n)], 'tool'); names.add(nm); return { ...n, data: { ...n.data, name: nm } }; }); return { ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), ...fixed], edges: [...p.edges, ...edges] }; });
      setTab('node'); toast('Node group added', `${r.name} · ${nodes.length} node${nodes.length === 1 ? '' : 's'}${ns.length < (r.data.nodes || []).length ? ` (${(r.data.nodes || []).length - ns.length} skipped: a project has only one)` : ''}${r.missing.length ? ` — ${r.missing.length} file${r.missing.length === 1 ? '' : 's'} to add` : ''}`);
      if (r.missing.length) setPresetMissing({ name: r.name, missing: r.missing });
      return;
    }
    const type = r.type; const data = { ...(defaultNodeData[type] || {}), ...r.data }; const id = `n${Date.now().toString(36)}`;
    const parent = sel && (isAttachment(sel) ? parentOf(project.nodes, project.edges, sel.id) : sel);
    const free = (fy) => { const c = (at?.pos ?? rf.screenToFlowPosition({ x: window.innerWidth * 0.3, y: window.innerHeight * fy })); change((p) => ({ ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), { id, type, selected: true, position: c, data: type === 'mcptool' && p.nodes.some((n) => n.type === 'mcptool' && n.data?.name === data.name) ? { ...data, name: freshName(p.nodes, 'tool') } : data }] })); };
    if (isTool({ type })) free(0.3);
    else if (isAttachment({ type })) { if (parent && (isMain(parent) || isTool(parent)) && PARENTS[type]?.includes(parentType(parent))) change((p) => attachTo(p, p.nodes.find((n) => n.id === parent.id), type, data)); else free(0.55); }
    else change((p) => spliceIn(p, parent?.id, [{ id, type, selected: true, data }]));
    setTab('node'); toast('Preset added', `${r.name}${r.missing.length ? ` — ${r.missing.length} file${r.missing.length === 1 ? '' : 's'} to add` : ''}`);
    if (r.missing.length) setPresetMissing({ name: r.name, missing: r.missing });
  };
  // a node dragged out of the "+ Nodes" drawer: dropped where the mouse is (tool nodes, saved nodes), or onto the node under it (sub-nodes attach to it, timeline nodes go after it)
  const onNodeDrop = (e) => {
    const d = getDrag(); if (!d) return; e.preventDefault(); setDrag(null);
    const hit = e.target.closest?.('.react-flow__node')?.dataset.id;
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    d.run({ pos: { x: p.x - 115, y: p.y - 30 }, hit });
  };
  const addNode = (type, at) => { const sel = at?.hit ? project.nodes.find((n) => n.id === at.hit) || selected : selected;
    if (type === 'clip') return setClipPicker(true);
    if (type === 'savedtemplate') return setTplPicker(true);
    if (type === 'preset') return setPresetPicker(true);
    if (type === 'truevalue' || type === 'falsevalue') { // True / False: a boolean Variable node (same ports, same behaviour), small and green / red
      const on = type === 'truevalue'; const id = `n${Date.now().toString(36)}`; const c = (at?.pos ?? rf.screenToFlowPosition({ x: window.innerWidth * 0.3, y: window.innerHeight * 0.3 }));
      change((p) => ({ ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), { id, type: 'variable', selected: true, position: c, data: { ...defaultNodeData.variable, title: on ? 'True' : 'False', type: 'boolean', value: on, preset: on ? 'true' : 'false' } }] }));
      setTab('node'); return;
    }
    if (type === 'startup') { const ex = project.nodes.find((n) => n.type === 'startup'); if (ex) { selectNode(ex.id); toast('Only one Startup Trigger', 'A project has a single Startup Trigger: it is selected now.', 'info'); return; } }
    if (isTool({ type })) { // ToolBox nodes sit free on the canvas, outside the Start → Finish chain
      const id = `n${Date.now().toString(36)}`; const c = (at?.pos ?? rf.screenToFlowPosition({ x: window.innerWidth * 0.3, y: window.innerHeight * 0.3 }));
      change((p) => ({ ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), { id, type, selected: true, position: c, data: { ...defaultNodeData[type] } }] }));
      setTab('node'); return;
    }
    if (isAttachment({ type })) {
      // attach to the selected node (or to the parent of the selected attachment) when that is legal; otherwise place it free
      const parent = sel && (isAttachment(sel) ? parentOf(project.nodes, project.edges, sel.id) : sel);
      if (parent && (isMain(parent) || isTool(parent)) && PARENTS[type].includes(parentType(parent))) return addAttachment(type, parent.id);
      const id = `n${Date.now().toString(36)}`; const c = (at?.pos ?? rf.screenToFlowPosition({ x: window.innerWidth * 0.3, y: window.innerHeight * 0.55 }));
      change((p) => ({ ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), { id, type, selected: true, position: c, data: { ...defaultNodeData[type], ...(type === 'mcptool' ? { name: freshName(p.nodes, 'tool') } : {}) } }] })); // every MCP Tool needs its own name
      setTab('node'); return;
    }
    const id = `n${Date.now().toString(36)}`;
    const after = sel && (isAttachment(sel) ? parentOf(project.nodes, project.edges, sel.id) : sel); // insert after the main node
    const engine = type === 'manim' || type === 'three' || type === 'hyperframes' ? type : null; // a Manim / ThreeD / Hyperframe node is a video node animated by that engine
    change((p) => spliceIn(p, after?.id, [{ id, type: engine ? 'video' : type, selected: true, data: engine ? { ...defaultNodeData.video, title: engine === 'three' ? 'ThreeD Video Node' : engine === 'hyperframes' ? 'Hyperframe Video Node' : 'Manim Node', engine } : { ...defaultNodeData[type] } }]));
    setTab('node');
  };
  // Results of tool nodes (delivery into wired sub-nodes, triggers) are handled by the backend flow engine (backend/src/lib/engine.js).
  const deleteNode = (id) => { change((p) => removeWithAttachments(p, [id])); };
  // Add the missing Start / Finish around the existing chain (also fixes older projects).
  const addTerminals = () => change((p) => {
    let { nodes, edges } = p; const real = orderNodes(nodes, edges).filter((n) => !isTerminal(n)); const chain = mainEdges(nodes, edges); // sub-node / trigger wires don't count
    const head = real.find((n) => !chain.some((e) => e.target === n.id)); const tail = [...real].reverse().find((n) => !chain.some((e) => e.source === n.id));
    const xs = real.map((n) => n.position.x); const y = real[0]?.position.y ?? 0;
    if (!nodes.some((n) => n.type === 'start')) {
      nodes = [...nodes, { id: 'start', type: 'start', position: { x: (xs.length ? Math.min(...xs) : 0) - 300, y }, data: { title: 'Start' } }];
      if (head) edges = addEdge({ source: 'start', target: head.id, animated: true }, edges);
    }
    if (!nodes.some((n) => n.type === 'finish')) {
      nodes = [...nodes, { id: 'finish', type: 'finish', position: { x: (xs.length ? Math.max(...xs) : 0) + 300, y }, data: { title: 'Finish' } }];
      if (tail) edges = addEdge({ source: tail.id, target: 'finish', animated: true }, edges);
      else if (!head) edges = addEdge({ source: 'start', target: 'finish', animated: true }, edges);
    }
    return { ...p, nodes, edges };
  });
  const updateSettings = (patch) => change((p) => ({ ...p, settings: { ...(p.settings || {}), ...patch } }));
  // Floating Object dragged / resized in a preview: srcId = the node that carries it (its own position), null = the video-wide one.
  // "Apply attributes to floating objects in other nodes": targets from floatingObjects(); attrs = { x, y, w, shape?, radius? }.
  // A video target (its Media / Video node) gets shape, corners, size and position as its own; an asset target gets size and position.
  const applyFloat = (targets, attrs) => change((p) => {
    const box = { x: attrs.x, y: attrs.y, w: attrs.w }; const vid = { ...box, ...(attrs.shape ? { shape: attrs.shape } : {}), ...('radius' in attrs ? { radius: attrs.radius } : {}) };
    return { ...p, nodes: p.nodes.map((n) => {
      const v = targets.some((t) => t.kind === 'video' && t.src === n.id); const as = targets.filter((t) => t.kind === 'asset' && t.node === n.id);
      if (!v && !as.length) return n; let d = n.data;
      if (v) { const { radius, ...rest } = d.floating || {}; d = { ...d, floating: { ...(attrs.shape && !('radius' in attrs) ? rest : { ...rest, ...(radius !== undefined ? { radius } : {}) }), ...vid } }; } // exact copy: no radius on the source = none on the target
      if (as.length) d = { ...d, floatAssets: { ...(d.floatAssets || {}), ...Object.fromEntries(as.map((t) => [t.asset, { ...(d.floatAssets?.[t.asset] || {}), ...box }])) } };
      return { ...n, data: d };
    }) };
  });
  // t = { kind: 'video' | 'asset', src: node id, asset?: file, own }: own = that node's position, else the video-wide one.
  const setFloating = (t, box) => change((p) => {
    const onNode = (key, fn) => ({ ...p, nodes: p.nodes.map((n) => (n.id === t.src ? { ...n, data: { ...n.data, [key]: fn(n.data[key] || {}) } } : n)) });
    const onSettings = (key, fn) => ({ ...p, settings: { ...(p.settings || {}), [key]: fn(p.settings?.[key] || {}) } });
    if (t.kind === 'asset') { const put = (m) => ({ ...m, [t.asset]: { ...(m[t.asset] || {}), ...box } }); return t.own ? onNode('floatAssets', put) : onSettings('floatAssets', put); }
    const merge = (m) => ({ ...m, ...box }); return t.own ? onNode('floating', merge) : onSettings('floating', merge);
  });
  // Add a chain of video nodes (from a split / transcript selection) after the last node of the timeline.
  const appendNodes = (segments, { videoFile, transcriptFile }) => {
    const t = Date.now().toString(36);
    change((p) => {
      const lastReal = timelineChain(p.nodes, p.edges).filter((n) => !isTerminal(n) && n.type !== 'transition').at(-1); // on the Start → Finish chain, never a loose node
      return spliceIn(p, lastReal?.id, segments.map((s, i) => ({ id: `n${t}${i}`, type: 'video', selected: i === 0,
        data: { ...defaultNodeData.video, title: s.title || `Part ${i + 1}`, videoFile, transcriptFile, in: s.in, out: s.out } })));
    });
    setTimeout(() => rf.fitView({ duration: 400, maxZoom: 1 }), 50);
    setTab('node');
  };
  // Presentation Parser ToolBox node → a chain of Video nodes beside it (each linked to the next, NOT to Start/Finish), every one with an Examples sub-node
  // (the slide picture) and a Variable node (the speaker notes; the on-slide text when a slide has no notes) below it. Node length = narration length.
  // A second run goes in a new row below the first one. Nodes are tagged madeBy so the timeline checks leave them alone until they are connected.
  // Template Generator finished: its scene becomes a Template node (code inside) beside the generator, not yet attached to anything.
  const addTemplateNode = async () => { /* the engine adds / replaces the Template node when the generator run finishes */ };
  const addSlideChain = (toolId, slides) => {
    const t = Date.now().toString(36); const ids = slides.map((_, i) => `${toolId}-s${t}${i}`);
    change((p) => {
      const tool = p.nodes.find((n) => n.id === toolId); if (!tool) return p;
      const row = new Set(p.nodes.filter((n) => n.data?.madeBy === toolId && n.type === 'video').map((n) => n.data.batch)).size; // earlier runs above
      const y = tool.position.y + 160 + row * 460;
      let nodes = p.nodes.map((n) => ({ ...n, selected: false })); let edges = p.edges;
      slides.forEach((s, i) => {
        const x = tool.position.x + 600 * i; // a Transition node sits in the slot between two slides
        nodes.push({ id: ids[i], type: 'video', selected: false, position: { x, y }, data: { ...defaultNodeData.video, title: `${s.index}. ${s.title || `Slide ${s.index}`}`, durationSec: s.metrics.suggestedSec, madeBy: toolId, batch: t, slide: { index: s.index, ...s.metrics } } });
        if (i) { const tid = `${ids[i]}-t`; // Transition node between slide i-1 and slide i
          nodes.push({ id: tid, type: 'transition', selected: false, position: { x: x - 300, y }, data: { ...defaultNodeData.transition, madeBy: toolId, batch: t } });
          edges = [...edges, { id: `e-${ids[i - 1]}-${tid}`, source: ids[i - 1], target: tid, animated: true }, { id: `e-${tid}-${ids[i]}`, source: tid, target: ids[i], animated: true }]; }
        const exId = `${ids[i]}-examples`; nodes.push({ id: exId, type: 'examples', selected: false, position: { x, y: y + 170 }, data: { ...defaultNodeData.examples, files: [s.image] } });
        edges = [...edges, { id: `e-${exId}`, source: exId, target: ids[i], targetHandle: 'attach' }];
        const text = s.notes || s.text; // the speaker notes (the on-slide text when there are none) go in a Variable node beside the slide, not wired to anything; forNode lets "Switch to context / prompt node" attach it back to its slide
        if (text) nodes.push({ id: `${ids[i]}-variable`, type: 'variable', selected: false, position: { x, y: y + 290 }, data: { ...defaultNodeData.variable, title: s.notes ? `Slide ${s.index} notes` : `Slide ${s.index} text`, type: 'text', value: text, madeBy: toolId, batch: t, forNode: ids[i] } });
      });
      return { ...p, nodes, edges };
    });
    setTimeout(() => rf.fitView({ duration: 400, maxZoom: 0.9 }), 50);
    toast('Presentation parsed', `${slides.length} video nodes with transitions beside the Presentation Parser node. Connect them into Start → Finish when you are ready.`);
  };
  // "Split the rest": setting/dragging OUT on a video node fills the next video node with [out → end of video]
  // (rules in lib/chain.js). The note is shown as a toast once the new state is rendered.
  const update = (patch, opts) => {
    const id = selected?.id; if (!id) return;
    change((p) => {
      const oldOut = p.nodes.find((n) => n.id === id)?.data.out;
      let next = { ...p, nodes: p.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)) };
      if (opts?.rest) { // Transcript node: what is left of it becomes new Transcript node(s) (same file, own IN/OUT); earlier unwired ones are replaced
        const src = next.nodes.find((n) => n.id === id); const wired = new Set(next.edges.flatMap((e) => [e.source, e.target]));
        const old = next.nodes.filter((n) => n.data?.restOf === id && !wired.has(n.id)).map((n) => n.id);
        const taken = next.nodes.filter((n) => !old.includes(n.id)).map((n) => n.position); const made = [];
        opts.rest.forEach((d, i) => { // first free spot to the right of the node (never on top of another node)
          let pos = { x: src.position.x + 340, y: src.position.y }; while (taken.some((t) => Math.abs(t.x - pos.x) < 300 && Math.abs(t.y - pos.y) < 130)) pos = { ...pos, y: pos.y + 140 };
          taken.push(pos); made.push({ id: `n${Date.now().toString(36)}${i}`, type: 'transcript', selected: false, position: pos, data: { ...d, restOf: id } });
        });
        next = { ...next, nodes: [...next.nodes.filter((n) => !old.includes(n.id)), ...made] };
        if (made.length) splitNote.current = { kind: 'ok', title: `Rest of the transcript added as ${made.length} new node${made.length === 1 ? '' : 's'}`, body: made.map((m) => `${m.data.in.toFixed(1)}s → ${m.data.out.toFixed(1)}s`).join(' · ') };
      }
      if (!('out' in patch)) return next;
      const r = continueRest(next, id, oldOut, defaultNodeData.video); // one atomic edit → one undo step
      if (r.note) splitNote.current = r.note;
      return r.project;
    });
  };
  const selectNode = (id) => { change((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, selected: n.id === id })) }), false); setTab('node'); };
  const previewKey = `${saveCount}|${runs.filter((r) => r.kind === 'agent' && r.status === 'done').length}|${runs.filter((r) => r.status === 'done').length}`;
  const saveLabel = { saved: 'All changes saved', pending: 'Unsaved changes…', saving: 'Saving…', error: 'Save failed — retrying on next edit' }[saveState];

  const menuActions = [
    { id: 'render', icon: 'play', short: rendering ? `${Math.round((fullRender.progress || 0) * 100)}%` : 'Render', label: rendering ? `Rendering… ${Math.round((fullRender.progress || 0) * 100)}%` : 'Render video…', hint: chainProblems.length ? `Can't render yet: ${chainProblems[0]}` : 'Choose format, quality and size, then render the whole timeline', kw: 'render export mp4 webm gif hevc quality file size generate video', disabled: rendering, run: renderVideo },
    { id: 'terminal', icon: '>_', mono: true, short: 'Terminal', label: 'Terminal', hint: termOpen && runId ? 'Hide the run output' : 'Show the run output (Ctrl+`)', kw: 'terminal logs output console runs', run: () => { if (!runId && runs[0]) setRunId(runs[0].id); setTermOpen((o) => !o); } },
    { id: 'undo', icon: '↶', short: 'Undo', label: 'Undo', hint: 'Ctrl+Z', kw: 'undo back', disabled: !history.canUndo, run: () => applyHistory('undo') },
    { id: 'redo', icon: '↷', short: 'Redo', label: 'Redo', hint: 'Ctrl+Shift+Z', kw: 'redo forward', disabled: !history.canRedo, run: () => applyHistory('redo') },
    { id: 'terminals', icon: 'play', short: 'Start/Finish', label: 'Add Start & Finish', hint: 'Wrap the current chain with Start and Finish', kw: 'start finish terminal fix', hidden: !missingTerminal, run: addTerminals },
  ];

  return (<div className="layout">
    <div className={`canvas${rrPick ? ' rr-picking' : ''}`} onDragOver={(e) => { if (e.dataTransfer.types.includes(NODE_DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={onNodeDrop} style={{ '--dock': termOpen && runId ? `${termH}px` : '0px' }}>
      <div className="fab-wrap">
        <AddMenu onAdd={addNode} onAnnotate={setPaintTool} onAddPreset={addPreset} onAddClip={addClip} onAddTemplate={addSavedTemplate} onManagePresets={() => setPresetPicker(true)} onSharePreset={(p) => setShareSaved(p)} selectedLabel={selected ? nodeTitle(selected) : ''} nodes={project.nodes} onFocus={focusNode} />
        <FilesMenu open={filesOpen} setOpen={setFilesOpen} projectId={project.id} runs={runs} openRun={openRun} appendNodes={appendNodes} onAddClip={addClip} onAddPreset={addPreset} onRenamed={(plan) => change((p) => ({ ...p, nodes: renameRefs(p.nodes, plan) }))} nodes={project.nodes} onMoved={(m) => change((p) => ({ ...p, nodes: moveRefs(p.nodes, m.from, m.to, m.name) }))} onRelocated={(moved) => change((p) => ({ ...p, nodes: relocateRefs(p.nodes, moved) }))} />
        {(rendering || saveState !== 'saved') && <span className={`fab-status small save-${saveState}`}>{rendering ? `Rendering… ${Math.round((fullRender.progress || 0) * 100)}%` : saveLabel}</span>}
      </div>
      {toolSlot && createPortal(<div className="hdr-tools">
        {menuActions.filter((a) => !a.hidden && a.id !== 'render').map((a) => (<button key={a.id} className={`tb-btn ${a.id}`} disabled={a.disabled} title={`${a.label}${a.hint ? ` — ${a.hint}` : ''}`} onClick={a.run}><span className={a.mono ? 'mono' : ''}><Icon name={a.icon} /></span>{a.id === 'undo' || a.id === 'redo' ? null : <span className="tb-lbl">{a.short}</span>}</button>))}
        {(() => { const a = menuActions.find((x) => x.id === 'render'); return <button className="primary tb-render" disabled={a.disabled} title={`${a.label} — ${a.hint}`} onClick={a.run}>{a.icon && <Icon name={a.icon} />} {a.short}</button>; })()}
        <button className={`tb-btn aside-toggle ${asideMode === 'shown' ? 'on' : ''}`} title={asideMode === 'shown' ? 'Panel always shown — click to auto-hide it (it then opens when you click a node and closes when you click the empty canvas)' : 'Panel auto-hides — click to keep it always shown'} aria-pressed={asideMode === 'shown'} onClick={toggleAside}><span><Icon name="sidebar" /></span><span className="tb-lbl">Panel</span></button>
        <button className={`tb-btn settings ${tab === 'settings' ? 'on' : ''}`} title="Project settings" aria-pressed={tab === 'settings'} onClick={() => setTab(tab === 'settings' ? 'video' : 'settings')}><span><Icon name="settings" /></span><span className="tb-lbl">Settings</span></button>
      </div>, toolSlot)}
      {backendDown && <div className="banner">Backend unreachable — start it with <code>cd backend &amp;&amp; npm start</code>. Retrying…</div>}
      {!project.nodes.some((n) => !isTerminal(n)) && <div className="empty-hint">
        <b>Build your video as a chain of nodes</b>
        <ol><li>Upload a video or audio file in the <a onClick={() => setFilesOpen(true)}><b>+ Files</b></a> button (bottom left)</li><li>Click <b>+ Video node</b>, pick the video and mark a window</li><li>Add more nodes (and transitions) — they are inserted after the selected node, between Start and Finish</li><li>Press <b>Generate video</b></li></ol>
      </div>}
      <PreviewCtx.Provider value={{ projectId: project.id, previewKey }}><NodeActions.Provider value={actions}><AgentsCtx.Provider value={agentsCtx}><RerouteCtx.Provider value={rrView}><ReactFlow connectionRadius={48} nodes={liveView} edges={liveEdges} edgeTypes={EDGE_TYPES} nodeTypes={nodeTypes} fitView fitViewOptions={{ maxZoom: 1 }} deleteKeyCode={['Backspace', 'Delete']} proOptions={{ hideAttribution: true }}
        isValidConnection={isValidConnection}
        onConnectStart={() => document.body.classList.add('rf-connecting')} onConnectEnd={() => document.body.classList.remove('rf-connecting')}
        onNodeClick={() => { setTab('node'); setCtxMenu(null); }} onPaneClick={() => { setAsidePeek(false); setCtxMenu(null); setRrSel(null); setRrPick(false); }} onEdgeClick={(ev, edge) => { if (rrPick && rrSel) { ev.stopPropagation(); change((p) => ({ ...p, edges: toggleVia(p.edges, edge.id, rrSel) })); } }}
        onNodeContextMenu={(e, n) => { e.preventDefault(); if (!(project.nodes.filter((x) => x.selected).length > 1 && project.nodes.find((x) => x.id === n.id)?.selected)) selectNode(n.id); /* right-click inside a multi-selection keeps it */ setCtxMenu({ x: e.clientX, y: e.clientY, id: n.id }); }} onPaneContextMenu={(e) => { e.preventDefault(); setCtxMenu(null); }} onMoveStart={() => setCtxMenu(null)}
        onNodesChange={(cs) => { const c = cs.toArray(); change((p) => { const removed = c.filter((x) => x.type === 'remove').map((x) => x.id); const q = removed.length ? removeWithAttachments(p, removed) : p; return { ...q, nodes: new NodeChangeset(c.filter((x) => x.type !== 'remove')).applyTo(q.nodes) }; }, c.some((x) => !VIEW_ONLY.has(x.type))); }}
        onEdgesChange={(cs) => { const c = cs.toArray(); change((p) => ({ ...p, edges: new EdgeChangeset(c).applyTo(p.edges) }), c.some((x) => x.type !== 'select')); }}
        onConnect={(c) => change((p) => retypeVariable({ ...p, edges: addEdge({ ...c, animated: !c.targetHandle }, p.edges) }, c))}>
        <Background gap={24} /><Controls /><MiniMap pannable zoomable />
        <Reroutes project={project} view={rrView} change={change} snapshot={() => history.record({ nodes: project.nodes, edges: project.edges, annotations: project.annotations, reroutes: project.reroutes })} sel={rrSel} setSel={setRrSel} pick={rrPick} setPick={setRrPick} titleOf={titleOf} />
        <Annotations onPlaceReroute={placeReroute} tool={paintTool} setTool={setPaintTool} items={project.annotations || []} onChange={(annotations) => change((p) => ({ ...p, annotations }))} onSelectShape={() => change((p) => ({ ...p, nodes: p.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)) }), false)} />
      </ReactFlow></RerouteCtx.Provider></AgentsCtx.Provider></NodeActions.Provider></PreviewCtx.Provider>
      {runId && termOpen && <RunDrawer project={project} runId={runId} onHide={() => setTermOpen(false)} height={termH} setHeight={setTermH} />}
    </div>
    <aside style={{ width: asideW, display: asideVisible ? undefined : 'none' }}><div className="aside-resize" onPointerDown={startAsideResize} title="Drag to resize" /><AgentsCtx.Provider value={agentsCtx}><FloatEditCtx.Provider value={{ previewKey, setFloating, applyFloat, project }}>
      <nav className="tabs">
        {[['video', `Video${running ? ' ●' : ''}`], ['node', selected ? `Node · ${nodeTitle(selected)}` : 'Node']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </nav>
      <div className="aside-body" ref={panelHelpRef}>
        {tab === 'video' && <VideoPanel {...{ project, runs, save, selectNode, previewKey, updateSettings, appendNodes, setFloating }} onExport={(run) => setRenderDlg({ mode: 'export', run })} openRun={openRun} openRunId={runId} />}
        {tab === 'node' && <NodePanel key={selected?.id || 'none'} {...{ project, node: selected, update, runs, previews, save, previewKey, selectNode, addAttachment, deleteNode, addSlideChain, addTemplateNode, setFloating, switchNode }} openRun={openRun} openRunId={runId} />}
      </div>
    </FloatEditCtx.Provider></AgentsCtx.Provider></aside>
    {tab === 'settings' && <SettingsPanel project={project} updateSettings={updateSettings} onClose={() => setTabRaw('video')} />}
    {renderDlg && <RenderDialog project={project} mode={renderDlg.mode} sourceRun={renderDlg.run} updateSettings={updateSettings} onClose={() => setRenderDlg(null)} onStart={(params) => (renderDlg.mode === 'export' ? startExport(renderDlg.run, params) : startRender(params))} />}
    {tplPicker && <Modal title="Add a saved template" onClose={() => setTplPicker(false)}><div className="muted small" style={{ marginBottom: 8 }}>Templates saved to Global. The Template node gets its own copy of the code.</div><ClipsList kind="templates" onPick={addSavedTemplate} /></Modal>}
    {ctxMenu && (() => { const n = project.nodes.find((x) => x.id === ctxMenu.id); if (!n) return null; const can = canSavePreset(n); const term = n.type === 'start' || n.type === 'finish'; const grp = n.selected ? selectedGroup(project) : null; // right-click inside a selection of 2+ nodes = the whole group
      return <NodeContextMenu x={ctxMenu.x} y={ctxMenu.y} title={grp ? `${grp.nodes.length} selected nodes` : nodeTitle(n)} onClose={() => setCtxMenu(null)} items={grp ? [
        { icon: 'archive', label: `Save ${grp.nodes.length} nodes to Global`, hint: 'The nodes and the wires between them, for any project', onClick: () => saveGroupPreset(project, grp) },
        { icon: 'upload', label: `Share ${grp.nodes.length} nodes as file…`, hint: '.json, or .zip with their files', onClick: () => setShareGroup(grp) },
      ] : [
        { icon: 'archive', label: 'Save to Global', hint: can ? 'Keep this node’s settings for any project' : 'This node can’t be saved', disabled: !can, onClick: () => saveNodePreset(project, n) },
        { icon: 'upload', label: 'Share as file…', hint: can ? '.json, or .zip with its files' : '', disabled: !can, onClick: () => setShareNode(n) },
        ...(term ? [] : [{ sep: true }, { icon: 'trash', label: 'Delete node', danger: true, onClick: () => deleteNode(n.id) }]),
      ]} />; })()}
    {shareSaved && <SharePresetDialog projectId={project.id} source={{ presetId: shareSaved.id }} title={shareSaved.name} onClose={() => setShareSaved(null)} />}
    {shareGroup && <SharePresetDialog projectId={project.id} source={{ group: shareGroup, name: `Group of ${shareGroup.nodes.length} nodes` }} title={`${shareGroup.nodes.length} nodes`} onClose={() => setShareGroup(null)} />}
    {shareNode && <SharePresetDialog projectId={project.id} source={{ node: { type: shareNode.type, data: shareNode.data }, name: nodeTitle(shareNode) }} title={nodeTitle(shareNode)} onClose={() => setShareNode(null)} />}
    {presetPicker && <PresetPicker projectId={project.id} onAdd={addPreset} onAddClip={(c) => { setPresetPicker(false); addClip(c); }} onAddTemplate={(c) => { setPresetPicker(false); addSavedTemplate(c); }} onClose={() => setPresetPicker(false)} />}
    {presetMissing && <MissingFilesDialog info={presetMissing} onOpenFiles={() => { setPresetMissing(null); setFilesOpen(true); }} onClose={() => setPresetMissing(null)} />}
    {clipPicker && <Modal title="Add a SceneClaw clip" onClose={() => setClipPicker(false)}><div className="muted small" style={{ marginBottom: 8 }}>Saved scenes from Global. They never run agents and render only with “Render video”.</div><ClipsList onPick={addClip} /></Modal>}
  </div>);
}

function NewProject({ onCreated }) {
  const [open, setOpen] = useState(false); const [name, setName] = useState(''); const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    try { const p = await api.createProject(name.trim()); setOpen(false); setName(''); onCreated(p); } catch (x) { setErr(x.message); }
  };
  if (!open) return <button onClick={() => setOpen(true)}>+ New project</button>;
  return (<form className="row" onSubmit={submit}>
    <input autoFocus placeholder="Project name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} />
    <button className="primary" disabled={!name.trim()}>Create</button><button type="button" className="ghost" onClick={() => setOpen(false)}>Cancel</button>
    {err && <span className="err">{err}</span>}
  </form>);
}

export default function App() {
  const [projects, setProjects] = useState(null); const [id, setId] = useState(new URLSearchParams(location.search).get('project')); // no link = the Home page (the address bar keeps ?project= while a project is open, so a reload stays in it)
  const [about, setAbout] = useState(false);
  const [toolSlot, setToolSlot] = useState(null); const [gdata, setGdata] = useState(null); const [group, setGroupState] = useState(localStorage.getItem('sf.group') || NONE);
  const setGroup = (g) => { setGroupState(g); try { localStorage.setItem('sf.group', g); } catch { /* ignore */ } };
  const loadProjects = () => api.projects().then(setProjects).catch(() => setProjects([]));
  const loadGroups = () => api.groups().then(setGdata).catch(() => setGdata({ groups: [], ungrouped: [] }));
  const load = () => Promise.all([loadProjects(), loadGroups()]);
  useEffect(() => { load(); }, []);
  useEffect(() => { if (id) { localStorage.setItem('sf.project', id); pushRecent(id); } else localStorage.removeItem('sf.project'); }, [id]); // the last opened projects feed Home's "Jump back in"
  // the address bar always shows ?project=<id>, so it is itself a link to the open project (lib/links.js projectLink)
  useEffect(() => { try { const u = new URL(location.href); if (id) u.searchParams.set('project', id); else u.searchParams.delete('project'); if (u.href !== location.href) history.replaceState(history.state, '', u); } catch { /* ignore */ } }, [id]);
  const linked = useRef(new URLSearchParams(location.search).get('project')); // a project opened from a link
  // opening a project (URL, tab, duplicate) shows the group it belongs to
  useEffect(() => { if (!id || !gdata) return; const g = gdata.groups.find((x) => x.projects.includes(id)); const want = g ? g.id : gdata.ungrouped.includes(id) ? NONE : null; if (want && want !== group) setGroup(want); }, [id, gdata]);
  const missing = useCallback(() => { if (linked.current) { toast('Project not found', 'The project in this link does not exist (it was deleted, or the link is from another studio).', 'error'); linked.current = null; } setId(null); load(); }, []);
  const [current, setCurrent] = useState(null); const [reload, setReload] = useState(0);
  const [reloadFor, setReloadFor] = useState(null); // the project reloaded in place (rename, menu action): not opened again, so no Startup Trigger
  const reloadOpen = () => { setReloadFor(id); setReload((x) => x + 1); };
  useEffect(() => { setReloadFor(null); }, [id]);
  const byId = Object.fromEntries((projects || []).map((p) => [p.id, p]));
  const activeGroup = gdata && (group === NONE || gdata.groups.some((g) => g.id === group)) ? group : NONE;
  const tabIds = !gdata ? [] : activeGroup === NONE ? gdata.ungrouped : gdata.groups.find((g) => g.id === activeGroup).projects;
  const tabs = tabIds.map((pid) => byId[pid]).filter(Boolean);
  const place = async (pid, after) => { if (activeGroup !== NONE) await api.assignProject(pid, activeGroup, after).catch(() => {}); await load(); };
  return (<div className="app">
    {id && <header><button className={`home-btn ${id ? '' : 'on'}`} onClick={() => setId(null)} title="Home: all your projects" aria-label="Home" aria-current={id ? undefined : 'page'}><Icon name="home" /><span>Home</span></button><span className="home-sep" aria-hidden="true" />
      <button className="brand" onClick={() => setAbout(true)} title="What is SceneClaw Studio? Click for a short animated tour" aria-label="About SceneClaw Studio"><img src="/logo.svg" alt="" width="26" height="26" /><span className="brand-text">SceneClaw <em>Studio</em></span></button>
      {id && <GroupPicker data={gdata} active={activeGroup} setActive={setGroup} projectId={id} onChanged={load} onImported={(r) => r.projects[0] && setId(r.projects[0].id)} />}
      <span className="grow" /><span ref={setToolSlot} className="tool-slot" /><NotifyToggle /></header>} {/* Home has no top bar: its own title carries the brand, the bell sits in its hero */}
    {id && <ProjectTabs projects={tabs} activeId={id} onSelect={setId} onRename={async (pid, name) => { await api.saveProject(pid, { name }); await load(); if (pid === id) reloadOpen(); toast('Project renamed', name); }} more={(p) => <ProjectMenu project={p} onChanged={(pid) => { load(); if (pid === id) reloadOpen(); }} onDeleted={(pid) => { if (pid === id) setId(null); load(); }} onOpen={async (pid) => { await place(pid, id); setId(pid); }} />} after={<NewProject onCreated={async (p) => { await place(p.id); setId(p.id); }} />} />}
    <Toasts />
    {about && <Suspense fallback={null}><AboutStudio onClose={() => setAbout(false)} /></Suspense>}
    {id ? <ReactFlowProvider key={`${id}|${reload}`}><Editor projectId={id} onMissing={missing} onProject={setCurrent} toolSlot={toolSlot} reopened={reloadFor === id} /></ReactFlowProvider>
      : <Home projects={projects} gdata={gdata} onAbout={() => setAbout(true)} onOpen={setId} onChanged={load} onDeleted={() => load()} onCreated={(p) => setId(p.id)} />}
  </div>);
}
