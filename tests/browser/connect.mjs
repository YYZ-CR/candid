// Spotify and Google Calendar on the new tab and in Settings, against mocked
// endpoints: the real sign-in windows cannot run headless, so the test starts
// from stored tokens. Covers the refresh of an expired Spotify token, the
// controls, today's events (declined, cancelled, duplicate and hidden-calendar
// events left out), export leaving tokens out, and disconnecting.
// SHOTS=<folder> also saves screenshots there.
import { open, scratch } from './launch.mjs';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const shots = process.env.SHOTS;
const shot = async (tab, name) => { if (shots) await tab.screenshot({ path: join(shots, name) }); };

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ART = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#6E9B7A"/></svg>');

const seen = [];
let playing = true;
let idle = false;
// Every request to the three hosts is answered here; none reach the real services.
async function routes(ctx) {
  await ctx.route('https://accounts.spotify.com/**', async (r) => {
    const body = new URLSearchParams(r.request().postData() || '');
    seen.push(`token ${body.get('grant_type')} ${body.get('refresh_token')} ${body.get('client_id')}`);
    await r.fulfill({ json: { access_token: 'fresh', refresh_token: 'r2', expires_in: 3600 } });
  });
  await ctx.route('https://api.spotify.com/**', async (r) => {
    const req = r.request(), path = new URL(req.url()).pathname;
    seen.push(`${req.method()} ${path} ${req.headers().authorization}`);
    if (req.headers().authorization !== 'Bearer fresh') return r.fulfill({ status: 401, json: {} });
    if (path === '/v1/me/player' && idle) return r.fulfill({ status: 204, body: '' });
    if (path === '/v1/me/player') return r.fulfill({ json: { is_playing: playing, progress_ms: 60000, item: { name: 'Slow Song', duration_ms: 240000, artists: [{ name: 'A Band' }, { name: 'Guest' }], album: { images: [{ url: ART, width: 640 }, { url: ART, width: 64 }] } } } });
    if (path === '/v1/me/player/pause') playing = false;
    if (path === '/v1/me/player/play') playing = true;
    return r.fulfill({ status: 204, body: '' });
  });
  const ev = (id, summary, start, end, more = {}) => ({ id, iCalUID: id, summary, htmlLink: `https://calendar.google.com/e/${id}`,
    start: { dateTime: iso(start) }, end: { dateTime: iso(end) }, ...more });
  await ctx.route('https://www.googleapis.com/**', async (r) => {
    const path = decodeURIComponent(new URL(r.request().url()).pathname);
    seen.push(`GET ${path}`);
    if (r.request().headers().authorization !== 'Bearer gtok') return r.fulfill({ status: 401, json: {} });
    if (path.endsWith('/calendarList')) return r.fulfill({ json: { items: [
      { id: 'me@example.com', primary: true, selected: true }, { id: 'team', selected: true }, { id: 'hidden', selected: false }] } });
    if (path.includes('/calendars/me@example.com/')) return r.fulfill({ json: { items: [
      ev('later', 'Lab meeting', now + 3600e3, now + 7200e3),
      ev('past', 'Standup', now - 7200e3, now - 3600e3),
      ev('now', 'Reading group', now - 600e3, now + 1200e3),
      { id: 'hol', iCalUID: 'hol', summary: 'Holiday', start: { date: '2026-01-01' }, end: { date: '2026-01-02' } },
      ev('no', 'Declined thing', now + 100, now + 200, { attendees: [{ self: true, responseStatus: 'declined' }] }),
      ev('gone', 'Cancelled thing', now + 100, now + 200, { status: 'cancelled' }),
    ] } });
    if (path.includes('/calendars/team/')) return r.fulfill({ json: { items: [ev('now', 'Reading group', now - 600e3, now + 1200e3)] } });
    return r.fulfill({ json: { items: [ev('x', 'From a hidden calendar', now, now + 60e3)] } });
  });
}
const { ctx, tab, sw, errors, close } = await open({ path: 'newtab/newtab.html', extra: {
  spotify: { clientId: 'spot-id', access: 'expired', refresh: 'r1', expires: now - 1000 },
  gcal: { clientId: 'goog-id', on: true, access: 'gtok', expires: now + 3600e3 },
}, before: routes });

