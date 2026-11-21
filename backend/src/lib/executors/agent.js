import fs from 'node:fs';
import path from 'node:path';
import { getAgent } from '../agents.js';
import { getProject, projectDir } from '../storage.js';
import { buildPromptParts, nodeHash } from '../context.js';
import { runClaude } from '../claude.js';
import { checkScene } from '../compose.js';
import { snapshot, listVersions } from '../history.js';
import { VDA_MAX_PRECISION_PROMPT } from '../vdaPrecision.js';

const project0 = (pid, node) => !!getProject(pid).nodes.find((n) => n.id === node)?.data?.clipId;

export default async function agentExecutor({ projectId, meta, params, emit, signal }) {
  const agent = getAgent(params.agent);
  if (!agent) throw new Error('unknown agent');
  if (project0(projectId, params.node)) throw new Error('This node is a SceneFlow clip: clips never invoke agents. Edit the original node and save it as a new clip instead.');
  const model = agent.models.some((m) => m.id === params.model) ? params.model : agent.defaultModel;
  meta.model = model;
  const project = getProject(projectId);
  const cwd = projectDir(projectId);
  meta.feedback = params.feedback; meta.feedbackAt = params.feedbackAt;
  meta.inputHash = nodeHash(project, project.nodes.find((n) => n.id === params.node) || {});
  emit({ type: 'phase', phase: 'building-context' });
  const { stable, volatile: prompt } = buildPromptParts(project, params.node, agent.id, { feedback: params.feedback, feedbackAt: params.feedbackAt, regenerate: !params.feedback }); // no feedback = "Generate": rebuild from the current plan; feedback = a targeted revision
  // project-level material rides in the system prompt (identical across nodes/runs → prompt-cache hits); the node-specific part is the user prompt
  // Settings → Agents → "Max Visual Perfectness Planning Mode" (off by default): the Visual Design Agent plans every visual and motion precisely
  const sysPrompt = agent.id === 'vda' && project.settings?.vda?.maxPrecision ? `${agent.systemPrompt}\n\n${VDA_MAX_PRECISION_PROMPT}` : agent.systemPrompt;
  const system = stable ? `${sysPrompt}\n\n${stable}` : sysPrompt;
  emit({ type: 'prompt', text: `${prompt}${stable ? `\n\n----- added to the system prompt (shared by all nodes) -----\n${stable}` : ''}` });
  const sceneFile = path.join(cwd, 'src/scenes', `${params.node}.tsx`);
  let wroteScene = false;
  let sessionId = null; const maxTurns = agent.maxTurns || (agent.producesScene ? 16 : 10);
  const call = (p, resume) => runClaude({
    cwd, prompt: p, system, model, allowedTools: agent.allowedTools, permissionMode: agent.permissionMode, signal, maxTurns, resume, onSession: (s) => { sessionId = s; },
    onEvent: (e) => {
      emit(e);
      if (e.type === 'tool') {
        const writes = ['Write', 'Edit', 'MultiEdit'].includes(e.name);
        emit({ type: 'phase', phase: writes ? 'creating-content' : 'gathering-context' });
        if (writes && e.input?.file_path) {
          const abs = path.resolve(cwd, e.input.file_path);
          if (abs === sceneFile) wroteScene = true;
          else if (agent.producesScene) emit({ type: 'log', text: `⚠ agent wrote outside its scene file: ${path.relative(cwd, abs)}` });
          emit({ type: 'file', path: path.relative(cwd, abs), action: e.name });
        }
      }
    },
  });

  if (agent.producesScene && fs.existsSync(sceneFile) && !listVersions(projectId, params.node).length) snapshot(projectId, params.node, { source: 'initial', note: 'Before version history' });
  // Fresh generation (no feedback) = the agent Writes a whole new file. Claude Code refuses a Write over an existing file it has not fully
  // Read ("File has not been read yet"), and a long scene is truncated by Read, so the agent loses a whole generation. Move the old scene
  // aside: Write to a path that does not exist has no read requirement. Restored if the run fails or is cancelled.
  const prevFile = path.join(cwd, '.prev-scenes', `${params.node}.tsx`);
  let moved = false;
  if (agent.producesScene && !params.feedback && fs.existsSync(sceneFile)) {
    fs.mkdirSync(path.dirname(prevFile), { recursive: true });
    fs.renameSync(sceneFile, prevFile); moved = true;
  }
  const restorePrev = () => { if (moved && !fs.existsSync(sceneFile) && fs.existsSync(prevFile)) fs.renameSync(prevFile, sceneFile); };
  emit({ type: 'phase', phase: 'thinking' });
  let out;
  try {
  out = await call(prompt);

  // Agents that produce a scene must leave a file that compiles. One automatic repair round, then fail loudly.
  if (agent.producesScene) {
    const problem = () => (!wroteScene ? `you did not write src/scenes/${params.node}.tsx in this run` : checkScene(sceneFile));
    let err = problem();
    if (err) {
      emit({ type: 'log', text: `⚠ scene check failed: ${err} — asking the agent to fix it` });
      emit({ type: 'phase', phase: 'repairing' });
      const fix = `## Problem with your previous attempt — fix it now\n${err}\nFix src/scenes/${params.node}.tsx with targeted Edit calls (or Write the corrected complete file).`;
      // Continue the same session: only the error is sent, the context is already cached. Fall back to a full replay if resuming fails.
      try { if (!sessionId) throw new Error('no session'); out = await call(fix, sessionId); }
      catch (e) { if (signal?.aborted) throw e; emit({ type: 'log', text: `(could not resume the session: ${e.message}; replaying the prompt)` }); out = await call(`${prompt}\n\n${fix}`); }
      err = problem();
      if (err) throw new Error(`Scene is still invalid after one repair attempt: ${err}`);
    }
    emit({ type: 'log', text: `✓ src/scenes/${params.node}.tsx compiles` });
    const v = snapshot(projectId, params.node, { source: 'agent', run: meta.id, agent: agent.key, model, note: params.feedback || 'Generated' });
    if (v) emit({ type: 'log', text: `saved as version ${v.n}` });
  }
  } catch (e) { restorePrev(); throw e; }

  const rel = `outputs/${params.node}-${agent.key}-${meta.id}.md`;
  fs.writeFileSync(path.join(cwd, rel), out);
  emit({ type: 'file', path: rel, action: 'Output' });
  emit({ type: 'text', text: out, final: true });
  return { output: rel };
}
