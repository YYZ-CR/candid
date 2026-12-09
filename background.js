// Daybook service worker: records time per site, per day and per hour.
// The tracking core is ported from Parrot Productivity with its tests
// (tests/tracking.test.mjs); see CLAUDE.md before changing flushSession().

importScripts('lib/core.js');

const DEFAULT_CATEGORIES = {
  // Productive
  'github.com': 'productive',
  'gitlab.com': 'productive',
  'bitbucket.org': 'productive',
  'stackoverflow.com': 'productive',
  'developer.mozilla.org': 'productive',
  'docs.google.com': 'productive',
  'drive.google.com': 'productive',
  'sheets.google.com': 'productive',
  'calendar.google.com': 'productive',
  'mail.google.com': 'productive',
  'notion.so': 'productive',
  'linear.app': 'productive',
  'figma.com': 'productive',
  'codepen.io': 'productive',
  'replit.com': 'productive',
  'leetcode.com': 'productive',
  'coursera.org': 'productive',
  'udemy.com': 'productive',
  'khanacademy.org': 'productive',
  'medium.com': 'productive',
  'substack.com': 'productive',
  'npmjs.com': 'productive',
  'pypi.org': 'productive',
  'readthedocs.io': 'productive',
  'trello.com': 'productive',
  'asana.com': 'productive',
  'jira.atlassian.com': 'productive',
  'confluence.atlassian.com': 'productive',
  'slack.com': 'productive',
  'zoom.us': 'productive',
  'vercel.com': 'productive',
  'netlify.com': 'productive',
  'cloudflare.com': 'productive',
  'aws.amazon.com': 'productive',
  'console.cloud.google.com': 'productive',
  'portal.azure.com': 'productive',
  // Unproductive
  'youtube.com': 'unproductive',
  'twitter.com': 'unproductive',
  'x.com': 'unproductive',
  'reddit.com': 'unproductive',
  'instagram.com': 'unproductive',
  'facebook.com': 'unproductive',
  'tiktok.com': 'unproductive',
  'netflix.com': 'unproductive',
  'twitch.tv': 'unproductive',
  'hulu.com': 'unproductive',
  'disneyplus.com': 'unproductive',
  'primevideo.com': 'unproductive',
  '9gag.com': 'unproductive',
  'buzzfeed.com': 'unproductive',
  'pinterest.com': 'unproductive',
  'snapchat.com': 'unproductive',
  'tumblr.com': 'unproductive',
  'imgur.com': 'unproductive',
  'ebay.com': 'unproductive',
  'amazon.com': 'unproductive',
  'espn.com': 'unproductive',
  'bleacherreport.com': 'unproductive',
  'theonion.com': 'unproductive',
};

// In-memory tracking state. Lost when the service worker stops; `_session` in
// storage is the copy that survives, and the heartbeat re-syncs focus and idle.
let activeTabId = null;
let activeDomain = null;
let trackingStart = null;
let isIdle = false;
let isFocused = true;

// ── Install and startup ──────────────────────────────────────────────────────

// Fill in only the keys that are absent, in one read and one write, so a
// default can never overwrite something the user already has.
async function fillMissingDefaults() {
  const existing = await chrome.storage.local.get(['categories']);
  const writes = {};
  if (!existing.categories) writes.categories = DEFAULT_CATEGORIES;
  if (Object.keys(writes).length) await chrome.storage.local.set(writes);
}

chrome.runtime.onInstalled.addListener(async () => {
  await fillMissingDefaults();
  chrome.alarms.create('heartbeat', { periodInMinutes: 0.5 });
  await reconcileFocus();
  await resumeFromCurrentTab();
  await updateIcon();
});

chrome.runtime.onStartup.addListener(async () => {
  // A session left over from the last browser run ended when the browser
  // closed; the last heartbeat already banked all but its final 30 seconds.
  await chrome.storage.local.remove('_session');
  chrome.alarms.create('heartbeat', { periodInMinutes: 0.5 });
  await reconcileFocus();
  await resumeFromCurrentTab();
  await updateIcon();
});

async function resumeFromCurrentTab() {
  const wins = await chrome.windows.getAll({ windowTypes: ['normal'] });
  isFocused = wins.some(w => w.focused);
  if (!isFocused) return;

  const idleState = await chrome.idle.queryState(120);
  isIdle = idleState !== 'active';
  if (isIdle) return;

  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab) startTracking(tab.id, tab.url);
}