const settle = (ms = 700) => tab.waitForTimeout(ms);
try {
  await settle(1200);

  // ── Spotify ──
  ok(await tab.isVisible('#nt-music'), 'player shows when connected');
  ok((await tab.textContent('.nt-music-title')) === 'Slow Song', 'song title');
  ok((await tab.textContent('.nt-music-artist')) === 'A Band, Guest', 'artists joined');
  ok(seen.includes('token refresh_token r1 spot-id'), 'expired token refreshed with the stored refresh token');
  const { spotify } = await sw.evaluate(() => chrome.storage.local.get('spotify'));
  ok(spotify.access === 'fresh' && spotify.refresh === 'r2' && spotify.clientId === 'spot-id', `rotated tokens stored (${JSON.stringify(spotify)})`);
  ok(!seen.some((s) => s.includes('Bearer expired')), 'the expired token is never sent');
  const bar = await tab.evaluate(() => parseFloat(document.querySelector('.nt-music-bar')?.style.width));
  ok(bar >= 25 && bar < 30, `progress line about a quarter in (${bar}%)`);
  await shot(tab, 'newtab-1440.png');

  await tab.click('.nt-music-btn[aria-label="Pause"]');
  await settle(1000);
  ok(seen.some((s) => s.startsWith('PUT /v1/me/player/pause')), 'pause sent');
  ok(await tab.isVisible('.nt-music-btn[aria-label="Play"]'), 'shows play once paused');
  await tab.click('.nt-music-btn[aria-label="Next"]');
  await settle(300);
  ok(seen.some((s) => s.startsWith('POST /v1/me/player/next')), 'next sent');

  // ── Calendar: in the rules card, behind its tabs ──
  ok((await tab.textContent('#nt-rules .nt-tab[aria-pressed="true"]')) === 'Calendar', 'calendar tab open by default');
  const rows = await tab.$$eval('#nt-rules .nt-cal-row', (rs) => rs.map((r) => ({ when: r.children[0].textContent, title: r.children[1].textContent, cls: r.className })));
  ok(JSON.stringify(rows.map((r) => r.title)) === JSON.stringify(['Holiday', 'Standup', 'Reading group', 'Lab meeting']),
    `today's events, all-day first, no declined, cancelled or duplicate (${rows.map((r) => r.title)})`);
  ok(rows[0].when === 'All day', 'all-day label');
  ok(/is-done/.test(rows[1].cls) && /is-now/.test(rows[2].cls) && rows[2].when === 'Now', 'past dimmed, current marked now');
  ok(/^NextLab meeting at /.test(await tab.textContent('.nt-totals .nt-next')), 'next event named beside the totals');
  ok(!seen.some((s) => s.includes('/calendars/hidden/')), 'a calendar switched off in Google is not read');
  const { gcal } = await sw.evaluate(() => chrome.storage.local.get('gcal'));
  ok(gcal.hint === 'me@example.com', 'account hint kept for renewals');
  await shot(tab, 'newtab-1440.png');

  await tab.click('#nt-rules .nt-tab:text("Rules")');
  await settle(300);
  ok(await tab.isVisible('#nt-rules .nt-rule-list'), 'rules tab shows the rules');
  await tab.reload(); await settle(1200);
  ok((await tab.textContent('#nt-rules .nt-tab[aria-pressed="true"]')) === 'Rules', 'the open tab is remembered');
  await shot(tab, 'newtab-rules-tab.png');
  await tab.click('#nt-rules .nt-tab:text("Calendar")');
  await settle(300);

  // Nothing playing: the Spotify mark alone, opening the app.
  idle = true;
  await settle(5600);
  ok((await tab.getAttribute('.nt-music-logo', 'href')) === 'spotify:', 'nothing playing shows the mark, linked to the app');
  ok(!(await tab.isVisible('.nt-music-title')), 'no track text when nothing plays');
  await shot(tab, 'newtab-idle.png');
  idle = false;

  // During a focus session the player stays in the top bar.
  await tab.evaluate(() => chrome.runtime.sendMessage({ type: 'FOCUS_START', name: 'Test', minutes: 25, allowlist: [] }));
  await settle(5600);
  ok((await tab.getAttribute('#nt', 'data-layout')) === 'focus' && await tab.isVisible('.nt-music-title'), 'player shows during a focus session');
  await tab.evaluate(() => chrome.runtime.sendMessage({ type: 'FOCUS_END' }));
  await settle();

  if (shots) {
    await tab.setViewportSize({ width: 1366, height: 768 }); await settle(300); await shot(tab, 'newtab-1366x768.png');
    ok(await tab.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), 'no scroll at 1366x768');
    await tab.setViewportSize({ width: 1100, height: 900 }); await settle(300); await shot(tab, 'newtab-1100.png');
    await tab.setViewportSize({ width: 1440, height: 900 });
  }

  // ── Settings: export, then disconnect ──
  await tab.goto(tab.url().replace('newtab/newtab.html', 'app/app.html#settings'));
  await settle();
  ok((await tab.$$eval('.conn-card .chip', (cs) => cs.map((c) => c.textContent))).join() === 'Connected,Connected', 'both cards say connected');
  await shot(tab, 'settings-connected.png');
  const [dl] = await Promise.all([tab.waitForEvent('download'), tab.click('[data-fk="export"]')]);
  const exp = join(scratch, 'export.json');
  await dl.saveAs(exp);
  const data = JSON.parse(readFileSync(exp, 'utf8')).data;
  ok(!('spotify' in data) && !('gcal' in data) && 'categories' in data, 'export leaves the tokens out');

  await tab.click('[data-fk="spotify-off"]');
  await settle();
  const after = (await sw.evaluate(() => chrome.storage.local.get('spotify'))).spotify;
  ok(JSON.stringify(after) === '{"clientId":"spot-id"}', `disconnect keeps only the client ID (${JSON.stringify(after)})`);
  ok(/chromiumapp\.org\/$/.test(await tab.textContent('.conn-card .conn-uri')), 'redirect URI shown');
  ok((await tab.inputValue('[data-fk="spotify-id"]')) === 'spot-id', 'client ID kept in the field');
  await shot(tab, 'settings-spotify-off.png');

  await tab.goto(tab.url().replace('app/app.html#settings', 'newtab/newtab.html'));
  await settle();
  ok((await tab.getAttribute('.nt-music-logo', 'href')) === 'spotify:', 'not connected: the mark, still in the top bar');
  ok(await tab.isVisible('#nt-rules .nt-tab'), 'calendar still in the card');
  await sw.evaluate(() => chrome.storage.local.set({ gcal: { clientId: 'goog-id' } }));
  await settle();
  ok((await tab.textContent('#nt-rules .card-head span')) === 'Rules today', 'without a calendar the card is the rules, as before');
  ok(!(await tab.isVisible('.nt-next')), 'no next line without a calendar');
} finally {
  ok(!errors.length, 'no page errors: ' + errors.join(' | '));
  await close();
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
