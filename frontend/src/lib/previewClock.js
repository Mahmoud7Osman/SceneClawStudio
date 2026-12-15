// Lets other panels read where the live preview's playhead is, in seconds from the START of the previewed node.
let getter = null;
export const setPreviewClock = (fn) => { getter = fn; };
export const previewSeconds = () => { try { return getter ? getter() : null; } catch { return null; } };
// Is the live preview playing right now? (set by the preview that owns the clock)
let playing = null;
export const setPreviewPlaying = (fn) => { playing = fn; };
export const previewPlaying = () => { try { return playing ? !!playing() : false; } catch { return false; } };
// "Settled": the playhead stopped on a frame: the preview was paused or ended, or someone scrubbed it while it was NOT playing. Never fires while it plays,
// so a panel that follows the playhead keeps its value during playback and takes the frame only when the video stops. cb(seconds from the start of the previewed node)
const settleSubs = new Set();
export const onPreviewSettle = (cb) => { settleSubs.add(cb); return () => settleSubs.delete(cb); };
export const emitPreviewSettle = () => { const t = previewSeconds(); if (t != null) settleSubs.forEach((cb) => { try { cb(t); } catch { /* a closed panel */ } }); };
