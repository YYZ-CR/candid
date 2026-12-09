// Screenshot any page of the real extension with sample data.
//
//   node tools/shot.mjs <page> <out.png> [options]
//
//   page     popup | newtab | app#today | app#progress | app#sites | app#settings
//            | blocked?d=reddit.com&r=rule&id=r3 | recap?m=2026-11
//            (anything else is taken as a path under the extension)
//   options  --mode=night  --paper=fog|clay  --focus (a session running)
//            --empty (a fresh profile)  --width=1440 --height=900  --full (full page)
//            --at=16:42 (the page's clock and the sample's "now", for a daytime
//            state at any hour)  --url=https://example.org (the popup's active tab)
//
// Uses the Playwright install in ../productivity-tracker (dev only, never
// shipped) and its Chromium build. Prints console errors and page errors; exits 1 if there were any.

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { sampleStorage, SAMPLE_CATEGORIES } from './sample-data.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pw = process.env.PLAYWRIGHT_MODULE || join(root, '..', 'productivity-tracker', 'node_modules', 'playwright', 'index.mjs');
const { chromium } = await import(pathToFileURL(pw).href);

const args = process.argv.slice(2);
const [page, out] = args.filter((a) => !a.startsWith('--'));
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => {
  const [k, v] = a.slice(2).split('=');
  return [k, v ?? true];
}));
if (!page || !out) { console.error('usage: node tools/shot.mjs <page> <out.png> [--mode=night] [--focus] ...'); process.exit(2); }

const isPopup = page === 'popup';
const width = Number(opt.width) || (isPopup ? 292 : 1440);
const height = Number(opt.height) || (isPopup ? 600 : 900);

// Playwright's own Chromium build, the newest one installed.
function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort() : [];
  for (const d of dirs.reverse()) {
    const exe = join(base, d, 'chrome-win64', 'chrome.exe');
    if (existsSync(exe)) return exe;
  }
  return undefined;
}

const profile = mkdtempSync(join(tmpdir(), 'daybook-shot-'));
// The extension is loaded over CDP (Extensions.loadUnpacked), not with
// --load-extension: recent Chromium ignores that flag, silently, and CDP also
// reports WHY a load fails (a missing page named in the manifest, say).
const ctx = await chromium.launchPersistentContext(profile, {
  executablePath: findChromium(),
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width, height },
  deviceScaleFactor: Number(opt.scale) || 1,
  args: ['--enable-unsafe-extension-debugging', '--no-sandbox'],
});
const errors = [];
try {
  const cdp = await ctx.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: root });
  let sw = ctx.serviceWorkers().find((w) => w.url().includes(id));
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });

  const fakeNow = opt.at ? (() => { const d = new Date(); const [h, m] = String(opt.at).split(':'); d.setHours(+h, +m || 0, 0, 0); return d; })() : new Date();
  const data = sampleStorage({ now: fakeNow, focus: !!opt.focus, empty: !!opt.empty });
  const appearance = { paper: opt.paper || 'linen', mode: opt.mode || 'light' };
  // Give onInstalled a moment to seed the defaults, then lay the sample over them.
  await new Promise((r) => setTimeout(r, 400));
  await sw.evaluate(async ({ data, appearance, extraCats, empty }) => {
    const { categories = {} } = await chrome.storage.local.get('categories');
    await chrome.storage.local.clear();
    await chrome.storage.local.set({ ...data, appearance, categories: empty ? categories : { ...categories, ...extraCats } });
  }, { data, appearance, extraCats: SAMPLE_CATEGORIES, empty: !!opt.empty });
  // Re-read the seed and fail if it did not stick, rather than shooting a page
  // in the wrong state.
  const back = await sw.evaluate(() => chrome.storage.local.get('appearance'));
  if (back.appearance?.mode !== appearance.mode) throw new Error('seed did not stick');

  const path = page === 'popup' ? 'popup/popup.html'
    : page === 'newtab' ? 'newtab/newtab.html'
    : page.startsWith('app') ? `app/app.html${page.slice(3)}`
    : page.startsWith('blocked') ? `blocked/blocked.html${page.slice(7)}`
    : page.startsWith('recap') ? `recap/recap.html${page.slice(5)}`
    : page;
  const tab = await ctx.newPage();
  tab.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  tab.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  // The page writes the theme mirror on load; seed it first so the first paint matches.
  await tab.addInitScript((a) => { try { localStorage.setItem('daybook-theme', JSON.stringify(a)); } catch (_) {} }, appearance);
  // Only the page's clock moves; the worker keeps real time.
  if (opt.at) await tab.clock.install({ time: fakeNow });
  if (opt.url) {
    await tab.addInitScript((u) => {
      const q = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async (o) => (o && o.active ? [{ id: -1, url: u }] : q(o));
    }, opt.url);
  }
  await tab.goto(`chrome-extension://${id}/${path}`);
  await tab.evaluate(() => document.fonts.ready);
  await tab.waitForTimeout(Number(opt.wait) || 700);
  await tab.screenshot({ path: out, fullPage: !!opt.full });
  console.log(`saved ${out}`);
} finally {
  await ctx.close();
  try { rmSync(profile, { recursive: true, force: true }); } catch (_) {}
}
if (errors.length) { console.log(errors.join('\n')); process.exit(1); }
