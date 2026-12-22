import { useEffect, useState } from 'react';

// Right panel clarity: long explanations show their first two lines, click to read the rest. It only marks elements with data-* attributes
// (React never removes those), so no panel has to change. Warnings and errors are never folded.
const HELP = '.hint.info, details > .muted.small, details > .grp > .muted.small, section.agent .muted, .whx-pane > .whx-info, .whx > .muted.small, .fhelp';
const LONG = 130; // characters: shorter texts already fit in two lines

export function usePanelHelp(resetKey) { // resetKey: a new node or tab starts at the top
  const [el, setEl] = useState(null);
  useEffect(() => {
    if (!el) return undefined;
    let raf = 0;
    const mark = () => {
      raf = 0;
      el.querySelectorAll(HELP).forEach((n) => {
        const long = n.textContent.length > LONG && !n.querySelector('input, select, textarea, button, .video, audio');
        if (long) { if (!n.dataset.fold) { n.dataset.fold = '1'; n.title = 'Click to show or hide the whole text'; } } else if (n.dataset.fold) { delete n.dataset.fold; delete n.dataset.open; n.removeAttribute('title'); }
      });
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(mark); };
    const click = (e) => {
      const n = e.target.closest('[data-fold]');
      if (!n || e.target.closest('a, button, summary') || String(window.getSelection())) return; // links keep working; selecting text does not toggle
      if (n.dataset.open) delete n.dataset.open; else n.dataset.open = '1';
    };
    mark();
    const mo = new MutationObserver(queue); mo.observe(el, { childList: true, subtree: true, characterData: true });
    el.addEventListener('click', click);
    return () => { mo.disconnect(); el.removeEventListener('click', click); cancelAnimationFrame(raf); };
  }, [el]);
  useEffect(() => { if (el) el.scrollTop = 0; }, [el, resetKey]);
  return setEl;
}
