// Lets other panels read where the live preview's playhead is, in seconds from the START of the previewed node.
let getter = null;
export const setPreviewClock = (fn) => { getter = fn; };
export const previewSeconds = () => { try { return getter ? getter() : null; } catch { return null; } };
