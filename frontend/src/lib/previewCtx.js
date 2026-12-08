import { createContext } from 'react';
// The open project and the key that says its live preview is out of date: the Preview Screen node embeds the same Remotion live preview as the Video tab.
export const PreviewCtx = createContext({ projectId: '', previewKey: '' });
