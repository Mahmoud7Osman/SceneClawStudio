import { createContext } from 'react';

// Live tuning of Floating Objects: the composition reads window.__SF_LIVE_FLOAT[id] (id = the video node, or "<node>|<asset>")
// on every 'sf-float' event, so a drag, a shape or a slider shows at once; the saved value arrives with the next preview build.
export function setLive(id, patch) {
  const m = (window.__SF_LIVE_FLOAT ||= {});
  if (patch) m[id] = { ...(m[id] || {}), ...patch }; else delete m[id];
  window.dispatchEvent(new Event('sf-float'));
}
// What a settings section needs to show a live preview and save drags: { previewKey, setFloating }.
export const FloatEditCtx = createContext(null);
