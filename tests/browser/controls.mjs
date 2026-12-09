// The themed controls in lib/ui.js, driven for real on the Progress page's
// add-rule form: open by mouse and keyboard, pick, close, and the rule they save.
// Screenshots of each open menu go to the throwaway folder printed at the end.
import { open, scratch } from './launch.mjs';
import { join } from 'node:path';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const mode = process.argv.includes('--night') ? 'night' : 'light';
const { tab, sw, errors, close } = await open({ path: 'app/app.html#progress', mode, extra: { rules: [] } });
const shot = (n) => tab.screenshot({ path: join(scratch, `${n}-${mode}.png`), clip: { x: 540, y: 180, width: 860, height: 520 } });
const rules = async () => (await sw.evaluate(() => chrome.storage.local.get('rules'))).rules || [];
const menuOpen = (sel) => tab.$eval(sel, (b) => b.getAttribute('aria-expanded') === 'true');

try {
  // Hour, by mouse: opens as a grid, picks, closes.
  await tab.click('.pp-f-hour');
  ok(await menuOpen('.pp-f-hour'), 'hour menu opens on click');
  ok((await tab.$$('.dd-grid [role="option"]')).length === 24, 'hour menu has 24 hours');
  await shot('hour-open');
  await tab.click('.dd-grid [role="option"][data-v="9"]');
  ok(!(await menuOpen('.pp-f-hour')), 'hour menu closes after a pick');
  ok((await tab.textContent('.pp-f-hour .dd-text')) === '9 am', 'hour shows 9 am');

  // Click outside closes without changing.
  await tab.click('.pp-f-hour'); await tab.mouse.click(10, 10);
  ok(!(await menuOpen('.pp-f-hour')), 'outside click closes');
  ok((await tab.textContent('.pp-f-hour .dd-text')) === '9 am', 'outside click keeps the value');

  // Kind, by keyboard: ArrowDown opens, ArrowDown twice moves to Daily limit, Enter picks.
  await tab.focus('.pp-f-kind');
  await tab.keyboard.press('ArrowDown');
  ok(await menuOpen('.pp-f-kind'), 'kind opens on ArrowDown');
  await shot('kind-open');
  await tab.keyboard.press('ArrowDown'); await tab.keyboard.press('ArrowDown'); await tab.keyboard.press('Enter');
  ok(!(await menuOpen('.pp-f-kind')), 'Enter closes');
  ok((await tab.textContent('.pp-f-kind .dd-text')) === 'Daily limit', 'keyboard picked Daily limit');
  ok(await tab.evaluate(() => document.activeElement.classList.contains('pp-f-kind')), 'focus returns to the button');
  ok((await tab.$$('.stp')).length === 1, 'limit layout shows the minutes stepper');

  // Escape closes and keeps the value.
  await tab.keyboard.press('Enter'); await tab.keyboard.press('ArrowUp'); await tab.keyboard.press('Escape');
  ok(!(await menuOpen('.pp-f-kind')) && (await tab.textContent('.pp-f-kind .dd-text')) === 'Daily limit', 'Escape cancels');

  // Stepper: plus snaps to the step, typing works, arrow keys step.
  await tab.click('.stp-btn[aria-label^="More"]');
  ok((await tab.inputValue('.stp-input')) === '35', 'plus goes 30 to 35');
  await tab.fill('.stp-input', '32'); await tab.click('.stp-btn[aria-label^="More"]');
  ok((await tab.inputValue('.stp-input')) === '35', 'plus snaps 32 to 35');
  await tab.click('.stp-btn[aria-label^="Fewer"]'); await tab.click('.stp-btn[aria-label^="Fewer"]');
  ok((await tab.inputValue('.stp-input')) === '25', 'minus twice goes 35 to 25');
  await tab.fill('.stp-input', '1'); await tab.click('.stp-btn[aria-label^="Fewer"]');
  ok((await tab.inputValue('.stp-input')) === '1', 'minus stops at the minimum');

  // Suggestions: focus shows them, typing filters, a click fills the field.
  await tab.fill('.stp-input', '20');
  await tab.click('.pp-f-site');
  ok(await tab.$eval('.dd-suggest', (m) => !m.hidden), 'suggestions open on focus');
  await tab.type('.pp-f-site', 'red');
  const labels = await tab.$$eval('.dd-suggest [role="option"]', (os) => os.map((o) => o.dataset.v));
  ok(labels.length >= 1 && labels.every((v) => v.includes('red')), `typing filters (${labels})`);
  await shot('suggest-open');
  await tab.click('.dd-suggest [role="option"][data-v="reddit.com"]');
  ok((await tab.inputValue('.pp-f-site')) === 'reddit.com', 'a click fills the field');
  ok(await tab.$eval('.dd-suggest', (m) => m.hidden), 'suggestions close after a pick');

  // The rule the form saves comes from these controls.
  await tab.click('.pp-form button[type="submit"]'); await tab.waitForTimeout(400);
  const r = (await rules()).at(-1);
  ok(r && r.kind === 'limit' && r.site === 'reddit.com' && r.minutes === 20, `saved ${JSON.stringify(r)}`);

  // Sessions layout: hour then count, saved as such.
  await tab.click('.pp-f-kind'); await tab.click('.dd-menu [role="option"][data-v="sessions"]');
  await tab.click('.pp-f-hour'); await tab.click('.dd-grid [role="option"][data-v="11"]');
  await tab.click('.stp-btn[aria-label^="More"]');
  await tab.click('.pp-form button[type="submit"]'); await tab.waitForTimeout(400);
  const s2 = (await rules()).at(-1);
  ok(s2 && s2.kind === 'sessions' && s2.hour === 11 && s2.count === 3, `saved ${JSON.stringify(s2)}`);
  ok(!errors.length, errors.join('\n'));
} finally {
  console.log(`${pass} passed, ${fail} failed. Screenshots: ${scratch}`);
  await close();
  process.exitCode = fail ? 1 : 0;
}
