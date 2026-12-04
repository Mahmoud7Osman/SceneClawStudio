// Headless Chrome for Context from web. Uses the Chrome that Remotion already downloads (core/node_modules/.remotion), so nothing new
// is installed; CHROME_BIN overrides, and a system Chromium is the last resort.
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { config } from '../../config.js';

export function chromePath() {
  const cands = [process.env.CHROME_BIN];
  const root = path.join(config.coreDir, 'node_modules/.remotion');
  for (const kind of ['chrome-headless-shell', 'chrome']) {
    const base = path.join(root, kind);
    if (!fs.existsSync(base)) continue;
    for (const plat of fs.readdirSync(base)) {
      const d = path.join(base, plat);
      for (const sub of fs.existsSync(d) ? fs.readdirSync(d) : []) cands.push(path.join(d, sub, kind), path.join(d, sub, 'chrome'));
    }
  }
  cands.push('/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome');
  const found = cands.find((c) => c && fs.existsSync(c));
  if (!found) throw new Error('No Chrome found. Run `cd core && npx remotion browser ensure`, or set CHROME_BIN.');
  return found;
}

// Chrome's sandbox cannot start as root, and often not inside a container: only there is it turned off (CHROME_NO_SANDBOX=1 forces it).
const inContainer = () => fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv');
const needsNoSandbox = () => process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0 || inContainer();

export async function openBrowser({ width, height, signal }) {
  const browser = await puppeteer.launch({
    executablePath: chromePath(), headless: true, defaultViewport: { width, height, deviceScaleFactor: 1 },
    args: [...(needsNoSandbox() ? ['--no-sandbox'] : []), '--disable-dev-shm-usage', '--hide-scrollbars', '--force-color-profile=srgb', '--lang=en-US', '--disable-blink-features=AutomationControlled'],
  });
  const close = () => browser.close().catch(() => {});
  try {
    if (signal?.aborted) throw new Error('cancelled');
    signal?.addEventListener('abort', close);
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    page.setDefaultTimeout(15000);
    // Block popups/new windows from stealing the session, and never allow dialogs to hang the loop.
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    browser.on('targetcreated', async (t) => { if (t.type() === 'page' && (await t.page().catch(() => null)) !== page) { const p = await t.page().catch(() => null); p?.close().catch(() => {}); } });
    return { browser, page, close };
  } catch (e) { await close(); throw e; } // never leave Chrome running when the page could not be opened
}
