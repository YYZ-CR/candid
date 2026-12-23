// Captures the real extension, at 2x, in every state the demo video shows,
// plus the boxes of the elements the video points at (rects.json), so the
// stage can place the cursor and its overlays exactly. Sample data only, with
// Spotify and Google Calendar mocked: nothing reaches a real service.
//
//   node tools/demo/capture.mjs        writes tools/demo/out/plates/

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdtempSync, rmSync, existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { sampleStorage, SAMPLE_CATEGORIES } from '../sample-data.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'tools', 'demo', 'out', 'plates');
mkdirSync(out, { recursive: true });
const pw = process.env.PLAYWRIGHT_MODULE || join(root, '..', 'productivity-tracker', 'node_modules', 'playwright', 'index.mjs');
const { chromium } = await import(pathToFileURL(pw).href);

function findChromium() {
  const base = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort() : [];
  for (const d of dirs.reverse()) {
    const exe = join(base, d, 'chrome-win64', 'chrome.exe');
    if (existsSync(exe)) return exe;
  }
  return undefined;
}

const NOW = (() => { const d = new Date(); d.setHours(16, 42, 0, 0); return d; })();
const now = NOW.getTime();
const at = (h, m) => { const d = new Date(NOW); d.setHours(h, m, 0, 0); return d.toISOString(); };
const day = (o) => { const d = new Date(NOW); d.setDate(d.getDate() + o); return d.toISOString().slice(0, 10); };

const ART = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
  '<stop offset="0" stop-color="#C98A6B"/><stop offset="0.55" stop-color="#8FA88E"/><stop offset="1" stop-color="#4F7F5C"/></linearGradient></defs>' +
  '<rect width="128" height="128" fill="url(#g)"/><circle cx="84" cy="44" r="18" fill="#F3E9D8" opacity="0.85"/></svg>');

let playing = true;
async function routes(ctx) {
  await ctx.route('https://accounts.spotify.com/**', (r) => r.fulfill({ json: { access_token: 'fresh', refresh_token: 'r', expires_in: 3600 } }));
  await ctx.route('https://api.spotify.com/**', async (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/v1/me/player') return r.fulfill({ json: { is_playing: playing, progress_ms: 98000, item: {
      name: 'Paper Moons', duration_ms: 214000, artists: [{ name: 'The Quiet Hours' }], album: { images: [{ url: ART, width: 128 }] } } } });
    if (path.endsWith('/pause')) playing = false;
    if (path.endsWith('/play')) playing = true;
    return r.fulfill({ status: 204, body: '' });
  });
  const ev = (id, summary, start, end) => ({ id, iCalUID: id, summary, htmlLink: 'https://calendar.google.com/', start: { dateTime: start }, end: { dateTime: end } });
  await ctx.route('https://www.googleapis.com/**', async (r) => {
    const path = decodeURIComponent(new URL(r.request().url()).pathname);
    if (path.endsWith('/calendarList')) return r.fulfill({ json: { items: [{ id: 'primary-cal', primary: true, selected: true }] } });
    return r.fulfill({ json: { items: [
      { id: 'ps', iCalUID: 'ps', summary: 'Problem set 5 due', start: { date: day(0) }, end: { date: day(1) } },
      ev('su', 'Standup', at(9, 0), at(9, 15)),
      ev('rg', 'Reading group', at(16, 30), at(17, 30)),
      ev('lm', 'Lab meeting', at(18, 0), at(19, 0)),
      ev('cs', 'Call with Sam', at(20, 30), at(21, 0)),
    ] } });
  });
}

