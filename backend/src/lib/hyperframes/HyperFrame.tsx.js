// src/HyperFrame.tsx, written into every project that has a Hyperframe Video node (see compose.js writePlatformFiles).
// Shows a compiled HyperFrames page (cache/hyperframes/<node>.html) in a sandboxed iframe and seeks it to the current frame:
// while rendering, each frame waits (delayRender) until the page has seeked and painted; in the editor's player it just follows.
export const HYPERFRAME_TSX = `import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AbsoluteFill, cancelRender, continueRender, delayRender, getRemotionEnvironment, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';

type Msg = { sfhf?: number; id?: number; ready?: boolean; ok?: boolean; error?: string; fatal?: string; log?: string };

export const HyperFrame: React.FC<{ src: string; v: string; width: number; height: number }> = ({ src, v, width, height }) => {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const rendering = getRemotionEnvironment().isRendering;
  const ref = useRef<HTMLIFrameElement>(null);
  const [load] = useState(() => (rendering ? delayRender('HyperFrames: loading ' + src, { timeoutInMilliseconds: 60000 }) : null));
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState('');
  const pending = useRef(new Map<number, number>());
  const seq = useRef(0);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (!ref.current || e.source !== ref.current.contentWindow) return;
      const m = e.data as Msg; if (!m || m.sfhf !== 1) return;
      if (m.log) { console.warn('[HyperFrames ' + src + '] ' + m.log); return; }
      if (m.fatal) { setFailed(m.fatal); if (rendering) cancelRender(new Error('HyperFrames ' + src + ': ' + m.fatal)); return; }
      if (m.ready) { setReady(true); if (load !== null) continueRender(load); return; }
      if (m.id != null) {
        const h = pending.current.get(m.id); if (h === undefined) return;
        pending.current.delete(m.id);
        if (m.error && rendering) cancelRender(new Error('HyperFrames ' + src + ': ' + m.error)); else if (h >= 0) continueRender(h);
      }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  useLayoutEffect(() => {
    const w = ref.current?.contentWindow; if (!ready || !w) return;
    const id = ++seq.current;
    const h = rendering ? delayRender('HyperFrames: frame ' + frame + ' of ' + src, { timeoutInMilliseconds: 30000 }) : -1;
    pending.current.set(id, h);
    w.postMessage({ sfhf: 1, id, t: frame / fps }, '*');
    return () => { if (pending.current.has(id)) { pending.current.delete(id); if (h >= 0) continueRender(h); } };
  }, [frame, ready, fps]);
  const scale = Math.min(W / width, H / height);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <iframe
        ref={ref}
        title="HyperFrames"
        src={staticFile(src) + (v ? '?v=' + v : '')}
        sandbox="allow-scripts"
        scrolling="no"
        style={{ position: 'absolute', left: (W - width * scale) / 2, top: (H - height * scale) / 2, width, height, border: 0, background: 'transparent', colorScheme: 'normal', transform: 'scale(' + scale + ')', transformOrigin: '0 0' }}
      />
      {failed && !rendering ? <div style={{ position: 'absolute', left: 0, right: 0, top: 0, padding: '14px 20px', background: 'rgba(120,0,0,.9)', color: '#fff', font: '600 22px sans-serif', textAlign: 'center' }}>HyperFrames scene failed: {failed}</div> : null}
    </AbsoluteFill>
  );
};
`;
