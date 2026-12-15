// The motion of the Home page. One rule keeps it smooth: only `transform` and `opacity` ever move (the compositor does that on the GPU, no layout and no
// repaint), nothing blurs, nothing loops across the screen. Light that follows the pointer is a small element that is *moved*, or a custom property set on
// ONE element (never on the page root, which would restyle every card). Every effect is off when the system asks for reduced motion.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const mq = () => (typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null);
export const reducedMotion = () => !!mq()?.matches;

// ---- pointer: a glow that follows the cursor on cards, a tilt on the big card, buttons that lean towards you (nothing on the page background itself) ----
// Elements opt in with data-fx="glow tilt magnet" (tokens). They get --mx/--my (cursor, px, inside the element) and data-hot while the pointer is over them.
export function usePointerFx(rootRef) {
  useEffect(() => {
    const root = rootRef.current; if (!root || reducedMotion()) return undefined;
    let raf = 0; let ev = null; let hot = new Set();
    const clear = (el) => { el.removeAttribute('data-hot'); el.style.removeProperty('--rx'); el.style.removeProperty('--ry'); el.style.removeProperty('--gx'); el.style.removeProperty('--mgx'); el.style.removeProperty('--mgy'); };
    const frame = () => {
      raf = 0; const e = ev; if (!e) return;
      const chain = new Set(); for (let n = e.target; n && n !== root; n = n.parentElement) if (n.dataset?.fx) chain.add(n);
      hot.forEach((el) => { if (!chain.has(el)) clear(el); });
      chain.forEach((el) => {
        const r = el.getBoundingClientRect(); const x = e.clientX - r.left; const y = e.clientY - r.top; const nx = x / (r.width || 1) - 0.5; const ny = y / (r.height || 1) - 0.5; const t = el.dataset.fx;
        el.dataset.hot = '1'; el.style.setProperty('--mx', `${Math.round(x)}px`); el.style.setProperty('--my', `${Math.round(y)}px`);
        if (t.includes('tilt')) { el.style.setProperty('--ry', `${(nx * 6).toFixed(2)}deg`); el.style.setProperty('--rx', `${(-ny * 4).toFixed(2)}deg`); el.style.setProperty('--gx', `${(nx * -16).toFixed(1)}px`); }
        if (t.includes('magnet')) { el.style.setProperty('--mgx', `${(nx * 8).toFixed(1)}px`); el.style.setProperty('--mgy', `${(ny * 6).toFixed(1)}px`); }
      });
      hot = chain;
    };
    const move = (e) => { ev = e; if (!raf) raf = requestAnimationFrame(frame); };
    const leave = () => { ev = null; hot.forEach(clear); hot = new Set(); };
    root.addEventListener('pointermove', move, { passive: true }); root.addEventListener('pointerleave', leave);
    return () => { root.removeEventListener('pointermove', move); root.removeEventListener('pointerleave', leave); if (raf) cancelAnimationFrame(raf); };
  }, [rootRef]);
}

// ---- reveal: things rise into place as they scroll into view (once). data-in is an attribute, not a class: React rewrites className, never this ----
export function useReveal(rootRef) {
  const io = useRef(null);
  useEffect(() => {
    const root = rootRef.current; if (!root) return undefined;
    if (reducedMotion() || typeof IntersectionObserver === 'undefined') { root.dataset.motion = 'off'; return undefined; }
    io.current = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.dataset.in = '1'; io.current.unobserve(e.target); } }), { root, rootMargin: '0px 0px -5% 0px', threshold: 0.04 });
    return () => { io.current.disconnect(); io.current = null; };
  }, [rootRef]);
  useEffect(() => { // every render: pick up what is new
    const root = rootRef.current; if (!root || !io.current) return;
    root.querySelectorAll('.rv:not([data-in]):not([data-ro])').forEach((el) => { el.dataset.ro = '1'; io.current.observe(el); });
  });
}

// ---- a number that counts up to its value (and from the old value to a new one) ----
export function useCountUp(to, ms = 1000) {
  const target = Number.isFinite(+to) ? Math.round(+to) : 0;
  const [v, setV] = useState(() => (reducedMotion() ? target : 0)); const from = useRef(v);
  useEffect(() => {
    if (reducedMotion()) { setV(target); from.current = target; return undefined; }
    const a = from.current; const t0 = performance.now(); let raf = 0;
    const step = (t) => { const k = Math.min(1, (t - t0) / ms); const e = k === 1 ? 1 : 1 - 2 ** (-10 * k); const cur = Math.round(a + (target - a) * e); from.current = cur; setV(cur); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

// ---- FLIP: when cards change place (sort, filter, search, layout), each slides from where it was to where it is ----
export function useFlip(ref, sig) {
  const prev = useRef(new Map());
  const measure = () => { const m = new Map(); const el = ref.current; if (el) for (const k of el.children) { const id = k.dataset?.flip; if (id) m.set(id, { x: k.offsetLeft, y: k.offsetTop }); } return m; };
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const next = measure();
    if (!reducedMotion() && prev.current.size && typeof el.animate === 'function') {
      for (const k of el.children) {
        const id = k.dataset?.flip; const a = prev.current.get(id); const b = next.get(id); if (!a || !b) continue;
        const dx = a.x - b.x; const dy = a.y - b.y; if (Math.abs(dx) < 3 && Math.abs(dy) < 3) continue;
        k.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: 480, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
    }
    prev.current = next;
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // a window resize moves everything: remember the new places without animating
    const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { prev.current = measure(); }); ro.observe(el); return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---- one highlight that slides between tabs / segments: the container's ::before sits at --ix/--iy with size --iw/--ih ----
export function useIndicator(ref, sig) {
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const set = () => {
      const a = el.querySelector('[aria-selected="true"], [aria-pressed="true"]');
      if (!a) { el.style.setProperty('--iw', '0px'); return; }
      el.style.setProperty('--ix', `${a.offsetLeft}px`); el.style.setProperty('--iy', `${a.offsetTop}px`); el.style.setProperty('--iw', `${a.offsetWidth}px`); el.style.setProperty('--ih', `${a.offsetHeight}px`);
    };
    set(); const t = requestAnimationFrame(() => { el.dataset.ind = '1'; }); // after the first placement, so it does not fly in from the corner
    let ro; if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(set); ro.observe(el); }
    return () => { cancelAnimationFrame(t); ro?.disconnect(); };
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---- true once the page has scrolled past a marker (the search bar docks) ----
export function useStuck(rootRef, sentinelRef) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const root = rootRef.current; const s = sentinelRef.current; if (!root || !s || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting), { root, threshold: 0 }); io.observe(s); return () => io.disconnect();
  }, [rootRef, sentinelRef]);
  return stuck;
}