// ── Tab, window and idle listeners ───────────────────────────────────────────

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await flushSession();
  try {
    const tab = await chrome.tabs.get(tabId);
    if (await maybeBlock(tabId, tab.url)) return;
    startTracking(tabId, tab.url);
  } catch (_) {}
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url) return;
  if (await maybeBlock(tabId, changeInfo.url)) return;
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (active?.id === tabId) {
    await flushSession();
    startTracking(tabId, changeInfo.url);
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    isFocused = false;
    await flushSession();
    clearState();
  } else {
    isFocused = true;
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab) startTracking(tab.id, tab.url);
  }
});

chrome.idle.setDetectionInterval(120);
chrome.idle.onStateChanged.addListener(async (state) => {
  if (state === 'active') {
    isIdle = false;
    const wins = await chrome.windows.getAll({ windowTypes: ['normal'] });
    isFocused = wins.some(w => w.focused);
    if (!isFocused) return;
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab) startTracking(tab.id, tab.url);
  } else {
    isIdle = true;
    await flushSession();
    clearState();
  }
});

// ── Heartbeat ────────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'focus-end') {
    await reconcileFocus();
    return;
  }
  if (alarm.name !== 'heartbeat') return;

  // The backstop for a focus session whose alarm was lost: Chrome clears an
  // extension's alarms when it is reloaded or updated. Ahead of the idle gate,
  // because a session ends whether or not anyone is at the keyboard.
  await reconcileFocus();
  // Ahead of the idle gate too: at midnight the icon goes back to plain even if
  // nobody is browsing, because nothing would write today's key to trigger it.
  await updateIcon();

  // Re-sync focus and idle: the worker may have been stopped and missed events.
  const wins = await chrome.windows.getAll({ windowTypes: ['normal'] });
  isFocused = wins.some(w => w.focused);
  const idleState = await chrome.idle.queryState(120);
  isIdle = idleState !== 'active';

  if (!isFocused || isIdle) {
    clearState();
    return;
  }

  await flushSession();
  // A limit can run out, or a "before" window open, while the page sits there.
  if (activeTabId != null && activeDomain) {
    try {
      const tab = await chrome.tabs.get(activeTabId);
      if (await maybeBlock(activeTabId, tab.url)) { clearState(); return; }
    } catch (_) {}
  }
  if (activeDomain) {
    trackingStart = Date.now();
    chrome.storage.local.set({ _session: { domain: activeDomain, start: trackingStart } });
  } else {
    await resumeFromCurrentTab();
  }
});

// Pages send FLUSH_NOW before reading today's totals, so the current
// session's seconds are in storage when they look.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'FLUSH_NOW') {
    flushSession().then(() => {
      if (activeDomain) {
        trackingStart = Date.now();
        chrome.storage.local.set({ _session: { domain: activeDomain, start: trackingStart } });
      }
      sendResponse({ ok: true });
    });
    return true;
  }

  const focusOps = { FOCUS_START: focusStart, FOCUS_PAUSE: focusPause, FOCUS_RESUME: focusResume, FOCUS_END: () => focusEnd(Date.now(), false, null) };
  if (focusOps[msg?.type]) {
    focusOps[msg.type](msg).then((r) => sendResponse(r || { ok: true }), (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg?.type === 'GRANT_OVERRIDE') {
    grantOverride(_sender).then(sendResponse);
    return true;
  }
});

// ── Serialized critical sections ─────────────────────────────────────────────
// chrome.storage has no compare-and-swap, so a read-modify-write with more than
// one caller is serialized in-process behind a promise chain, one chain per key
// group. The chains die with the worker, which is the safe failure: every
// accumulating section is get, compute, set with nothing awaited in between,
// so a worker stopped mid-section has written either nothing or everything.
const locks = new Map();

function withLock(name, fn) {
  const prev = locks.get(name) || Promise.resolve();
  const run = prev.then(() => fn(), () => fn());
  // A rejected section must not wedge the chain for everyone behind it.
  locks.set(name, run.then(() => {}, () => {}));
  return run;
}

// ── Tracking ─────────────────────────────────────────────────────────────────

function startTracking(tabId, url) {
  // Clear rather than return early: a stale activeDomain would keep accruing
  // time against the previous site after moving to an untracked page.
  if (isIdle || !isFocused) return clearState();
  const domain = extractDomain(url);
  if (!domain) return clearState();
  activeTabId = tabId;
  activeDomain = domain;
  trackingStart = Date.now();
  chrome.storage.local.set({ _session: { domain, start: trackingStart } });
}

function clearState() {
  activeTabId = null;
  activeDomain = null;
  trackingStart = null;
  chrome.storage.local.remove('_session');
}

