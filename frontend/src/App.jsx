import { createPortal } from 'react-dom';
import React, { useCallback, useEffect, useMemo, useRef, useState, Suspense, lazy } from 'react';
import { ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, addEdge, applyNodeChanges, applyEdgeChanges, useReactFlow } from '@xyflow/react';
import { api, runsApi } from './lib/api.js';
import { nodeTypes, defaultNodeData } from './lib/registry.js';
import NodePanel from './components/NodePanel.jsx';
import VideoPanel from './components/VideoPanel.jsx';
import FilesMenu from './components/FilesMenu.jsx';
import RunDrawer from './components/RunDrawer.jsx';
import SettingsPanel from './components/SettingsPanel.jsx';
import ProjectMenu from './components/ProjectMenu.jsx';
import { useUndo } from './lib/undo.js';
import { bumpFiles } from './lib/hooks.js';
import { renameRefs } from './lib/mediaRefs.js';
import { notify, toast, Toasts, NotifyToggle } from './lib/notify.jsx';
import { AgentsCtx } from './components/AgentCards.jsx';
import { NodeActions } from './components/AttachDot.jsx';
import Modal from './components/Modal.jsx';
import ClipsList from './components/ClipsList.jsx';
import AddMenu from './components/AddMenu.jsx';
import Annotations from './components/Annotations.jsx';
import { syncLinks } from './lib/sync.js';
import { spliceIn, continueRest } from './lib/chain.js';
import { orderNodes, isTerminal, validateChain } from './lib/order.js';
import { ATTACH_LABEL, isMain, isTool, isAttachment, isVideo, isTransition, attachmentsOf, parentOf, promptOf, parentType, nodeTitle, PARENTS } from './lib/graph.js';
import { GroupPicker, ProjectTabs, NONE } from './components/GroupBar.jsx';
const AboutStudio = lazy(() => import('./components/AboutStudio.jsx')); // the animated tour loads only when the logo is clicked

// Changes that only affect the view (selection, measured size) don't need to be saved.
const VIEW_ONLY = new Set(['select', 'dimensions']);

