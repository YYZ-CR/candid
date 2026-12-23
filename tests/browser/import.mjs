// Drives Settings > Your data for real: old-style import (twice), export,
// two-step clear, and re-import of the export.
import { open, scratch } from './launch.mjs';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const here = scratch;
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; } else { fail++; console.log('FAIL', msg); } };
const dk = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return dk(d); };
const Y1 = day(1), Y2 = day(2);

const { tab, sw, errors, close } = await open({ path: 'app/app.html#settings' });
const get = (k) => sw.evaluate((k) => chrome.storage.local.get(k), k);
const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
const before = await get(null);

const old = { app: 'focus', schemaVersion: 1, exportedAt: new Date().toISOString(), data: {
  coins: 500, ownedCosmetics: ['tophat'], junkKey: 'x', tracking_garbage: { 'a.com': 1 },
  [`tracking_${Y1}`]: { 'github.com': 10 },                       // smaller than local: local kept
  [`hourly_${Y1}`]: { 9: { 'github.com': 10 } },
  [`tracking_${Y2}`]: { 'github.com': 90000, 'example.org': 10000 }, // larger: replaces, never sums
  [`hourly_${Y2}`]: { 10: { 'github.com': 90000, 'example.org': 10000 } },
  'tracking_2019-03-04': { 'example.org': 3600, 'github.com': 600 },
  'hourly_2019-03-04': { 10: { 'example.org': 3600, 'github.com': 600 } },
  'tracking_2019-03-05': { 'a.com': -5 },                         // negative: rejected
  'tracking_2019-02-30': { 'a.com': 5 },                          // not a date: rejected
  'hourly_2019-03-06': { 25: { 'a.com': 5 } },                    // hour 25: rejected
  categories: { 'example.org': 'productive', 'youtube.com': 'productive', 'bad.com': 'weird' },
  productivitySettings: { threshold: 70, bankEnabled: true },
  rules: [{ kind: 'before', site: 'x.com', hour: 9 }],            // only taken from a Candid file
  appearance: { paper: 'clay', mode: 'night' },
} };
const oldPath = join(here, 'old-backup.json');
writeFileSync(oldPath, JSON.stringify(old));

async function importFile(path) {
  await tab.setInputFiles('#se-import-file', path);
  await tab.waitForFunction(() => { const t = document.querySelector('.data-msg')?.textContent || ''; return t && !t.startsWith('Importing'); });
  await tab.waitForTimeout(300);
  return tab.textContent('.data-msg');
}

let msg = await importFile(oldPath);
console.log('first import:', msg);
ok(msg === 'Imported 2 days and 2 sites.', 'first import message');
let st = await get(null);
ok(!('coins' in st) && !('ownedCosmetics' in st) && !('junkKey' in st) && !('tracking_garbage' in st), 'junk ignored');
ok(sum(st[`tracking_${Y1}`]) === sum(before[`tracking_${Y1}`]) && sum(before[`tracking_${Y1}`]) > 10, 'smaller overlapping day left alone');
ok(sum(st[`tracking_${Y2}`]) === 100000, 'larger overlapping day replaced, not summed');
ok(st['hourly_2019-03-04']?.[10]?.['example.org'] === 3600 && sum(st['tracking_2019-03-04']) === 4200, 'new day landed');
ok(!('tracking_2019-03-05' in st) && !('tracking_2019-02-30' in st) && !('hourly_2019-03-06' in st), 'invalid days rejected');
ok(st.categories['example.org'] === 'productive' && st.categories['youtube.com'] === 'productive' && !('bad.com' in st.categories), 'categories');
ok(st.categories['github.com'] === 'productive' && Object.keys(st.categories).length === Object.keys(before.categories).length + 1, 'other categories kept');
ok(JSON.stringify(st.productivitySettings) === '{"threshold":70}', 'threshold only: ' + JSON.stringify(st.productivitySettings));
ok(st.rules.length === before.rules.length && st.appearance.mode === 'light', 'rules and appearance not taken from an old backup');
ok(await tab.textContent('.goal-value') === '70%', 'page repainted the goal');

const snap = JSON.stringify(await get(null));
msg = await importFile(oldPath);
console.log('second import:', msg);
ok(msg === 'Everything in that file is already here.', 'second import message');
ok(JSON.stringify(await get(null)) === snap, 'second import changed nothing');

// Export, then clear, then import the export back.
const [dl] = await Promise.all([tab.waitForEvent('download'), tab.click('[data-fk="export"]')]);
ok(dl.suggestedFilename() === `candid-backup-${day(0)}.json`, 'export filename ' + dl.suggestedFilename());
const expPath = join(here, 'export.json');
await dl.saveAs(expPath);
const exp = JSON.parse(readFileSync(expPath, 'utf8'));
ok(exp.app === 'candid' && !('_session' in exp.data) && exp.data.rules?.length === 4, 'export shape');

await tab.click('[data-fk="clear"]');
ok((await tab.textContent('.clear-row')).includes('Delete all history? This cannot be undone.'), 'confirm step shown');
await tab.click('[data-fk="clear-cancel"]');
ok(Object.keys(await get(null)).some((k) => k.startsWith('tracking_')), 'cancel keeps history');
await tab.click('[data-fk="clear"]');
await tab.click('[data-fk="clear-delete"]');
await tab.waitForTimeout(300);
st = await get(null);
const daysLeft = Object.keys(st).filter((k) => /^(tracking|hourly)_/.test(k));
ok(daysLeft.length === 0 && !('focusHistory' in st), 'history cleared, left: ' + daysLeft.slice(0, 3));
ok(st.rules?.length === 4 && st.categories && st.productivitySettings?.threshold === 70, 'settings and rules kept');
console.log('clear:', await tab.textContent('.data-msg'));

// Change the paper in the export so the Candid-only keys are visibly taken.
// Marked as a Daybook file, the old name, which must still be read as one of ours.
exp.app = 'daybook';
exp.data.appearance = { paper: 'fog', mode: 'light' };
exp.data.rules.push({ id: 'zz', kind: 'limit', site: 'reddit.com', minutes: 9999 }); // invalid minutes: dropped
writeFileSync(expPath, JSON.stringify(exp));
msg = await importFile(expPath);
console.log('candid import:', msg);
st = await get(null);
const expDays = new Set(Object.keys(exp.data).filter((k) => /^(tracking|hourly)_/.test(k)).map((k) => k.slice(-10))).size;
ok(msg.startsWith(`Imported ${expDays} days`), `restored all ${expDays} days`);
ok(st.focusHistory?.length === exp.data.focusHistory.length, 'focusHistory restored');
ok(st.appearance.paper === 'fog' && st.rules.length === 4, 'appearance taken, bad rule dropped');
ok(await tab.evaluate(() => document.documentElement.dataset.paper) === 'fog', 'theme applied live');

await close();
console.log(`${pass} passed, ${fail} failed`, errors.length ? errors : 'no page errors');
process.exit(fail || errors.length ? 1 : 0);
