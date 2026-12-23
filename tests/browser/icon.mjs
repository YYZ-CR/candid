// The live toolbar icon: the real worker repaints it as today's focus moves.
// Reads back the tooltip and the pixels it drew, since a headless browser has
// no toolbar to screenshot.
import { open, scratch } from './launch.mjs';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const { sw, errors, close } = await open({ path: 'app/app.html#settings', empty: true });
const today = await sw.evaluate(() => `tracking_${dateKey(new Date())}`);
const set = (o) => sw.evaluate((o) => chrome.storage.local.set(o), o);
const settle = () => new Promise((r) => setTimeout(r, 300));
const state = () => sw.evaluate(async () => ({ tone: iconShown, title: await chrome.action.getTitle({}) }));

try {
  await sw.evaluate(() => updateIcon()); await settle();
  let s = await state();
  ok(s.tone === 'none' && /not enough/.test(s.title), `fresh profile is plain (${JSON.stringify(s)})`);

  // 5 minutes scored is under the 10-minute floor: still plain.
  await set({ [today]: { 'github.com': 300 } }); await settle();
  ok((await state()).tone === 'none', 'under 10 minutes scored stays plain');

  // 40 min productive: at goal.
  await set({ [today]: { 'github.com': 2400 } }); await settle();
  s = await state();
  ok(s.tone === 'goal' && s.title === 'Candid: 100% focused today, goal 60%', `at goal (${JSON.stringify(s)})`);

  // 30 productive, 25 distracting: 55%, within 15 points of 60.
  await set({ [today]: { 'github.com': 1800, 'youtube.com': 1500 } }); await settle();
  ok((await state()).tone === 'near', 'just under the goal is amber');

  // 10 productive, 40 distracting: 20%.
  await set({ [today]: { 'github.com': 600, 'youtube.com': 2400 } }); await settle();
  ok((await state()).tone === 'low', 'well under the goal is terracotta');

  // Lowering the goal to 20 repaints without new browsing.
  await set({ productivitySettings: { threshold: 20 } }); await settle();
  ok((await state()).tone === 'goal', 'changing the goal repaints');

  // Recategorising repaints too: youtube.com as productive makes it 100%.
  const { categories } = await sw.evaluate(() => chrome.storage.local.get('categories'));
  await set({ productivitySettings: { threshold: 60 }, categories: { ...categories, 'youtube.com': 'productive' } }); await settle();
  ok((await state()).title.startsWith('Candid: 100%'), 'changing a category repaints');

  // The pixels: the corner is transparent, the square's edge is the tone, the c's left
  // side is the letter, and its opening on the right shows the tone.
  const px = await sw.evaluate(async () => {
    const out = {};
    for (const t of Object.keys(ICON_TONES)) {
      const d = drawIcon(32, t).data, at = (x, y) => [...d.slice((y * 32 + x) * 4, (y * 32 + x) * 4 + 4)];
      const c = new OffscreenCanvas(32, 32); c.getContext('2d').putImageData(drawIcon(32, t), 0, 0);
      const b = await c.convertToBlob();
      out[t] = { corner: at(0, 0), edge: at(16, 1), letter: at(9, 16), gap: at(24, 16),
        png: btoa(String.fromCharCode(...new Uint8Array(await b.arrayBuffer()))) };
    }
    return out;
  });
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const tones = await sw.evaluate(() => ({ ...ICON_TONES, letter: ICON_C.letter }));
  for (const [t, p] of Object.entries(px)) {
    ok(p.corner[3] === 0, `${t}: corner transparent`);
    ok(hex(tones[t]).every((v, i) => Math.abs(v - p.edge[i]) <= 2), `${t}: square is ${tones[t]} (${p.edge})`);
    ok(hex(tones.letter).every((v, i) => Math.abs(v - p.letter[i]) <= 2), `${t}: the c is the letter colour (${p.letter})`);
    ok(hex(tones[t]).every((v, i) => Math.abs(v - p.gap[i]) <= 2), `${t}: the c is open on the right (${p.gap})`);
    writeFileSync(join(scratch, `live-${t}-32.png`), Buffer.from(p.png, 'base64'));
  }
  ok(!errors.length, errors.join('\n'));
} finally {
  console.log(`${pass} passed, ${fail} failed. Drawn icons: ${scratch}`);
  await close();
  process.exitCode = fail ? 1 : 0;
}