async function flushSession() {
  let domain = activeDomain;
  let start = trackingStart;

  if (!domain || !start) {
    // Recovery path: the worker restarted, so `_session` is the only record.
    // A tab event and the heartbeat can both arrive here on a cold worker, and
    // read-then-remove is two round-trips, so the claim is made under the lock:
    // exactly one caller gets the session and the rest find it gone.
    const claimed = await withLock('tracking', async () => {
      const { _session } = await chrome.storage.local.get('_session');
      if (!(_session?.domain && _session?.start)) return null;
      await chrome.storage.local.remove('_session');
      return _session;
    });
    if (!claimed) return;
    domain = claimed.domain;
    start = claimed.start;
    activeDomain = domain;
    trackingStart = null;
  } else {
    // Fast path. `trackingStart = null` lands before the first await, so a
    // second caller falls into the recovery path above and looks for
    // `_session`. The remove is queued on the same lock so that lookup is
    // issued after the remove has completed, rather than relying on storage
    // servicing calls in order (not a documented guarantee).
    trackingStart = null;
    await withLock('tracking', () => chrome.storage.local.remove('_session'));
  }

  const endTs = Date.now();
  // Longer than this means the worker died and `_session` went stale; capping
  // it is better than attributing the whole gap.
  const MAX_SESSION_MS = 12 * 60 * 60 * 1000;
  if (endTs - start > MAX_SESSION_MS) start = endTs - MAX_SESSION_MS;
  if (endTs - start < 1000) return;

  // Walk the session hour by hour, each chunk dated on its own, so a session
  // across midnight lands in both days. The sub-second remainder is CARRIED to
  // the next chunk rather than floored away at each boundary: flooring each
  // chunk recorded a 60s session from 10:59:30.4 to 11:00:30.4 as 59s.
  const daily = {};   // { 'YYYY-MM-DD': seconds }
  const hourly = {};  // { 'YYYY-MM-DD': { [hour]: seconds } }
  let cursor = start;
  let carryMs = 0;
  while (cursor < endTs) {
    const at = new Date(cursor);
    const h = at.getHours();
    const nextHour = new Date(cursor);
    nextHour.setHours(h + 1, 0, 0, 0);
    const chunkEnd = Math.min(nextHour.getTime(), endTs);
    const chunkMs = (chunkEnd - cursor) + carryMs;
    const chunkSecs = Math.floor(chunkMs / 1000);
    carryMs = chunkMs - chunkSecs * 1000;
    if (chunkSecs > 0) {
      const dk = dateKey(at);
      daily[dk] = (daily[dk] || 0) + chunkSecs;
      if (!hourly[dk]) hourly[dk] = {};
      hourly[dk][h] = (hourly[dk][h] || 0) + chunkSecs;
    }
    cursor = chunkEnd;
  }

  const days = Object.keys(daily);
  if (!days.length) return;

  // The merge rewrites whole day objects and has several callers, so two
  // different sessions flushing together would each write back a snapshot
  // missing the other's seconds (or the other's whole domain). Locked, with
  // nothing awaited between the get and the set.
  const keys = days.flatMap((dk) => [`tracking_${dk}`, `hourly_${dk}`]);
  await withLock('tracking', async () => {
    const stored = await chrome.storage.local.get(keys);
    const writes = {};
    for (const dk of days) {
      const tKey = `tracking_${dk}`;
      const day = stored[tKey] || {};
      day[domain] = (day[domain] || 0) + daily[dk];
      writes[tKey] = day;

      const hKey = `hourly_${dk}`;
      const hourData = stored[hKey] || {};
      for (const [h, secs] of Object.entries(hourly[dk])) {
        if (!hourData[h]) hourData[h] = {};
        hourData[h][domain] = (hourData[h][domain] || 0) + secs;
      }
      writes[hKey] = hourData;
    }
    await chrome.storage.local.set(writes);
  });
}

// Every file: URL shares one bucket. A name with no dot cannot collide with a
// real site.
const LOCAL_FILES_DOMAIN = 'local-files';