const profile = mkdtempSync(join(tmpdir(), 'candid-demo-'));
const ctx = await chromium.launchPersistentContext(profile, {
  executablePath: findChromium(), headless: true, ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2,
  args: ['--enable-unsafe-extension-debugging', '--no-sandbox'],
});
const rects = {};
const errors = [];
try {
  await routes(ctx);
  const cdp = await ctx.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: root });
  let sw = ctx.serviceWorkers().find((w) => w.url().includes(id));
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  await new Promise((r) => setTimeout(r, 400));
  // The starter categories the worker seeds on install; storage is cleared per state.
  const { categories: starter = {} } = await sw.evaluate(() => chrome.storage.local.get('categories'));

  async function seed({ mode = 'light', paper = 'linen', focus = false, connected = true } = {}) {
    const data = sampleStorage({ now: NOW, focus });
    const extra = connected ? {
      // Expiry on the page's clock (NOW), not the real one.
      spotify: { clientId: 'demo', access: 'fresh', refresh: 'r', expires: now + 864e5 },
      gcal: { clientId: 'demo', on: true, access: 'gtok', expires: now + 864e5, hint: 'primary-cal' },
    } : {};
    await sw.evaluate(async ({ data, appearance, cats, extra }) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ ...data, appearance, categories: cats, unlockedPapers: ['linen', 'fog', 'clay'], ...extra });
    }, { data, appearance: { mode, paper }, cats: { ...starter, ...SAMPLE_CATEGORIES }, extra });
    return { mode, paper };
  }

  async function openPage(path, appearance, { width = 1440, height = 900 } = {}) {
    const tab = await ctx.newPage();
    await tab.setViewportSize({ width, height });
    tab.on('console', (m) => { if (m.type() === 'error') errors.push(`${path}: ${m.text()}`); });
    tab.on('pageerror', (e) => errors.push(`${path}: ${e.message}`));
    await tab.addInitScript((a) => { try { localStorage.setItem('candid-theme', JSON.stringify(a)); localStorage.setItem('candid-nt-card', 'calendar'); } catch (_) {} }, appearance);
    await tab.clock.install({ time: NOW });
    await tab.goto(`chrome-extension://${id}/${path}`);
    await tab.evaluate(() => document.fonts.ready);
    await tab.waitForTimeout(1200);
    // No caret blink or hover leftovers in the plates.
    await tab.addStyleTag({ content: '*{caret-color:transparent!important;transition:none!important;animation:none!important}' });
    await tab.mouse.move(-10, -10);
    return tab;
  }

  async function box(tab, name, sels) {
    const r = await tab.evaluate((sels) => Object.fromEntries(Object.entries(sels).map(([k, s]) => {
      const n = document.querySelector(s); if (!n) return [k, null];
      const b = n.getBoundingClientRect(); return [k, { x: b.x, y: b.y, w: b.width, h: b.height }];
    })), sels);
    rects[name] = { ...(rects[name] || {}), ...r };
    for (const [k, v] of Object.entries(r)) if (!v) errors.push(`${name}: no element for ${k} (${sels[k]})`);
  }
  const shot = (tab, file, c) => tab.screenshot({ path: join(out, file), ...(c ? { clip: { x: c.x, y: c.y, width: c.w, height: c.h } } : {}) });

  // ── New tab, light, a working afternoon ──
  let tab = await openPage('newtab/newtab.html', await seed());
  await box(tab, 'newtab', {
    today: '#nt-today', ribbon: '#nt-today .ribbon', now: '#nt-now', name: '#nt-start-name', len45: '.nt-len[data-min="45"]',
    go: '#nt-start-go', side: '#nt-cards > section:nth-of-type(2)', rulesTab: '.nt-tab:nth-of-type(2)', music: '#nt-music',
    pause: '#nt-music .nt-music-main', clock: '#nt-clock', next: '.nt-next', top: '.nt-top', settings: '#nt-settings', hello: '#nt-hello',
  });
  await shot(tab, 'newtab.png');
  await tab.evaluate(() => document.querySelectorAll('#nt-today .ribbon-seg').forEach((s) => { s.style.visibility = 'hidden'; }));
  await shot(tab, 'newtab-ribbon-empty.png', rects.newtab.today);
  await tab.evaluate(() => document.querySelectorAll('#nt-today .ribbon-seg').forEach((s) => { s.style.visibility = ''; }));

  // Typing the session's name into the real field, one crop of the Now card per letter.
  const NAME = 'Finish lab report draft';
  const nowBox = rects.newtab.now;
  await tab.click('#nt-start-name');
  await shot(tab, 'type-00.png', nowBox);
  for (let i = 1; i <= NAME.length; i++) {
    await tab.fill('#nt-start-name', NAME.slice(0, i));
    await shot(tab, `type-${String(i).padStart(2, '0')}.png`, nowBox);
  }
  await tab.click('.nt-len[data-min="45"]');
  await tab.mouse.move(-10, -10);
  await shot(tab, 'type-45.png', nowBox);

  // The player, playing and paused (the mock follows the press).
  await shot(tab, 'music-playing.png', rects.newtab.music);
  await tab.click('#nt-music .nt-music-main');
  await tab.clock.runFor(800); await tab.waitForTimeout(500);
  await tab.mouse.move(-10, -10);
  await shot(tab, 'music-paused.png', rects.newtab.music);
  playing = true;
  await tab.close();

  // The shared card on its Rules tab.
  tab = await openPage('newtab/newtab.html', await seed());
  await tab.click('.nt-tab:nth-of-type(2)');
  await tab.mouse.move(-10, -10); await tab.waitForTimeout(300);
  await box(tab, 'rules', { side: '#nt-cards > section:nth-of-type(2)' });
  await shot(tab, 'newtab-rules.png');
  await tab.close();

  // Focus: the same name, running, and its clock a second at a time.
  tab = await openPage('newtab/newtab.html', await seed({ focus: true }));
  await box(tab, 'focus', { clock: '#nt-f-clock', name: '#nt-f-name', bar: '.nt-f-bar', meta: '#nt-f-meta', focus: '#nt-focus' });
  await shot(tab, 'focus.png');
  // Pause on a whole second of the page's clock, then step it a second at a time.
  await tab.clock.pauseAt(Math.ceil((await tab.evaluate(() => Date.now()) + 500) / 1000) * 1000);
  for (let s = 0; s <= 8; s++) {
    await tab.clock.runFor(1000); await tab.waitForTimeout(60);
    await shot(tab, `focus-tick-${s}.png`, rects.focus.focus);
  }
  await tab.close();

  // A distraction, blocked during that session.
  tab = await openPage('blocked/blocked.html?d=youtube.com&r=focus', await seed({ focus: true }));
  await box(tab, 'blocked', { allow: 'button' });
  await shot(tab, 'blocked.png');
  await tab.close();

  // Progress: the year grid, and the same grid with nothing in it, for the reveal.
  tab = await openPage('app/app.html#progress', await seed());
  // The whole page, so the camera can travel down to the year; boxes in page coordinates.
  rects.progress = await tab.evaluate(() => {
    const b = (n) => { const r = n.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }; };
    const grid = document.querySelector('.pp-year-grid');
    return { page: { x: 0, y: 0, w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight },
      grid: b(grid), year: b(grid.closest('.card')), streak: b(document.querySelector('.card')) };
  });
  await tab.screenshot({ path: join(out, 'progress.png'), fullPage: true });
  await tab.evaluate(() => document.querySelectorAll('.pp-year-grid .yd').forEach((d) => { d.className = d.className.replace(/\blv\d\b/g, 'lv0'); }));
  await tab.screenshot({ path: join(out, 'progress-empty.png'), fullPage: true });
  await tab.close();

  // Papers.
  for (const paper of ['fog', 'clay']) {
    tab = await openPage('newtab/newtab.html', await seed({ paper }));
    await shot(tab, `newtab-${paper}.png`);
    await tab.close();
  }

  // Settings, light then night, and the new tab at night.
  tab = await openPage('app/app.html#settings', await seed());
  await box(tab, 'settings', { night: '[data-fk="mode-night"]' });
  await shot(tab, 'settings.png');
  await tab.close();
  tab = await openPage('app/app.html#settings', await seed({ mode: 'night' }));
  await shot(tab, 'settings-night.png');
  await tab.close();
  tab = await openPage('newtab/newtab.html', await seed({ mode: 'night' }));
  await shot(tab, 'newtab-night.png');
  await tab.close();

  // The popup, on a productive site.
  const ap = await seed();
  tab = await ctx.newPage();
  await tab.setViewportSize({ width: 292, height: 600 });
  await tab.addInitScript((a) => { try { localStorage.setItem('candid-theme', JSON.stringify(a)); } catch (_) {} }, ap);
  await tab.addInitScript(() => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async (o) => (o && o.active ? [{ id: -1, url: 'https://github.com/' }] : q(o)); });
  await tab.clock.install({ time: NOW });
  await tab.goto(`chrome-extension://${id}/popup/popup.html`);
  await tab.evaluate(() => document.fonts.ready); await tab.waitForTimeout(1000);
  await shot(tab, 'popup.png');
  await tab.close();

  writeFileSync(join(out, 'rects.json'), JSON.stringify({ viewport: { w: 1440, h: 900 }, scale: 2, rects }, null, 1));
  console.log(`plates in ${out}`);
} finally {
  await ctx.close();
  try { rmSync(profile, { recursive: true, force: true }); } catch (_) {}
}
if (errors.length) { console.log(errors.join('\n')); process.exit(1); }
