import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { createPortal } from 'react-dom';
import { Player } from '@remotion/player';
import StudioFilm, { FILM } from './about/StudioFilm.jsx';
import AboutPanel from './AboutPanel.jsx';

// Opened from the SceneClaw Studio logo in the header: a motion-graphics tour of the app, played with Remotion's own Player.
export default function AboutStudio({ onClose }) {
  const ref = useRef(); const [frame, setFrame] = useState(0); const [view, setView] = useState('tour'); // 'tour' | 'about'
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  useEffect(() => {
    const p = ref.current; if (!p || view !== 'tour') return undefined;
    const h = (e) => setFrame(e.detail.frame); p.addEventListener('frameupdate', h);
    return () => p.removeEventListener('frameupdate', h);
  });
  const current = [...FILM.chapters].reverse().find((c) => frame >= c.from) || FILM.chapters[0];
  return createPortal(<div className="about-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className="about" role="dialog" aria-label="About SceneClaw Studio">
      <div className="about-top">
        <div className="about-title"><img src="/logo.svg" width="22" height="22" alt="" /><b>SceneClaw <em>Studio</em></b><span>how it works</span></div>
        <div className="about-tabs" role="tablist">
          <button role="tab" aria-selected={view === 'tour'} className={view === 'tour' ? 'on' : ''} onClick={() => setView('tour')}><Icon name="play" /> Tour</button>
          <button role="tab" aria-selected={view === 'about'} className={view === 'about' ? 'on' : ''} onClick={() => setView('about')}>About</button>
        </div>
        <button className="about-x" onClick={onClose} aria-label="Close" title="Close (Esc)"><Icon name="x" /></button>
      </div>
      {view === 'about' ? <div className="about-stage about-stage-text"><AboutPanel /></div> : <>
      <div className="about-stage">
        <Player ref={ref} component={StudioFilm} durationInFrames={FILM.duration} fps={FILM.fps} compositionWidth={FILM.width} compositionHeight={FILM.height}
          controls loop autoPlay clickToPlay doubleClickToFullscreen allowFullscreen numberOfSharedAudioTags={0} spaceKeyToPlayOrPause style={{ width: '100%', aspectRatio: `${FILM.width} / ${FILM.height}`, background: '#0a0d16' }} />
      </div>
      <div className="about-chapters" role="tablist">
        {FILM.chapters.map((c) => (<button key={c.label} role="tab" aria-selected={current.label === c.label} className={current.label === c.label ? 'on' : ''} onClick={() => { ref.current?.seekTo(c.from + 6); ref.current?.play(); }}>
          <i>{c.n || <Icon name="play" />}</i>{c.label}</button>))}
      </div>
      </>}
    </div>
  </div>, document.body);
}
