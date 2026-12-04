// Shareable links: a project (opens that exact project in the editor) and rendered videos (one click = the download starts).
// Links use the address the editor is opened at, so they work for anyone who can reach this editor (same machine, or the LAN when exposed).
import { toast } from './notify.jsx';

export const projectLink = (id) => `${location.origin}/?project=${encodeURIComponent(id)}`;
// run: a render / export run id, or 'latest' (always the newest finished render of the project)
export const videoLink = (pid, run = 'latest') => `${location.origin}/api/download/${encodeURIComponent(pid)}/${encodeURIComponent(run)}`;

// navigator.clipboard needs a secure context (localhost is one, a LAN address over http is not): fall back to a hidden textarea
export async function copyText(text) {
  try { if (window.isSecureContext && navigator.clipboard) { await navigator.clipboard.writeText(text); return true; } } catch { /* fall back */ }
  const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; } t.remove(); return ok;
}
export async function copyLink(url, title, body) {
  if (await copyText(url)) toast(title, body || url); else toast('Could not copy the link', url, 'error');
}