function Editor({ projectId, onMissing, onProject, toolSlot }) {
  const [project, setProject] = useState(null); const [loadErr, setLoadErr] = useState('');
  const [saveState, setSaveState] = useState('saved'); // saved | pending | saving | error
  const [tab, setTabRaw] = useState((() => { const t = new URLSearchParams(location.search).get('tab'); return !t || t === 'files' ? 'video' : t; })());
  const setTab = setTabRaw; const [filesOpen, setFilesOpen] = useState(new URLSearchParams(location.search).get('tab') === 'files'); // Files moved from a tab to the "+ Files" button
  const [runs, setRuns] = useState([]); const [runId, setRunId] = useState(null); const [previews, setPreviews] = useState({});
  const [termOpen, setTermOpen] = useState(true); const [paintTool, setPaintTool] = useState('select');
  const [agentsOpenId, setAgentsOpenId] = useState(null); const [clipPicker, setClipPicker] = useState(false); // hooks must stay above the early returns
  const [termH, setTermH] = useState(() => Number(localStorage.getItem('sf.termH')) || 320);
  const [backendDown, setBackendDown] = useState(false);
  const rf = useReactFlow(); const timer = useRef(); const latest = useRef(); const outRef = useRef(); const version = useRef(0); const runsJson = useRef('');
  const splitNote = useRef(null); // set by continueRest (inside a state update), shown once the new state has rendered
  const history = useUndo(); const [saveCount, setSaveCount] = useState(0); const prevRuns = useRef(null);

  useEffect(() => { localStorage.setItem('sf.termH', String(termH)); }, [termH]);
  const openRun = useCallback((id) => { setRunId(id); setTermOpen(true); }, []);
  useEffect(() => { // Ctrl+` toggles the terminal, like VS Code
    const k = (e) => { if (e.ctrlKey && e.key === '`') { e.preventDefault(); setTermOpen((o) => !o); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);

  useEffect(() => {
    api.project(projectId).then((p) => { latest.current = p; setProject(p); onProject?.(p); })
      .catch((e) => (/not found/i.test(e.message) ? onMissing() : setLoadErr(e.message)));
  }, [projectId]);

  useEffect(() => { if (splitNote.current) { const n = splitNote.current; splitNote.current = null; toast(n.title, n.body, n.kind); } }, [project]);

  // Poll runs; only re-render when something actually changed (keeps the canvas smooth).
  useEffect(() => {
    let alive = true;
    const load = () => runsApi.list(projectId).then((r) => {
      if (!alive) return; setBackendDown(false);
      const j = JSON.stringify(r); if (j !== runsJson.current) { runsJson.current = j; setRuns(r); }
    }).catch(() => alive && setBackendDown(true));
    load(); const h = setInterval(load, 1500); return () => { alive = false; clearInterval(h); };
  }, [projectId]);
  // Notify when long jobs finish (pipelines, full renders, tools, splits)
  useEffect(() => {
    const before = prevRuns.current; prevRuns.current = new Map(runs.map((r) => [r.id, r.status]));
    if (!before) return;
    for (const r of runs) {
      if (before.get(r.id) !== 'running' || r.status === 'running') continue;
      if (r.status === 'done' && r.node) outRef.current?.(r); // a tool node's result becomes a new attachable node
      if (['speech', 'tool', 'research', 'webcontext'].includes(r.kind) && r.status === 'done') bumpFiles(); // the imported audio shows up in file lists / media pickers right away
      const big = (r.kind === 'pipeline') || (r.kind === 'render' && r.scope !== 'node') || r.kind === 'tool' || r.kind === 'split';
      if (!big) continue;
      const what = { pipeline: r.node ? 'Node pipeline' : 'Generate video', render: 'Render', tool: r.label || 'Tool', split: 'Split', skill: 'Save as skill' }[r.kind];
      notify(`${what} ${r.status === 'done' ? 'finished' : r.status}`, r.status === 'failed' ? (r.error || '').slice(0, 140) : '', r.status === 'done' ? 'ok' : 'error', { onClick: () => { if (r.kind === 'render') setTab('video'); openRun(r.id); } });
    }
  }, [runs]);
  const sig = runs.filter((r) => r.kind === 'render').map((r) => r.id + r.status).join();
  // a tool's panel can ask for a new output node (e.g. Web capture → Context node) without any plumbing
  const addOutRef = useRef(null);
  useEffect(() => { const h = (e) => addOutRef.current?.(e.detail.tool, e.detail.type, e.detail.data, e.detail.msg); window.addEventListener('sceneflow:add-output', h); return () => window.removeEventListener('sceneflow:add-output', h); }, []);
  useEffect(() => { api.previews(projectId).then(setPreviews).catch(() => {}); }, [projectId, sig]);

  // Saving: versioned so "saved" is only shown when the newest edit is on disk.
  const save = useCallback(async () => {
    clearTimeout(timer.current);
    const p = latest.current; if (!p) return;
    const v = version.current; setSaveState('saving');
    try { await api.saveProject(p.id, { nodes: p.nodes, edges: p.edges, settings: p.settings, annotations: p.annotations || [] }); if (v === version.current) setSaveState('saved'); setSaveCount((c) => c + 1); }
    catch { setSaveState('error'); throw new Error('Could not save the project — is the backend running?'); }
  }, []);
  const change = useCallback((fn, persist = true) => {
    setProject((p) => {
      const n = syncLinks(fn(p)); latest.current = n;
      if (persist && (n.nodes !== p.nodes || n.edges !== p.edges || n.annotations !== p.annotations)) history.record({ nodes: p.nodes, edges: p.edges, annotations: p.annotations });
      if (persist) { version.current++; setSaveState('pending'); clearTimeout(timer.current); timer.current = setTimeout(() => save().catch(() => {}), 600); }
      return n;
    });
  }, [save, history.record]);
  useEffect(() => { // flush pending edits when leaving the page
    const h = (e) => { if (saveState !== 'saved') { save().catch(() => {}); e.preventDefault(); } };
    window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h);
  }, [saveState, save]);

  const applyHistory = useCallback((dir) => {
    setProject((p) => {
      const cur = { nodes: p.nodes, edges: p.edges, annotations: p.annotations };
      const snap = dir === 'undo' ? history.undo(cur) : history.redo(cur);
      if (!snap) return p;
      const n = { ...p, nodes: snap.nodes, edges: snap.edges, annotations: snap.annotations ?? p.annotations }; latest.current = n;
      version.current++; setSaveState('pending'); clearTimeout(timer.current); timer.current = setTimeout(() => save().catch(() => {}), 600);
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
  const view = useMemo(() => {
    if (!project) return [];
    const { nodes, edges } = project;
    return nodes.map((n) => {
      if (isAttachment(n)) { const par = parentOf(nodes, edges, n.id); const orphan = !par || !PARENTS[n.type].includes(parentType(par)); const shared = par?.type === 'start'; return orphan === !!n.data._orphan && shared === !!n.data._shared ? n : { ...n, data: { ...n.data, _orphan: orphan, _shared: shared } }; }
      if (n.type === 'start') { const k = attachmentsOf(nodes, edges, n.id).length; return k === (n.data._shared || 0) && n.deletable === false ? n : { ...n, deletable: false, data: { ...n.data, _shared: k } }; }
      if (n.type === 'finish') return n.deletable === false ? n : { ...n, deletable: false }; // Start and Finish can never be deleted
      if (isTool(n)) { const atts = attachmentsOf(nodes, edges, n.id); const att = { prompt: atts.some((a) => a.type === 'prompt'), context: atts.filter((a) => a.type === 'context').length, skill: atts.some((a) => a.type === 'skill'), media: atts.some((a) => a.type === 'media'), transcript: atts.some((a) => a.type === 'transcript') }; return { ...n, data: { ...n.data, _att: att, _run: lastAgentStatus[n.id] } }; }
      if (!isMain(n) || isTerminal(n)) return n;
      const atts = attachmentsOf(nodes, edges, n.id); const count = (t) => atts.filter((a) => a.type === t).length;
      const filesIn = (t) => atts.filter((a) => a.type === t).reduce((k, a) => k + (a.data?.files?.length || 0), 0);
      const att = { prompt: count('prompt') > 0, promptText: promptOf(nodes, edges, n).slice(0, 80), examples: filesIn('examples'), assets: filesIn('assets'), skills: filesIn('skill'), context: count('context'), music: count('music'), sfx: count('sfx') };
      return { ...n, data: { ...n.data, _att: att, _run: lastAgentStatus[n.id] } };
    });
  }, [project?.nodes, project?.edges, lastAgentStatus]);
  const edgesView = useMemo(() => project?.edges.map((e) => (isAttachment(project.nodes.find((n) => n.id === e.source)) ? { ...e, animated: false, className: 'attach-edge', targetHandle: 'attach' } : e)) || [], [project?.nodes, project?.edges]);

  // Timeline is a single chain: no self-loops, one way in, one way out, no transition → transition.
  const isValidConnection = useCallback((c) => {
    const p = latest.current; if (!p || c.source === c.target) return false;
    const src = p.nodes.find((n) => n.id === c.source); const dst = p.nodes.find((n) => n.id === c.target); if (!src || !dst) return false;
    if (isAttachment(src)) { // attachment → the "attach" dot of a legal parent, one parent per attachment
      if (!(isMain(dst) || isTool(dst)) || c.targetHandle !== 'attach' || !PARENTS[src.type].includes(parentType(dst))) return false;
      if (p.edges.some((e) => e.source === src.id)) return false;
      if (['media', 'transcript'].includes(src.type) && (isVideo(dst) || dst.type === 'transcribe') && attachmentsOf(p.nodes, p.edges, dst.id).some((a) => a.type === src.type)) return false; // ONE media / transcript per node
      return true; // several prompts (or any other attachment) per node are fine: each can be routed to different agents
    }
    if (!isMain(src) || !isMain(dst) || c.targetHandle === 'attach') return false;
    // timeline chain: one way in, one way out (attachment edges don't count)
    const chain = p.edges.filter((e) => isMain(p.nodes.find((n) => n.id === e.source)) && isMain(p.nodes.find((n) => n.id === e.target)));
    if (chain.some((e) => e.source === src.id || e.target === dst.id)) return false;
    if (dst.type === 'start' || src.type === 'finish') return false; // nothing before Start / after Finish
    return !(src.type === 'transition' && dst.type === 'transition');
  }, []);

  if (loadErr) return <div className="center"><div className="err">Could not load project: {loadErr}</div></div>;
  if (!project) return <div className="center"><div className="spinner late" /></div>; // spinner only appears if loading is slow (no flash on tab switch)
  const selected = project.nodes.find((n) => n.selected);
  const running = runs.some((r) => r.status === 'running');
  // Render video: the one place the whole timeline is rendered to an MP4 (agents only update the live preview).
  const chainProblems = validateChain(project.nodes, project.edges);
  const fullRender = runs.find((r) => r.kind === 'render' && r.scope !== 'node');
  const rendering = fullRender?.status === 'running';
  const draftOn = (() => { try { return JSON.parse(localStorage.getItem('sf.draft')) === true; } catch { return false; } })();
  const renderVideo = async () => {
    if (chainProblems.length) { toast('Can’t render yet', chainProblems[0], 'error'); setTab('video'); return; }
    try { await save(); openRun((await runsApi.start(project.id, { kind: 'render', draft: draftOn })).id); }
    catch (e) { toast('Could not start the render', e.message, 'error'); }
  };
  const focusNode = (id) => { selectNode(id); setTimeout(() => rf.fitView({ nodes: [{ id }], duration: 400, maxZoom: 1.1, padding: 0.8 }), 30); };
  const missingTerminal = !project.nodes.some((n) => n.type === 'start') || !project.nodes.some((n) => n.type === 'finish');

  // attachments hang below their parent, stacked top to bottom
  const attachTo = (p, parent, type, data = defaultNodeData[type]) => {
    const k = attachmentsOf(p.nodes, p.edges, parent.id).length; const id = `${parent.id}-${type}-${Date.now().toString(36)}`;
    return { ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), { id, type, selected: true, position: { x: parent.position.x, y: parent.position.y + 170 + k * 120 }, data: { ...data } }],
      edges: [...p.edges, { id: `e-${id}`, source: id, target: parent.id, targetHandle: 'attach' }] };
  };
  const addAttachment = (type, parentId) => {
    change((p) => { const parent = p.nodes.find((n) => n.id === parentId); return parent ? attachTo(p, parent, type) : p; }); setTab('node'); };
  const actions = { addAttachment };
  const startRun = async (nodeId, spec) => { await save(); const r = await runsApi.start(project.id, spec); openRun(r.id); };
  const agentsCtx = { projectId: project.id, openId: agentsOpenId, setOpenId: setAgentsOpenId, reveal: (id) => focusNode(id), runs, startRun, openRun, openRunId: runId };
  // Removing a timeline node also removes the attachments hanging off it (and every edge touching a removed node).
  const removeWithAttachments = (p, ids) => {
    const gone = new Set(ids.filter((id) => !isTerminal(p.nodes.find((n) => n.id === id)))); // never Start / Finish
    for (const n of p.nodes) if (gone.has(n.id) && (isMain(n) || isTool(n))) attachmentsOf(p.nodes, p.edges, n.id).forEach((a) => gone.add(a.id));
    return { ...p, nodes: p.nodes.filter((n) => !gone.has(n.id)), edges: p.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target)) };
  };
  // Add a saved SceneFlow clip after the selected node: a normal node that already has its scene and is locked out of the agents.
  const addClip = async (c) => {
    setClipPicker(false);
    const id = `n${Date.now().toString(36)}`; const after = selected && (isAttachment(selected) ? parentOf(project.nodes, project.edges, selected.id) : selected);
    const data = c.type === 'transition' ? { ...defaultNodeData.transition, title: c.name, titleAuto: false, style: 'custom', durationSec: c.durationSec, clipId: c.id, clipName: c.name } : { ...defaultNodeData.video, title: c.name, clipId: c.id, clipName: c.name, clipDuration: c.durationSec };
    try { await api.useClip(project.id, id, c.id); } catch (e) { toast('Could not add the clip', e.message, 'error'); return; }
    change((p) => spliceIn(p, after?.id, [{ id, type: c.type === 'transition' ? 'transition' : 'video', selected: true, data }]));
    setTab('node'); toast('Clip added', `${c.name} — it renders with “Render video”.`);
  };
  const addNode = (type) => {
    if (type === 'clip') return setClipPicker(true);
    if (isTool({ type })) { // ToolBox nodes sit free on the canvas, outside the Start → Finish chain
      const id = `n${Date.now().toString(36)}`; const c = rf.screenToFlowPosition({ x: window.innerWidth * 0.3, y: window.innerHeight * 0.3 });
      change((p) => ({ ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), { id, type, selected: true, position: c, data: { ...defaultNodeData[type] } }] }));
      setTab('node'); return;
    }
    if (isAttachment({ type })) {
      // attach to the selected node (or to the parent of the selected attachment) when that is legal; otherwise place it free
      const parent = selected && (isAttachment(selected) ? parentOf(project.nodes, project.edges, selected.id) : selected);
      if (parent && (isMain(parent) || isTool(parent)) && PARENTS[type].includes(parentType(parent))) return addAttachment(type, parent.id);
      const id = `n${Date.now().toString(36)}`; const c = rf.screenToFlowPosition({ x: window.innerWidth * 0.3, y: window.innerHeight * 0.55 });
      change((p) => ({ ...p, nodes: [...p.nodes.map((n) => ({ ...n, selected: false })), { id, type, selected: true, position: c, data: { ...defaultNodeData[type] } }] }));
      setTab('node'); return;
    }
    const id = `n${Date.now().toString(36)}`;
    const after = selected && (isAttachment(selected) ? parentOf(project.nodes, project.edges, selected.id) : selected); // insert after the main node
    change((p) => spliceIn(p, after?.id, [{ id, type, selected: true, data: { ...defaultNodeData[type] } }]));
    setTab('node');
  };
  // Results of a tool node become NEW attachable nodes beside it (the files also stay in Files).
  const addToolOutput = (toolId, type, data, msg) => {
    change((p) => { const tool = p.nodes.find((n) => n.id === toolId); if (!tool) return p; const k = p.nodes.filter((n) => n.data?.madeBy === tool.id).length; const id = `${tool.id}-out-${Date.now().toString(36)}`;
      return { ...p, nodes: [...p.nodes, { id, type, position: { x: tool.position.x + 300, y: tool.position.y + k * 130 }, data: { ...data, madeBy: tool.id } }] }; });
    toast(`New ${ATTACH_LABEL[type]} node`, msg);
  };
  addOutRef.current = addToolOutput;
  const makeOutputs = (r) => {
    const tool = latest.current?.nodes.find((n) => n.id === r.node && isTool(n)); if (!tool) return;
    const add = async (type, data, msg) => addToolOutput(tool.id, type, data, msg);
    const base = (f) => String(f).split('/').pop();
    if (r.kind === 'speech' && r.audio) { if (r.audio.startsWith('videos/')) add('media', { file: base(r.audio) }, 'Connect it to a Video node to use the narration as its media.'); else toast('Audio saved in Assets', 'Set Settings → Voice → import destination to Media to get a Media node.'); }
    else if (r.kind === 'tool' && (tool.type === 'transcribe' || tool.type === 'autocut') && r.output) add('transcript', { file: base(r.output) }, 'Connect it to a Video, VoiceBox or Research node.');
    if (r.kind === 'tool' && tool.type === 'transcribe' && r.words) add('transcript', { file: base(r.words) }, 'Word-level transcript: connect it to a WebAV Autocut node.');
    if (r.kind === 'research' && r.output) fetch(`/media/${project.id}/${r.output}`).then((x) => (x.ok ? x.text() : '')).then((t) => t.trim() && add('context', { text: t.trim(), urls: '', images: [], label: 'Research notes' }, 'Connect it to any node as background context.'));
    if (r.kind === 'webcontext' && r.output) fetch(`/media/${project.id}/${r.output}`).then((x) => (x.ok ? x.text() : '')).then((t) => t.trim() && add('context', { text: t.trim(), urls: '', images: [], label: 'Context from web' }, 'Connect it to any node as background context.'));
  };
  outRef.current = makeOutputs;
  const deleteNode = (id) => { change((p) => removeWithAttachments(p, [id])); };
  // Add the missing Start / Finish around the existing chain (also fixes older projects).
  const addTerminals = () => change((p) => {
    let { nodes, edges } = p; const real = orderNodes(nodes, edges).filter((n) => !isTerminal(n));
    const head = real.find((n) => !edges.some((e) => e.target === n.id)); const tail = [...real].reverse().find((n) => !edges.some((e) => e.source === n.id));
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
  // Add a chain of video nodes (from a split / transcript selection) after the last node of the timeline.
  const appendNodes = (segments, { videoFile, transcriptFile }) => {
    const t = Date.now().toString(36);
    change((p) => {
      const lastReal = orderNodes(p.nodes, p.edges).filter((n) => !isTerminal(n) && n.type !== 'transition').at(-1);
      return spliceIn(p, lastReal?.id, segments.map((s, i) => ({ id: `n${t}${i}`, type: 'video', selected: i === 0,
        data: { ...defaultNodeData.video, title: s.title || `Part ${i + 1}`, videoFile, transcriptFile, in: s.in, out: s.out } })));
    });
    setTimeout(() => rf.fitView({ duration: 400, maxZoom: 1 }), 50);
    setTab('node');
  };
  // PowerPoint ToolBox node → a chain of Video nodes beside it (each linked to the next, NOT to Start/Finish), every one with an Examples sub-node
  // (the slide picture) and a Context sub-node (the speaker notes; the on-slide text when a slide has no notes). Node length = narration length.
  // A second run goes in a new row below the first one. Nodes are tagged madeBy so the timeline checks leave them alone until they are connected.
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
        const att = [['examples', { ...defaultNodeData.examples, files: [s.image] }]]; const text = s.notes || s.text;
        if (text) att.push(['context', { ...defaultNodeData.context, label: s.notes ? `Slide ${s.index} notes` : `Slide ${s.index} text`, text }]);
        att.forEach(([type, data], k) => { const id = `${ids[i]}-${type}`;
          nodes.push({ id, type, selected: false, position: { x, y: y + 170 + k * 120 }, data }); edges = [...edges, { id: `e-${id}`, source: id, target: ids[i], targetHandle: 'attach' }]; });
      });
      return { ...p, nodes, edges };
    });
    setTimeout(() => rf.fitView({ duration: 400, maxZoom: 0.9 }), 50);
    toast('PowerPoint converted', `${slides.length} video nodes with transitions beside the PowerPoint node. Connect them into Start → Finish when you are ready.`);
  };
  // "Split the rest": setting/dragging OUT on a video node fills the next video node with [out → end of video]
  // (rules in lib/chain.js). The note is shown as a toast once the new state is rendered.
  const update = (patch) => {
    const id = selected?.id; if (!id) return;
    change((p) => {
      const oldOut = p.nodes.find((n) => n.id === id)?.data.out;
      const next = { ...p, nodes: p.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)) };
      if (!('out' in patch)) return next;
      const r = continueRest(next, id, oldOut, defaultNodeData.video); // one atomic edit → one undo step
      if (r.note) splitNote.current = r.note;
      return r.project;
    });
  };
  const selectNode = (id) => { change((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, selected: n.id === id })) }), false); setTab('node'); };
  const previewKey = `${saveCount}|${runs.filter((r) => r.kind === 'agent' && r.status === 'done').length}|${runs.filter((r) => r.status === 'done').length}`;
  const saveLabel = { saved: 'All changes saved', pending: 'Unsaved changes…', saving: 'Saving…', error: '⚠ Save failed — retrying on next edit' }[saveState];

  const menuActions = [
    { id: 'render', icon: '▶', short: rendering ? `${Math.round((fullRender.progress || 0) * 100)}%` : 'Render', label: rendering ? `Rendering… ${Math.round((fullRender.progress || 0) * 100)}%` : `Render video${draftOn ? ' (draft)' : ''}`, hint: chainProblems.length ? `Can't render yet: ${chainProblems[0]}` : 'Render the whole timeline to an MP4', kw: 'render export mp4 generate video', disabled: rendering, run: renderVideo },
    { id: 'terminal', icon: '>_', mono: true, short: 'Terminal', label: 'Terminal', hint: termOpen && runId ? 'Hide the run output' : 'Show the run output (Ctrl+`)', kw: 'terminal logs output console runs', run: () => { if (!runId && runs[0]) setRunId(runs[0].id); setTermOpen((o) => !o); } },
    { id: 'undo', icon: '↶', short: 'Undo', label: 'Undo', hint: 'Ctrl+Z', kw: 'undo back', disabled: !history.canUndo, run: () => applyHistory('undo') },
    { id: 'redo', icon: '↷', short: 'Redo', label: 'Redo', hint: 'Ctrl+Shift+Z', kw: 'redo forward', disabled: !history.canRedo, run: () => applyHistory('redo') },
    { id: 'terminals', icon: '⏵⏹', short: 'Start/Finish', label: 'Add Start & Finish', hint: 'Wrap the current chain with Start and Finish', kw: 'start finish terminal fix', hidden: !missingTerminal, run: addTerminals },
  ];

  return (<div className="layout">
    <div className="canvas" style={{ '--dock': termOpen && runId ? `${termH}px` : '0px' }}>
      <div className="fab-wrap">
        <AddMenu onAdd={addNode} onAnnotate={setPaintTool} selectedLabel={selected ? nodeTitle(selected) : ''} nodes={project.nodes} onFocus={focusNode} />
        <FilesMenu open={filesOpen} setOpen={setFilesOpen} projectId={project.id} runs={runs} openRun={openRun} appendNodes={appendNodes} onAddClip={addClip} onRenamed={(plan) => change((p) => ({ ...p, nodes: renameRefs(p.nodes, plan) }))} />
        {runId && !termOpen && <button className="term-tab am-like" onClick={() => setTermOpen(true)}>▴ Terminal{running ? ' ● running' : ''}</button>}
        {(rendering || saveState !== 'saved') && <span className={`fab-status small save-${saveState}`}>{rendering ? `Rendering… ${Math.round((fullRender.progress || 0) * 100)}%` : saveLabel}</span>}
      </div>
      {toolSlot && createPortal(<div className="hdr-tools">
        {menuActions.filter((a) => !a.hidden && a.id !== 'render').map((a) => (<button key={a.id} className={`tb-btn ${a.id}`} disabled={a.disabled} title={`${a.label}${a.hint ? ` — ${a.hint}` : ''}`} onClick={a.run}><span className={a.mono ? 'mono' : ''}>{a.icon}</span>{a.id === 'undo' || a.id === 'redo' ? null : <span className="tb-lbl">{a.short}</span>}</button>))}
        {(() => { const a = menuActions.find((x) => x.id === 'render'); return <button className="primary tb-render" disabled={a.disabled} title={`${a.label} — ${a.hint}`} onClick={a.run}>{a.icon} {a.short}</button>; })()}
        <button className={`tb-btn settings ${tab === 'settings' ? 'on' : ''}`} title="Project settings" aria-pressed={tab === 'settings'} onClick={() => setTab(tab === 'settings' ? 'video' : 'settings')}><span>⚙</span><span className="tb-lbl">Settings</span></button>
      </div>, toolSlot)}
      {backendDown && <div className="banner">Backend unreachable — start it with <code>cd backend &amp;&amp; npm start</code>. Retrying…</div>}
      {!project.nodes.some((n) => !isTerminal(n)) && <div className="empty-hint">
        <b>Build your video as a chain of nodes</b>
        <ol><li>Upload a video or audio file in the <a onClick={() => setFilesOpen(true)}><b>+ Files</b></a> button (bottom left)</li><li>Click <b>+ Video node</b>, pick the video and mark a window</li><li>Add more nodes (and transitions) — they are inserted after the selected node, between Start and Finish</li><li>Press <b>Generate video</b></li></ol>
      </div>}
      <NodeActions.Provider value={actions}><AgentsCtx.Provider value={agentsCtx}><ReactFlow connectionRadius={48} nodes={view} edges={edgesView} nodeTypes={nodeTypes} fitView fitViewOptions={{ maxZoom: 1 }} deleteKeyCode={['Backspace', 'Delete']} proOptions={{ hideAttribution: true }}
        isValidConnection={isValidConnection}
        onConnectStart={() => document.body.classList.add('rf-connecting')} onConnectEnd={() => document.body.classList.remove('rf-connecting')}
        onNodeClick={() => setTab('node')}
        onNodesChange={(c) => change((p) => { const removed = c.filter((x) => x.type === 'remove').map((x) => x.id); const q = removed.length ? removeWithAttachments(p, removed) : p; return { ...q, nodes: applyNodeChanges(c.filter((x) => x.type !== 'remove'), q.nodes) }; }, c.some((x) => !VIEW_ONLY.has(x.type)))}
        onEdgesChange={(c) => change((p) => ({ ...p, edges: applyEdgeChanges(c, p.edges) }), c.some((x) => x.type !== 'select'))}
        onConnect={(c) => change((p) => ({ ...p, edges: addEdge({ ...c, animated: !c.targetHandle }, p.edges) }))}>
        <Background gap={24} /><Controls /><MiniMap pannable zoomable />
        <Annotations tool={paintTool} setTool={setPaintTool} items={project.annotations || []} onChange={(annotations) => change((p) => ({ ...p, annotations }))} onSelectShape={() => change((p) => ({ ...p, nodes: p.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)) }), false)} />
      </ReactFlow></AgentsCtx.Provider></NodeActions.Provider>
      {runId && termOpen && <RunDrawer project={project} runId={runId} onHide={() => setTermOpen(false)} height={termH} setHeight={setTermH} />}
    </div>
    <aside><AgentsCtx.Provider value={agentsCtx}>
      <nav className="tabs">
        {[['video', `Video${running ? ' ●' : ''}`], ['node', selected ? `Node · ${nodeTitle(selected)}` : 'Node']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </nav>
      <div className="aside-body">
        {tab === 'video' && <VideoPanel {...{ project, runs, save, selectNode, previewKey, updateSettings, appendNodes }} openRun={openRun} openRunId={runId} />}
        {tab === 'node' && <NodePanel {...{ project, node: selected, update, runs, previews, save, previewKey, selectNode, addAttachment, deleteNode, addSlideChain }} openRun={openRun} openRunId={runId} />}
        {tab === 'settings' && <SettingsPanel project={project} updateSettings={updateSettings} />}
      </div>
    </AgentsCtx.Provider></aside>
    {clipPicker && <Modal title="Add a SceneFlow clip" onClose={() => setClipPicker(false)}><div className="muted small" style={{ marginBottom: 8 }}>Saved scenes from Global. They never run agents and render only with “Render video”.</div><ClipsList onPick={addClip} /></Modal>}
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
  const [projects, setProjects] = useState(null); const [id, setId] = useState(new URLSearchParams(location.search).get('project') || localStorage.getItem('sf.project'));
  const [about, setAbout] = useState(false);
  const [toolSlot, setToolSlot] = useState(null); const [gdata, setGdata] = useState(null); const [group, setGroupState] = useState(localStorage.getItem('sf.group') || NONE);
  const setGroup = (g) => { setGroupState(g); try { localStorage.setItem('sf.group', g); } catch { /* ignore */ } };
  const loadProjects = () => api.projects().then(setProjects).catch(() => setProjects([]));
  const loadGroups = () => api.groups().then(setGdata).catch(() => setGdata({ groups: [], ungrouped: [] }));
  const load = () => Promise.all([loadProjects(), loadGroups()]);
  useEffect(() => { load(); }, []);
  useEffect(() => { if (id) localStorage.setItem('sf.project', id); else localStorage.removeItem('sf.project'); }, [id]);
  // opening a project (URL, tab, duplicate) shows the group it belongs to
  useEffect(() => { if (!id || !gdata) return; const g = gdata.groups.find((x) => x.projects.includes(id)); const want = g ? g.id : gdata.ungrouped.includes(id) ? NONE : null; if (want && want !== group) setGroup(want); }, [id, gdata]);
  const missing = useCallback(() => { setId(null); load(); }, []);
  const [current, setCurrent] = useState(null); const [reload, setReload] = useState(0);
  const byId = Object.fromEntries((projects || []).map((p) => [p.id, p]));
  const activeGroup = gdata && (group === NONE || gdata.groups.some((g) => g.id === group)) ? group : NONE;
  const tabIds = !gdata ? [] : activeGroup === NONE ? gdata.ungrouped : gdata.groups.find((g) => g.id === activeGroup).projects;
  const tabs = tabIds.map((pid) => byId[pid]).filter(Boolean);
  const place = async (pid, after) => { if (activeGroup !== NONE) await api.assignProject(pid, activeGroup, after).catch(() => {}); await load(); };
  return (<div className="app">
    <header><button className="brand" onClick={() => setAbout(true)} title="What is SceneFlow Studio? Click for a short animated tour" aria-label="About SceneFlow Studio"><img src="/logo.svg" alt="" width="26" height="26" /><span className="brand-text">SceneFlow <em>Studio</em></span></button>
      <GroupPicker data={gdata} active={activeGroup} setActive={setGroup} projectId={id} onChanged={load} />
      <span className="grow" /><span ref={setToolSlot} className="tool-slot" /><NotifyToggle /></header>
    <ProjectTabs projects={tabs} activeId={id} onSelect={setId} onRename={async (pid, name) => { await api.saveProject(pid, { name }); await load(); if (pid === id) setReload((x) => x + 1); toast('Project renamed', name); }} right={<>{id && (current?.id !== id ? <button className="ghost" disabled title="Loading…">⋯</button> : <ProjectMenu project={current} onChanged={() => { load(); setReload((x) => x + 1); }} onDeleted={() => { setId(null); load(); }} onOpen={async (pid) => { await place(pid, id); setId(pid); }} />)}</>} after={<NewProject onCreated={async (p) => { await place(p.id); setId(p.id); }} />} />
    <Toasts />
    {about && <Suspense fallback={null}><AboutStudio onClose={() => setAbout(false)} /></Suspense>}
    {id ? <ReactFlowProvider key={`${id}|${reload}`}><Editor projectId={id} onMissing={missing} onProject={setCurrent} toolSlot={toolSlot} /></ReactFlowProvider>
      : <div className="center">{projects === null ? <div className="spinner" /> : projects.length ? 'Open a project tab, or pick another group.' : 'Create your first project with “+ New project”.'}</div>}
  </div>);
}