function extractDomain(url) {
  try {
    if (!url) return null;
    if (
      url.startsWith('chrome://') ||
      url.startsWith('chrome-extension://') ||
      url.startsWith('edge://') ||
      url.startsWith('about:') ||
      url.startsWith('moz-extension://')
    ) return null;
    if (url.startsWith('file:')) return LOCAL_FILES_DOMAIN;
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (_) {
    return null;
  }
}

// Local date, as the user lives it. A UTC key puts evening browsing on the
// wrong day for anyone west of Greenwich.
function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Blocking ─────────────────────────────────────────────────────────────────
// Two things can block, both set up by the user in advance: a running focus
// session with an allowlist, and a rule the user marked "block". Matching is the
// site and its subdomains. The blocked page always offers five minutes.

// Seconds spent today on sites a rule covers, including the session in progress.
function ruleSecsToday(rule, today, cats) {
  let s = 0;
  for (const [d, secs] of Object.entries(today || {})) if (ruleMatchesDomain(rule, d, cats)) s += Number(secs) || 0;
  if (activeDomain && trackingStart && ruleMatchesDomain(rule, activeDomain, cats)) {
    s += Math.max(0, (Date.now() - trackingStart) / 1000);
  }
  return s;
}

// Returns why `url` is blocked right now ({ reason, rule? }), or null.
async function blockReason(url) {
  const domain = extractDomain(url);
  if (!domain || domain === LOCAL_FILES_DOMAIN) return null;
  const now = new Date();
  const tKey = `tracking_${dateKey(now)}`;
  const st = await chrome.storage.local.get(['overrides', 'activeFocus', 'rules', 'categories', tKey]);
  const until = st.overrides && st.overrides[domain];
  if (until && until > now.getTime()) return null;

  const f = st.activeFocus;
  if (f && f.deadline && Array.isArray(f.allowlist) && f.allowlist.length &&
      !f.allowlist.some((a) => siteMatches(a, domain))) {
    return { domain, reason: 'focus' };
  }
  for (const rule of Array.isArray(st.rules) ? st.rules : []) {
    if (!rule.block) continue;
    if (ruleBlocksNow(rule, domain, st.categories, now, ruleSecsToday(rule, st[tKey], st.categories))) {
      return { domain, reason: 'rule', rule: rule.id };
    }
  }
  return null;
}

async function maybeBlock(tabId, url) {
  const why = await blockReason(url);
  if (!why) return false;
  const q = new URLSearchParams({ d: why.domain, r: why.reason, u: url });
  if (why.rule) q.set('id', why.rule);
  await chrome.tabs.update(tabId, { url: chrome.runtime.getURL('blocked/blocked.html?' + q) });
  return true;
}

// Only the blocked page may ask, and the domain comes from the page's own URL,
// never from the message body.
async function grantOverride(sender) {
  const senderUrl = sender?.url || '';
  if (!senderUrl.startsWith(chrome.runtime.getURL('blocked/'))) return { ok: false };
  const domain = cleanDomain(new URL(senderUrl).searchParams.get('d'));
  if (!domain) return { ok: false };
  const now = Date.now();
  const { overrides = {} } = await chrome.storage.local.get('overrides');
  const next = {};
  for (const [d, t] of Object.entries(overrides)) if (t > now) next[d] = t;
  next[domain] = now + OVERRIDE_MS;
  await chrome.storage.local.set({ overrides: next });
  return { ok: true, until: next[domain] };
}

// ── Focus sessions ───────────────────────────────────────────────────────────
// `activeFocus` = { name, start, minutes, allowlist, deadline, segStart,
// workedMs, pausedRemainingMs }. The deadline is ABSOLUTE and lives in storage,
// because the alarm does not survive a reload; reconcileFocus() re-derives it.
// A pause turns the deadline into a remaining duration, so a paused session
// does not come back already expired.

function withFocusLock(fn) { return withLock('focus', fn); }

function focusStart(msg) {
  return withFocusLock(async () => {
    const { activeFocus } = await chrome.storage.local.get('activeFocus');
    if (activeFocus) return { ok: false, error: 'running' };
    const name = String(msg?.name || '').trim().slice(0, 80) || 'Focus';
    const minutes = Math.min(240, Math.max(5, Math.round(Number(msg?.minutes) || 25)));
    const allowlist = [...new Set((msg?.allowlist || []).map(cleanDomain).filter(Boolean))].slice(0, 30);
    const now = Date.now();
    const f = { name, start: now, minutes, allowlist, deadline: now + minutes * 60000,
      segStart: now, workedMs: 0, pausedRemainingMs: null };
    await chrome.storage.local.set({ activeFocus: f });
    chrome.alarms.create('focus-end', { when: f.deadline });
    return { ok: true };
  });
}

function focusPause() {
  return withFocusLock(async () => {
    const { activeFocus: f } = await chrome.storage.local.get('activeFocus');
    if (!f || !f.deadline) return { ok: false };
    const now = Date.now();
    f.workedMs += now - f.segStart;
    f.pausedRemainingMs = Math.max(0, f.deadline - now);
    f.deadline = null;
    f.segStart = null;
    await chrome.storage.local.set({ activeFocus: f });
    await chrome.alarms.clear('focus-end');
    return { ok: true };
  });
}

function focusResume() {
  return withFocusLock(async () => {
    const { activeFocus: f } = await chrome.storage.local.get('activeFocus');
    if (!f || f.deadline) return { ok: false };
    const now = Date.now();
    f.deadline = now + (f.pausedRemainingMs ?? f.minutes * 60000);
    f.segStart = now;
    f.pausedRemainingMs = null;
    await chrome.storage.local.set({ activeFocus: f });
    chrome.alarms.create('focus-end', { when: f.deadline });
    return { ok: true };
  });
}

// `at` is when the session ENDED, which is the deadline when it is found already
// past: crediting "now" would count a whole laptop sleep as focus. `onlyStart`
// pins which session a late caller meant, so a reconcile that lost the race
// cannot end the NEXT session at the previous one's deadline.
function focusEnd(at, finished, onlyStart) {
  return withFocusLock(async () => {
    const { activeFocus: f, focusHistory = [] } = await chrome.storage.local.get(['activeFocus', 'focusHistory']);
    if (!f || (onlyStart != null && f.start !== onlyStart)) return { ok: false };
    const worked = f.workedMs + (f.segStart ? Math.max(0, at - f.segStart) : 0);
    const entry = { name: f.name, start: f.start, end: at, minutes: f.minutes,
      workedSecs: Math.round(worked / 1000), finished: !!finished };
    const hist = [...(Array.isArray(focusHistory) ? focusHistory : []), entry].slice(-FOCUS_HISTORY_MAX);
    await chrome.storage.local.set({ focusHistory: hist });
    await chrome.storage.local.remove('activeFocus');
    await chrome.alarms.clear('focus-end');
    if (finished) {
      try {
        chrome.notifications.create('focus-done', { type: 'basic', iconUrl: 'icons/icon128.png',
          title: 'Focus session done', message: `${f.name}: ${Math.round(worked / 60000)} min.` });
      } catch (_) {}
    }
    return { ok: true };
  });
}

// Idempotent, so the alarm, the heartbeat and startup can all call it.
async function reconcileFocus() {
  const { activeFocus: f } = await chrome.storage.local.get('activeFocus');
  if (!f || !f.deadline) return;
  if (Date.now() >= f.deadline - 1000) {
    await focusEnd(f.deadline, true, f.start);
  } else if (!(await chrome.alarms.get('focus-end'))) {
    chrome.alarms.create('focus-end', { when: f.deadline });
  }
}

// ── the toolbar icon ─────────────────────────────────────────────────────────
// A d whose square is coloured by today's focus (iconTone in lib/core.js). It
// repaints when today's time, the categories or the goal change, and on each
// heartbeat for the day turning over. Drawn only when the tone changes; the
// tooltip carries the exact figure.
let iconShown = '';
let titleShown = '';

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.categories || changes.productivitySettings || changes[`tracking_${dateKey(new Date())}`]) updateIcon();
});

