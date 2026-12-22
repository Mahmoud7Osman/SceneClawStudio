// Which animation engine a node uses, and which scene-writing agent may work on it.
//   Remotion (default): a video node with a transparent React overlay.   Manim: data.engine 'manim'.   ThreeD: data.engine 'three'.
//   Hyperframe: data.engine 'hyperframes' — a Video node whose overlay is a HyperFrames composition (HTML + GSAP, see lib/hyperframes).
// Isolation rule: a scene-writing agent works ONLY on nodes of its own engine (the Remotion agent never touches a Manim or ThreeD node and vice versa).
// Agents that do not write scenes (planners, narrators…) work on any node.
export const SCENE_ENGINES = ['manim', 'three', 'hyperframes'];
export const nodeEngine = (n) => (SCENE_ENGINES.includes(n?.data?.engine) ? n.data.engine : 'remotion');
export const agentEngine = (a) => (SCENE_ENGINES.includes(a?.engine) ? a.engine : 'remotion');
export const isThreeNode = (n) => nodeEngine(n) === 'three';
// Template Generator: its own choice (data.engine): 'remotion' (default) or 'hyperframes'. The planners (Visual Design Agent…) run first, then the
// scene agent of that engine.
export const templateAgents = (agents, engine) => agents.filter((a) => a.enabled !== false && agentEngine(a) === (a.producesScene && engine === 'hyperframes' ? 'hyperframes' : 'remotion')).sort((a, b) => (a.stage ?? 9) - (b.stage ?? 9));
export const agentFitsNode = (a, n) => !a?.producesScene || agentEngine(a) === nodeEngine(n);
// Auto Fix (frame fix) worker: the ONE scene agent of an engine (the built-in one first: Remotion Agent, ThreeD Agent, Manim Agent).
// Auto Fix never offers a choice and never involves a non-scene agent (the Visual Design Agent never takes part in a fix).
export const engineWorker = (agents, engine) => { const fit = agents.filter((a) => a.enabled !== false && a.producesScene && agentEngine(a) === engine); return fit.find((a) => a.builtIn) || fit[0]; };
export const nodeWorker = (agents, node) => engineWorker(agents, nodeEngine(node));
export const projectHasThree = (project) => (project?.nodes || []).some(isThreeNode);
export const isHfNode = (n) => nodeEngine(n) === 'hyperframes';
export const projectHasHf = (project) => (project?.nodes || []).some(isHfNode);

// Does any scene of this project use WebGL (react-three-fiber / @remotion/three)? Then Chromium needs a WebGL backend (--gl).
import fs from 'node:fs';
import path from 'node:path';
export const WEBGL_RE = /@remotion\/three|@react-three\/|\.\.\/three\//;
// project (optional): only the scenes of nodes that still exist count; the scene file of a deleted node stays on disk but is no longer part of the video.
export function usesWebGl(cwd, project) {
  try {
    const sd = path.join(cwd, 'src/scenes'); if (!fs.existsSync(sd)) return false;
    const live = project?.nodes ? new Set(project.nodes.map((n) => n.id)) : null;
    return fs.readdirSync(sd).some((f) => (!live || live.has(f.replace(/\.[^.]+$/, ''))) && WEBGL_RE.test(fs.readFileSync(path.join(sd, f), 'utf8')));
  } catch { return false; }
}
