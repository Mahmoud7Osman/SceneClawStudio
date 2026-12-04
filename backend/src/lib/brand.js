// Brand kit (global, shared by all projects): ~/sceneclaw-studio/global/brand.json
import path from 'node:path';
import { config } from '../config.js';
import { readJson, writeJson } from './fsx.js';

const file = () => path.join(config.globalDir, 'brand.json');
export const DEFAULT_BRAND = { enabled: true, name: '', colors: [], fonts: { heading: '', body: '' }, logo: '', notes: '' };
export const getBrand = () => ({ ...DEFAULT_BRAND, ...readJson(file(), {}) });
export function saveBrand(b) {
  const clean = {
    enabled: b.enabled !== false, name: String(b.name || '').slice(0, 120),
    colors: (Array.isArray(b.colors) ? b.colors : []).filter((c) => /^#[0-9a-f]{3,8}$/i.test(c?.value || '')).slice(0, 12).map((c) => ({ name: String(c.name || '').slice(0, 40), value: c.value })),
    fonts: { heading: String(b.fonts?.heading || '').slice(0, 80), body: String(b.fonts?.body || '').slice(0, 80) },
    logo: /^global\/(?!.*(^|\/)\.\.(\/|$))./.test(String(b.logo || '')) ? path.posix.normalize(String(b.logo)) : '', // may sit in a folder: global/brand/logo.svg
    notes: String(b.notes || '').slice(0, 4000),
  };
  writeJson(file(), clean); return clean;
}
// Prompt section passed to every agent.
export function brandPrompt(b = getBrand(), title = '## Brand kit — follow it for a consistent look') {
  b = { ...DEFAULT_BRAND, ...b, fonts: { ...DEFAULT_BRAND.fonts, ...(b.fonts || {}) }, colors: b.colors || [] };
  if (!b.enabled || !(b.name || b.colors.length || b.fonts.heading || b.fonts.body || b.logo || b.notes)) return '';
  const lines = [title];
  if (b.name) lines.push(`Brand: ${b.name}`);
  if (b.colors.length) lines.push(`Colors: ${b.colors.map((c) => `${c.name ? c.name + ' ' : ''}${c.value}`).join(', ')}`);
  if (b.fonts.heading || b.fonts.body) lines.push(`Fonts: heading "${b.fonts.heading || b.fonts.body}", body "${b.fonts.body || b.fonts.heading}" (if it is a Google Font, load it in Remotion with \`import { loadFont } from '@remotion/google-fonts/<FontNameWithoutSpaces>'\`; if it is not one (e.g. Helvetica Neue, Arial, SF Pro), do not import it from @remotion/google-fonts: use it as a CSS font-family with a close Google Font or system fallback)`);
  if (b.logo) lines.push(`Logo: staticFile('${b.logo}') (view it with Read at ${path.join(config.home, b.logo)})`);
  if (b.notes) lines.push(`Guidelines: ${b.notes}`);
  return lines.join('\n');
}