function drawIcon(size, tone) {
  const c = new OffscreenCanvas(size, size);
  const g = c.getContext('2d');
  g.scale(size / 16, size / 16);
  g.fillStyle = ICON_TONES[tone];
  g.beginPath(); g.roundRect(0, 0, 16, 16, ICON_D.corner); g.fill();
  g.strokeStyle = ICON_D.letter;
  g.lineWidth = ICON_D.stroke;
  g.lineCap = 'butt';
  const { bowl, stem } = ICON_D;
  g.beginPath(); g.arc(bowl.cx, bowl.cy, bowl.r, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(stem.x, stem.y0); g.lineTo(stem.x, stem.y1); g.stroke();
  return g.getImageData(0, 0, size, size);
}

async function updateIcon() {
  if (!chrome.action || typeof OffscreenCanvas === 'undefined') return;
  const key = `tracking_${dateKey(new Date())}`;
  const st = await chrome.storage.local.get([key, 'categories', 'productivitySettings']);
  const t = Number(st.productivitySettings?.threshold);
  const goal = t >= 10 && t <= 90 ? t : DEFAULT_GOAL;
  const split = splitSecs(st[key], st.categories);
  const tone = iconTone(split, goal);
  const pct = focusPct(split);
  const title = tone === 'none'
    ? 'Daybook: not enough time scored yet today'
    : `Daybook: ${pct}% focused today, goal ${goal}%`;
  try {
    if (tone !== iconShown) {
      await chrome.action.setIcon({ imageData: { 16: drawIcon(16, tone), 32: drawIcon(32, tone) } });
      iconShown = tone;
    }
    if (title !== titleShown) { await chrome.action.setTitle({ title }); titleShown = title; }
  } catch (_) {}
}
