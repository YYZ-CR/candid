// Renders the stage frame by frame into tools/demo/out/.
//
//   node tools/demo/render.mjs --stills=1,6.5,12      PNG stills at those seconds
//   node tools/demo/render.mjs [--fps=60] [--from=0 --to=39]   the film (video only), candid-video.mp4
//
// Needs capture.mjs to have run first, and ffmpeg on the PATH.

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const out = join(here, 'out');
mkdirSync(out, { recursive: true });
const pw = process.env.PLAYWRIGHT_MODULE || join(root, '..', 'productivity-tracker', 'node_modules', 'playwright', 'index.mjs');
const { chromium } = await import(pathToFileURL(pw).href);
const opt = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));

function findChromium() {
  const base = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort() : [];
  for (const d of dirs.reverse()) { const exe = join(base, d, 'chrome-win64', 'chrome.exe'); if (existsSync(exe)) return exe; }
  return undefined;
}

const rects = JSON.parse(readFileSync(join(out, 'plates', 'rects.json'), 'utf8'));
const browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--allow-file-access-from-files'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript((r) => { window.RECTS = r; }, rects);
await page.goto(pathToFileURL(join(here, 'stage.html')).href);
await page.evaluate(() => window.ready);
if (errors.length) { console.log(errors.join('\n')); await browser.close(); process.exit(1); }
const frame = page.locator('#frame');
const duration = await page.evaluate(() => window.DURATION);
writeFileSync(join(out, 'events.json'), JSON.stringify(await page.evaluate(() => window.EVENTS)));

if (opt.stills) {
  for (const s of String(opt.stills).split(',').map(Number)) {
    await page.evaluate((t) => window.render(t), s);
    await frame.screenshot({ path: join(out, `still-${s.toFixed(2)}.png`) });
  }
  console.log(`stills in ${out}`);
} else {
  const fps = Number(opt.fps) || 60;
  const from = Number(opt.from) || 0, to = Number(opt.to) || duration;
  const file = join(out, opt.out || 'candid-video.mp4');
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'] });
  const n = Math.round((to - from) * fps);
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    await page.evaluate((t) => window.render(t), from + i / fps);
    const buf = await frame.screenshot({ type: 'png' });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if (i % 120 === 0) console.log(`frame ${i}/${n} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  console.log(`wrote ${file}`);
}
if (errors.length) console.log(errors.join('\n'));
await browser.close();
