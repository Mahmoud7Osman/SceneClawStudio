// GLB Maker support: run a Blender script headless (blender -b, no GPU / display) to export a .glb, and read a .glb back.
//   exportGlb({ cwd, script, out, fps, seconds, signal, onLog }) -> { ok, error? }
//   inspectGlb(file) -> { nodes, meshes, materials[], animations[], extensions, bounds, sizeKB, problems[] }   (parses the GLB's JSON chunk)
//   glbBrief(file)   -> short text for agent prompts (clips + durations, named nodes, glowing materials)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from '../config.js';

// Written into <project>/blender/ before every run. The agent's script imports it, so output paths, fps, duration and the export
// options are decided by SceneFlow, not by the model.
export const HELPER = `# SceneFlow helper for GLB Maker scripts (generated; do not edit). Usage:  import sf_glb as sf
import bpy, os, math
FPS = int(os.environ.get('SF_FPS', '24')); SECS = float(os.environ.get('SF_SECS', '5')); OUT = os.environ['SF_GLB_OUT']
def T(seconds):
    """seconds -> Blender frame. Use for every keyframe: obj.keyframe_insert('location', frame=sf.T(1.5))."""
    return int(round(seconds * FPS)) + 1
def reset():
    """Empty scene with the right fps and a frame range of exactly SECS seconds. Call first."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene; sc.render.fps = FPS; sc.frame_start = 1; sc.frame_end = T(SECS); return sc
def material(name, color=(0.8, 0.8, 0.8), emission=0.0, emission_color=None, metallic=0.0, roughness=0.5, alpha=1.0):
    """Principled BSDF material using only values glTF can store. emission = strength (values > 1 are kept via KHR_materials_emissive_strength)."""
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color[:3], 1); b.inputs['Metallic'].default_value = metallic; b.inputs['Roughness'].default_value = roughness
    b.inputs['Alpha'].default_value = alpha
    if emission > 0:
        b.inputs['Emission Color'].default_value = (*(emission_color or color)[:3], 1); b.inputs['Emission Strength'].default_value = emission
    if alpha < 1: m.surface_render_method = 'BLENDED'
    return m
def assign(obj, mat):
    obj.data.materials.clear(); obj.data.materials.append(mat)
def smooth(obj):
    for p in obj.data.polygons: p.use_smooth = True
def finish():
    """Export everything to the .glb SceneFlow asked for (animations included). Call last."""
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_animations=True, export_apply=True, export_yup=True,
                              export_cameras=False, export_lights=False, export_extras=True)
    print('SF_EXPORTED', OUT)
`;

export function exportGlb({ cwd, script, out, fps = 24, seconds = 5, signal, onLog = () => {}, timeoutMs = 240000 }) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ ok: false, fatal: true, error: 'cancelled' }); // cancelled: never an export error for the agent to repair
    fs.mkdirSync(path.join(cwd, 'blender'), { recursive: true });
    fs.writeFileSync(path.join(cwd, 'blender', 'sf_glb.py'), HELPER);
    fs.mkdirSync(path.dirname(out), { recursive: true }); try { fs.rmSync(out); } catch { /* none yet */ }
    const args = ['-b', '--factory-startup', '--python-exit-code', '1', '-P', script];
    onLog(`$ blender -b -P ${path.relative(cwd, script)}  (${seconds}s @ ${fps}fps)`);
    const child = spawn(config.blenderBin, args, { cwd: path.join(cwd, 'blender'), env: { ...process.env, SF_FPS: String(fps), SF_SECS: String(seconds), SF_GLB_OUT: out, PYTHONPATH: path.join(cwd, 'blender') } });
    let log = ''; const keep = (b) => { log += b; if (log.length > 20000) log = log.slice(-20000); };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const onAbort = () => child.kill('SIGTERM'); signal?.addEventListener('abort', onAbort);
    child.on('error', (e) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve({ ok: false, fatal: true, error: e.code === 'ENOENT' ? `Blender was not found ("${config.blenderBin}"). Install it or set BLENDER_BIN.` : e.message }); });
    child.on('close', (code) => {
      clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return resolve({ ok: false, fatal: true, error: 'cancelled' });
      // keep only what helps the agent: tracebacks and our own markers, not Blender's banner / colour-management noise
      const useful = log.split('\n').filter((l) => !/OpenColorIO|color_management|DeprecationWarning|use_nodes|blendkit|^\s*$|Blender \d|Read prefs|Warning: Unable to/.test(l));
      const tb = useful.join('\n'); const i = tb.indexOf('Traceback');
      if (code === 0 && fs.existsSync(out)) return resolve({ ok: true });
      resolve({ ok: false, error: (i >= 0 ? tb.slice(i) : tb.slice(-3000)).slice(-3500) || `Blender exited with code ${code} and wrote no .glb (did the script call sf.finish()?)` });
    });
  });
}

