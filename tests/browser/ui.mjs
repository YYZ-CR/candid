import { open, scratch } from './launch.mjs';
import { join } from 'node:path';
const out = (n) => join(scratch, n);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const dk = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const y = new Date(); y.setDate(y.getDate() - 1); const Y1 = dk(y);

// Today: yesterday with 20 sites, show all, cycle a chip.
{
  const { sw, tab, errors, close } = await open({ path: 'app/app.html#today' });
  await sw.evaluate(async (Y1) => {
    const k = `tracking_${Y1}`; const t = (await chrome.storage.local.get(k))[k];
    for (let i = 0; i < 12; i++) t[`site${i}.example.com`] = 60 * (i + 1);
    await chrome.storage.local.set({ [k]: t });
  }, Y1);
  await tab.click('[data-fk="nav-prev"]'); await tab.waitForTimeout(300);
  ok(await tab.locator('.site-row').count() === 12, 'top 12 shown');
  ok((await tab.textContent('.show-all')) === 'Show all 21', 'show all label');
  await tab.click('.show-all'); await tab.waitForTimeout(200);
  ok(await tab.locator('.site-row').count() === 21, 'all shown');
  await tab.click('[data-fk="cat:wikipedia.org"]'); await tab.waitForTimeout(500);
  ok((await sw.evaluate(() => chrome.storage.local.get('categories'))).categories['wikipedia.org'] === 'productive', 'cycle neutral to productive');
  ok((await tab.textContent('[data-fk="cat:wikipedia.org"]')) === 'Productive', 'chip repainted');
  ok(await tab.evaluate(() => document.activeElement?.dataset.fk) === 'cat:wikipedia.org', 'focus kept on chip');
  await tab.click('[data-fk="cat:github.com"]'); await tab.waitForTimeout(500);
  ok((await tab.textContent('[data-fk="cat:github.com"]')) === 'Distracting', 'productive to distracting');
  await tab.screenshot({ path: out('today-showall.png'), fullPage: true });
  // Routing: progress then sites, title and aria-current.
  await tab.click('.nav-link[data-page="progress"]'); await tab.waitForTimeout(300);
  ok(await tab.title() === 'Daybook: Progress', 'title progress');
  await tab.screenshot({ path: out('progress-fallback.png') });
  await tab.click('.nav-link[data-page="today"]'); await tab.waitForTimeout(400);
  ok((await tab.textContent('.page-title')) === 'Today', 'nav back to Today opens today');
  console.log('after return, title:', await tab.textContent('.page-title'));
  ok(await tab.getAttribute('.nav-link[data-page="today"]', 'aria-current') === 'page', 'aria-current');
  await close();
  if (errors.length) { fail++; console.log(errors); }
}
// Sites: sort an unsorted site, add one, bad add, remove one, search.
{
  const { sw, tab, errors, close } = await open({ path: 'app/app.html#sites' });
  const cats = () => sw.evaluate(() => chrome.storage.local.get('categories')).then((r) => r.categories);
  await tab.click('[data-fk="u-n:wikipedia.org"]'); await tab.waitForTimeout(300);
  ok((await cats())['wikipedia.org'] === 'neutral', 'unsorted to neutral');
  ok(await tab.locator('.unsorted-row').count() === 1, 'left the unsorted list');
  await tab.fill('[data-fk="add-domain"]', 'not a site'); await tab.click('[data-fk="add-btn"]');
  ok((await tab.textContent('.add-msg')).startsWith('That does not look'), 'bad add message');
  await tab.fill('[data-fk="add-domain"]', 'https://www.Example.ORG/path'); await tab.click('[data-fk="add-cat:unproductive"]');
  await tab.click('[data-fk="add-btn"]'); await tab.waitForTimeout(300);
  ok((await cats())['example.org'] === 'unproductive', 'add cleans domain');
  ok((await tab.textContent('.add-msg')) === 'Added example.org as distracting.', 'add message');
  await tab.click('[data-fk="rm:youtube.com"]'); await tab.waitForTimeout(300);
  ok(!('youtube.com' in await cats()), 'remove deletes key');
  ok(await tab.locator('.unsorted-row').count() === 2, 'removed site with time is unsorted again');
  await tab.click('[data-fk="seg-unproductive:github.com"]'); await tab.waitForTimeout(300);
  ok((await cats())['github.com'] === 'unproductive', 'segmented control');
  await tab.fill('[data-fk="search"]', 'goog'); await tab.waitForTimeout(100);
  ok(await tab.locator('.your-row').count() === 6, 'search filters: ' + await tab.locator('.your-row').count());
  await tab.screenshot({ path: out('sites-after.png'), fullPage: true });
  await close();
  if (errors.length) { fail++; console.log(errors); }
}
// Settings on a fresh profile: locked papers; mode switch applies live.
{
  const { tab, errors, close } = await open({ path: 'app/app.html#settings', empty: true });
  ok(await tab.locator('.paper.is-locked').count() === 2, 'two locked papers');
  ok((await tab.textContent('[data-fk="paper-clay"]')).includes('Unlocks at a 8-week streak') || (await tab.textContent('[data-fk="paper-clay"]')).includes('8-week'), 'clay lock note');
  await tab.click('[data-fk="mode-night"]'); await tab.waitForTimeout(300);
  ok(await tab.evaluate(() => document.documentElement.dataset.mode) === 'night', 'night applied');
  await tab.click('[data-fk="mode-light"]'); await tab.waitForTimeout(300);
  await tab.screenshot({ path: out('settings-empty.png'), fullPage: true });
  await close();
  if (errors.length) { fail++; console.log(errors); }
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
