// Shared launch block for the browser tests, the same as tools/shot.mjs: the real
// extension over CDP in Playwright's own Chromium, seeded with sample data.
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Fixtures and screenshots go to a throwaway folder, never into the repo.
export const scratch = mkdtempSync(join(tmpdir(), 'daybook-test-'));
const { sampleStorage, SAMPLE_CATEGORIES } = await import(pathToFileURL(join(root, 'tools', 'sample-data.mjs')).href);
const { chromium } = await import(pathToFileURL(join(root, '..', 'productivity-tracker', 'node_modules', 'playwright', 'index.mjs')).href);

function findChromium() {
  const base = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort() : [];
  for (const d of dirs.reverse()) {
    const exe = join(base, d, 'chrome-win64', 'chrome.exe');
    if (existsSync(exe)) return exe;
  }
}

export async function open({ path, empty = false, mode = 'light', paper = 'linen', width = 1440, height = 900, extra = null, before = null }) {
  const profile = mkdtempSync(join(tmpdir(), 'daybook-drive-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(), headless: true, ignoreDefaultArgs: ['--disable-extensions'],
    viewport: { width, height }, deviceScaleFactor: 1, args: ['--enable-unsafe-extension-debugging', '--no-sandbox'],
  });
  const cdp = await ctx.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: root });
  let sw = ctx.serviceWorkers().find((w) => w.url().includes(id));
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  const data = sampleStorage({ empty });
  const appearance = { paper, mode };
  await new Promise((r) => setTimeout(r, 400));
  await sw.evaluate(async ({ data, appearance, extraCats, empty, extra }) => {
    const { categories = {} } = await chrome.storage.local.get('categories');
    await chrome.storage.local.clear();
    await chrome.storage.local.set({ ...data, appearance, categories: empty ? categories : { ...categories, ...extraCats }, ...(extra || {}) });
  }, { data, appearance, extraCats: SAMPLE_CATEGORIES, empty, extra });
  // before(ctx): for routes that must be in place before the page first loads.
  if (before) await before(ctx);
  const errors = [];
  const tab = await ctx.newPage();
  tab.on('console', (m) => { if (m.type() === 'error' && !/ERR_FILE_NOT_FOUND/.test(m.text())) errors.push(`console: ${m.text()}`); });
  tab.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await tab.addInitScript((a) => { try { localStorage.setItem('daybook-theme', JSON.stringify(a)); } catch (_) {} }, appearance);
  await tab.goto(`chrome-extension://${id}/${path}`);
  await tab.evaluate(() => document.fonts.ready);
  await tab.waitForTimeout(700);
  const close = async () => { await ctx.close(); try { rmSync(profile, { recursive: true, force: true }); } catch (_) {} };
  return { ctx, sw, tab, errors, close, id };
}