const dirty = (a) => a.map((v) => Math.round(v * 1000) / 1000);
export function inspectGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error('Not a GLB file');
  const jsonLen = buf.readUInt32LE(12); const j = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  const acc = j.accessors || [];
  const materials = (j.materials || []).map((m) => {
    const pbr = m.pbrMetallicRoughness || {}; const es = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength;
    return { name: m.name || '(unnamed)', baseColor: dirty(pbr.baseColorFactor || [1, 1, 1, 1]), emissive: dirty(m.emissiveFactor || [0, 0, 0]), emissiveStrength: es ?? 1,
      metallic: pbr.metallicFactor ?? 1, roughness: pbr.roughnessFactor ?? 1, alphaMode: m.alphaMode || 'OPAQUE', doubleSided: !!m.doubleSided, textures: ['baseColorTexture', 'metallicRoughnessTexture'].filter((k) => pbr[k]).concat(['normalTexture', 'emissiveTexture', 'occlusionTexture'].filter((k) => m[k])) };
  });
  const animations = (j.animations || []).map((a, i) => {
    let dur = 0; for (const s of a.samplers || []) { const mx = acc[s.input]?.max?.[0]; if (mx > dur) dur = mx; }
    const targets = new Set((a.channels || []).map((c) => (j.nodes?.[c.target.node]?.name || `#${c.target.node}`)));
    const paths = [...new Set((a.channels || []).map((c) => c.target.path))];
    return { name: a.name || `animation_${i}`, duration: Math.round(dur * 1000) / 1000, channels: (a.channels || []).length, animates: [...targets].slice(0, 40), properties: paths };
  });
  // rough local bounds from POSITION accessors (node transforms are ignored)
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const m of j.meshes || []) for (const p of m.primitives || []) { const a = acc[p.attributes?.POSITION]; if (a?.min && a?.max) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], a.min[k]); max[k] = Math.max(max[k], a.max[k]); } }
  let tris = 0; for (const m of j.meshes || []) for (const p of m.primitives || []) { const a = acc[p.indices]; if (a) tris += Math.round(a.count / 3); }
  const problems = [];
  if (!(j.meshes || []).length) problems.push('the file contains no meshes');
  return { sizeKB: Math.round(buf.length / 1024), nodes: (j.nodes || []).map((n) => n.name).filter(Boolean), meshes: (j.meshes || []).length, triangles: tris, materials, animations,
    extensions: j.extensionsUsed || [], bounds: isFinite(min[0]) ? { min: dirty(min), max: dirty(max) } : null, cameras: (j.cameras || []).length, textures: (j.textures || []).length, problems };
}

// Short description for agent prompts (cached per file + mtime).
const cache = new Map();
export function glbBrief(file) {
  try {
    const st = fs.statSync(file); const k = `${file}:${st.mtimeMs}`; if (cache.has(k)) return cache.get(k);
    const g = inspectGlb(file);
    const glow = g.materials.filter((m) => m.emissive.some((v) => v > 0.01)).map((m) => `${m.name} (emissive ×${m.emissiveStrength})`);
    const lines = [`3D model, ${g.meshes} meshes, ${g.triangles} triangles, ${g.sizeKB} KB`,
      g.animations.length ? `animation clips: ${g.animations.map((a) => `"${a.name}" ${a.duration}s${a.animates.length ? ` (moves ${a.animates.slice(0, 8).join(', ')})` : ''}`).join('; ')}` : 'no animation clips (static)',
      g.nodes.length ? `named parts: ${g.nodes.slice(0, 30).join(', ')}${g.nodes.length > 30 ? ', …' : ''}` : '', glow.length ? `glowing materials: ${glow.join(', ')}` : ''].filter(Boolean);
    const out = lines.join(' · '); cache.set(k, out); return out;
  } catch { return ''; }
}
