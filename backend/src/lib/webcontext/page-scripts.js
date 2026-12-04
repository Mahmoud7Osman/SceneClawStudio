// Functions that run INSIDE the page (page.evaluate serialises them), so they must be self-contained.

// What the model sees: the interactive elements (numbered with a data-sf-id the executor can find again) and the visible text.
export function observe(maxText = 2600) {
  window.__sfn = window.__sfn || 0;
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const SEL = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=option],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';
  const vh = innerHeight; const found = []; const seen = new Set();
  for (const el of document.querySelectorAll(SEL)) {
    if (seen.has(el) || el.type === 'hidden' || !vis(el)) continue; seen.add(el);
    const r = el.getBoundingClientRect(); const inView = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < innerWidth;
    if (!el.dataset.sfId) el.dataset.sfId = String(++window.__sfn);
    const label = clean(el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || el.innerText || el.placeholder || el.title || el.alt || el.getAttribute('name') || '').slice(0, 80);
    const tag = el.tagName.toLowerCase();
    const o = { ref: +el.dataset.sfId, tag, label, inView };
    if (tag === 'input') { o.type = el.type; if (el.placeholder) o.placeholder = clean(el.placeholder).slice(0, 60); if (['checkbox', 'radio'].includes(el.type)) o.checked = el.checked; else if (el.value && el.type !== 'password') o.value = clean(el.value).slice(0, 60); }
    else if (tag === 'textarea') { if (el.placeholder) o.placeholder = clean(el.placeholder).slice(0, 60); if (el.value) o.value = clean(el.value).slice(0, 60); }
    else if (tag === 'select') o.options = [...el.options].slice(0, 12).map((x) => clean(x.text).slice(0, 40)).concat(el.selectedOptions[0] ? [] : []);
    else if (el.isContentEditable) { o.editable = true; if (clean(el.innerText)) o.value = clean(el.innerText).slice(0, 60); }
    if (tag === 'a') { try { o.href = new URL(el.href).pathname.slice(0, 60); } catch { /* ignore */ } }
    if (el.disabled) o.disabled = true;
    found.push(o);
  }
  const shown = [...found.filter((x) => x.inView), ...found.filter((x) => !x.inView)].slice(0, 70);
  // The text around the viewport (from a quarter screen above it to a quarter screen below), so scrolling shows the next part of a long page.
  let text = clean((document.body && document.body.innerText) || '');
  if (text.length > maxText && document.body) {
    const parts = []; let len = 0; const range = document.createRange();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeValue.trim() && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(n.parentElement?.tagName || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    for (let n = walker.nextNode(); n && len < maxText; n = walker.nextNode()) {
      range.selectNodeContents(n); const r = range.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom < -vh * 0.25 || r.top > vh * 1.25) continue;
      const s = getComputedStyle(n.parentElement); if (s.visibility === 'hidden' || +s.opacity <= 0.05) continue;
      const t = clean(n.nodeValue); parts.push(t); len += t.length + 1;
    }
    const near = parts.join(' ').slice(0, maxText);
    const de0 = document.documentElement; const above = scrollY > 2; const below = scrollY + vh < de0.scrollHeight - 2;
    text = near ? `${above ? '… ' : ''}${near}${below || len >= maxText ? ' …' : ''}` : `${text.slice(0, maxText)} …`;
  }
  const de = document.documentElement;
  return { url: location.href, title: document.title, scroll: { x: Math.round(scrollX), y: Math.round(scrollY), height: de.scrollHeight, viewportHeight: innerHeight }, elements: shown, more: found.length - shown.length, text };
}

// Lets the page settle after an action: no DOM mutations for `quietMs`, and (roughly) no requests in flight.
export function settle(quietMs, maxMs) {
  return new Promise((resolve) => {
    let last = performance.now(); const start = last;
    const mo = new MutationObserver(() => { last = performance.now(); }); mo.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    const tick = () => { const now = performance.now(); if (now - last >= quietMs || now - start >= maxMs) { mo.disconnect(); resolve(Math.round(now - start)); } else setTimeout(tick, 60); };
    setTimeout(tick, 120);
  });
}
