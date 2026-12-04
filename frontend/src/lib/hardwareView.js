// What the Settings → Hardware panel shows for "Chromium on the GPU", decided by the OS SceneClaw runs on (info comes from /api/hardware).
// Linux: Vulkan only. macOS: Metal only. Windows: Direct3D 11 only. Pure functions (tested without a browser).
const HELP = {
  vulkan: 'Renders every frame through Vulkan (--gl=vulkan), the only backend that really puts Chromium on the GPU on Linux. If Vulkan is not available (for example in Docker without --gpus and the graphics capability) the render is retried on the CPU automatically; the log says so.',
  metal: 'Renders every frame through Metal, Apple’s GPU API (ANGLE → Metal). If it fails, the render is retried on the CPU automatically; the log says so.',
  d3d11: 'Renders every frame through Direct3D 11 (ANGLE → D3D11). If it fails, the render is retried on the CPU automatically; the log says so.',
};
export function chromiumGpuView(info) {
  const b = info?.backend; if (!b) return null;
  let ok = null, label = b.label, detail = null;
  if (b.id === 'vulkan') { const v = info.vulkan || {}; ok = v.gpu; label = v.gpu ? `Vulkan · ${v.device}` : 'Vulkan (Chromium on the GPU)'; detail = v.gpu ? 'a real GPU is visible to Vulkan: the GPU option for Chromium can work' : v.detail; }
  else if (b.id === 'metal') { const g = info.graphics || {}; ok = g.name ? !!g.metal : null; label = g.name ? `Metal · ${g.name}` : 'Metal (Chromium on the GPU)'; detail = g.name ? (g.metal ? 'a Metal-capable GPU is present: the GPU option for Chromium can work' : 'no Metal support was reported for this GPU') : 'could not read the graphics hardware (system_profiler)'; }
  else if (b.id === 'd3d11') { const g = info.graphics || {}; ok = g.name ? true : null; label = g.name ? `Direct3D 11 · ${g.name}` : 'Direct3D 11 (Chromium on the GPU)'; detail = g.name ? 'Direct3D 11 is the default ANGLE backend here: the GPU option for Chromium can work' : 'could not read the video controllers'; }
  return { id: b.id, name: b.label, help: HELP[b.id], row: { ok, label, detail }, warn: ok === false ? `${detail}. Chromium cannot use the GPU here, so the renders will fall back to the CPU.` : null };
}
// NVIDIA-specific pieces exist on Linux and Windows only (NVENC); the experimental final-MP4 NVENC folder is Linux-only.
export const showNvidia = (info) => info?.platform !== 'darwin';
export const showNvencFinal = (info) => info?.platform === 'linux';
