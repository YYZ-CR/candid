// The new tab. Two layouts from one document: idle (the clock, today, a form to
// start a focus session, today's rules) and focus (the running session's
// countdown takes the clock's place). The page is opened dozens of times a day,
// so it paints from storage straight away and nothing animates on load.

watchTheme();

const $ = (id) => document.getElementById(id);

// Keys that change what this page shows. Today's tracking_/hourly_ keys are
// added per read, since "today" moves at midnight.
const WATCHED = ['categories', 'productivitySettings', 'rules', 'activeFocus', 'focusHistory', 'unlockedPapers', 'recapSeen'];

let st = null;          // the last storage read, keyed as stored
let today = null;       // the date key st was read for
let allDays = null;     // every tracked day, for the streak and the recap check
let lengthMins = 25;

// ── time formatting ──────────────────────────────────────────────────────────
function clockText(d) {
  const h = d.getHours() % 12 || 12;
  return `${h}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function timeText(d) { return `${clockText(d)} ${d.getHours() < 12 ? 'am' : 'pm'}`; }
function weekdayText(d) { return d.toLocaleDateString('en-US', { weekday: 'long' }); }
function dateText(d) { return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }); }
function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }

// ── reading ──────────────────────────────────────────────────────────────────
async function load() {
  today = dateKey(new Date());
  st = await storageGet([...WATCHED, `tracking_${today}`, `hourly_${today}`]);
  render();
}

// The full history is only needed for the streak line and the recap banner, so
// it is read after the first paint and then patched from onChanged.
async function loadDays() {
  const { days } = await readAllDays();
  allDays = days;
  renderSlow();
}

// ── the minute clock ─────────────────────────────────────────────────────────
// Ticks on the minute boundary, not every second: the face shows minutes.
function paintClock() {
  const now = new Date();
  $('nt-greet').textContent = greeting(now);
  $('nt-clock').textContent = clockText(now);
  $('nt-date').textContent = dateText(now);
  $('nt-topclock').textContent = `${timeText(now)}, ${weekdayText(now)}`;
}
function minuteTick() {
  paintClock();
  if (st && dateKey(new Date()) !== today) { load(); loadDays(); }
  else if (st) render();
  const now = new Date();
  setTimeout(minuteTick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 20);
}

// ── render ───────────────────────────────────────────────────────────────────
function render() {
  if (!st) return;
  const now = new Date();
  const f = st.activeFocus && typeof st.activeFocus === 'object' ? st.activeFocus : null;
  const focus = !!f;
  $('nt').dataset.layout = focus ? 'focus' : 'idle';
  $('nt-hello').hidden = focus;
  $('nt-focus').hidden = !focus;
  $('nt-allowed').hidden = !focus;
  $('nt-topclock').hidden = !focus;
  $('nt-today').hidden = focus;
  $('nt-now').hidden = focus;
  $('nt-todaycard').hidden = !focus;
  $('nt-sites').hidden = focus;

  const cats = st.categories || {};
  const tracking = st[`tracking_${today}`] || {};
  const hourly = st[`hourly_${today}`] || {};
  const split = splitSecs(tracking, cats);
  const goal = goalOf(st);

  if (focus) {
    renderFocus(f);
    renderAllowed(f);
    renderTodayCard(split, goal, hourly, cats, now);
  } else {
    stopFocusTick();
    renderToday(split, goal, hourly, cats, now);
    renderDone(now);
    renderSites(tracking, cats);
  }
  renderRules(hourly, cats, now);
  renderSlow();
}

function scoreLine(split, goal, suffix) {
  const pct = focusPct(split);
  const p = el('p', { class: 'serif nt-score' });
  if (pct == null) {
    p.append(el('span', { class: 'muted', text: 'Nothing scored yet' }), `${suffix}, goal ${goal}%`);
  } else {
    // Green only at or above the goal: below it the number is stated, not praised.
    p.append(el('span', { class: pct >= goal ? 'prod-ink' : '', text: `${pct}% focused` }), `${suffix}, goal ${goal}%`);
  }
  return p;
}

function renderToday(split, goal, hourly, cats, now) {
  const box = $('nt-today');
  const ribbon = el('div', { class: 'nt-ribbon' });
  renderRibbon(ribbon, hourly, cats, { now });
  box.replaceChildren(
    el('div', { class: 'nt-today-head' },
      scoreLine(split, goal, ' today'),
      el('span', { class: 'muted small num', text: `${fmtDur(split.total)} tracked` })),
    ribbon,
    totals(split, 'chip nt-pchip', 'nt-totals', nextEvent(now)),
  );
}

function totals(split, cls, wrap = 'nt-totals', extra = null) {
  const chip = (dot, secs, label) => el('span', { class: cls }, el('i', { class: `dot ${dot}` }), `${fmtDur(secs)} ${label}`);
  return el('div', { class: wrap },
    chip('dot-prod', split.p, 'productive'),
    chip('dot-unprod', split.u, 'distracting'),
    chip('dot-neut', split.n, 'neutral'),
    extra);
}

function renderTodayCard(split, goal, hourly, cats, now) {
  const ribbon = el('div', { class: 'nt-ribbon' });
  renderRibbon(ribbon, hourly, cats, { now, ticks: 3 });
  $('nt-todaycard').replaceChildren(
    el('div', { class: 'card-head' }, el('span', { text: 'Today' }), el('span', { class: 'num', text: `${fmtDur(split.total)} tracked` })),
    scoreLine(split, goal, ''),
    ribbon,
    totals(split, 'nt-legend-item', 'nt-legend'),
  );
}

function renderDone(now) {
  const hist = Array.isArray(st.focusHistory) ? st.focusHistory : [];
  // A session ended within its first minute was a false start, not work.
  const done = hist.filter((h) => h && Number.isFinite(h.end) && dateKey(new Date(h.end)) === today && Number(h.workedSecs) >= 60);
  const box = $('nt-done');
  const head = el('div', { class: 'nt-done-head faint small' }, el('span', { text: 'Finished today' }));
  if (!done.length) {
    box.replaceChildren(head, el('p', { class: 'faint small nt-empty', text: 'Nothing yet' }));
    return;
  }
  const total = done.reduce((s, h) => s + (Number(h.workedSecs) || 0), 0);
  head.append(el('span', { class: 'num', text: `${fmtDur(total)} in all` }));
  // The newest few: the card shares a row with the rules and must not push
  // the page past the window, so a short window shows one fewer.
  const shown = done.slice(innerHeight < 820 ? -2 : -3);
  const list = el('ul', { class: 'nt-list' });
  for (const h of shown) {
    list.append(el('li', { class: 'nt-row' },
      el('span', { class: 'nt-row-text', title: h.name, text: h.name || 'Focus' }),
      el('span', { class: 'muted num', text: fmtDur(h.workedSecs) })));
  }
  const extra = done.length - shown.length;
  box.replaceChildren(head, list);
  if (extra > 0) box.append(el('p', { class: 'faint tiny nt-more', text: `and ${extra} earlier` }));
}

// One pill per rule. "open" means today is still undecided, and the words say
// what is left to decide it.
function rulePill(rule, status, hourly, cats, now) {
  if (status === 'kept') return el('span', { class: 'chip chip-prod', text: 'Kept' });
  if (status === 'missed') return el('span', { class: 'chip chip-unprod', text: 'Missed' });
  if (rule.kind === 'limit') {
    const used = Math.round(ruleSecs(rule, hourly, cats) / 60);
    return el('span', { class: 'chip num', text: `${used} of ${rule.minutes} min` });
  }
  if (rule.kind === 'sessions') {
    const n = sessionsCounted(st.focusHistory, today, rule.hour);
    return el('span', { class: 'chip num', text: `${n} of ${rule.count} done` });
  }
  if (rule.kind === 'after' && now.getHours() < rule.hour) return el('span', { class: 'chip', text: rule.hour >= 18 ? 'Tonight' : `From ${hourLabel(rule.hour)}` });
  return el('span', { class: 'chip', text: 'On track' });
}

function renderRules(hourly, cats, now) {
  const box = $('nt-rules');
  if (cal && cardTab === 'calendar') { renderCal(box, now); return; }
  const rules = (Array.isArray(st.rules) ? st.rules : []).map(sanitizeRule).filter(Boolean);
  const rows = [];
  let kept = 0;
  for (const r of rules) {
    const status = ruleDayStatus(r, today, hourly, cats, st.focusHistory, now);
    if (status === 'none') continue;
    if (status === 'kept') kept++;
    const text = ruleText(r);
    rows.push(el('li', { class: 'nt-row' },
      el('span', { class: 'nt-row-text', title: text, text }),
      rulePill(r, status, hourly, cats, now)));
  }
  const head = cardHead('Rules today');
  if (!rows.length) {
    box.replaceChildren(head,
      el('p', { class: 'faint small nt-empty', text: 'No rules yet. A rule is a promise to yourself, like no youtube.com before noon.' }),
      el('a', { class: 'small nt-link', href: '../app/app.html#progress', text: 'Add a rule' }));
    return;
  }
  head.append(el('span', { class: 'num', text: `${kept} of ${rows.length} kept so far` }));
  box.replaceChildren(head, el('ul', { class: 'nt-list nt-rule-list' }, rows));
}

function renderSites(tracking, cats) {
  const top = topSites(tracking, 5);
  const box = $('nt-sites');
  if (!top.length) { box.replaceChildren(); return; }
  box.replaceChildren(el('span', { class: 'faint small nt-cap', text: 'Top sites' }),
    ...top.map(([d, s]) => el('span', { class: 'chip nt-pchip' }, catDot(catOf(cats, d)),
      el('span', { class: 'nt-site', text: d }), el('span', { class: 'faint num', text: fmtDur(s) }))));
  // One row only: drop the smallest sites until the rest fit the column.
  while (box.childElementCount > 2 && box.scrollWidth > box.clientWidth) box.lastElementChild.remove();
}

// The streak line and the recap banner need every tracked day; they fill in as
// soon as that read lands and are left alone until then.
async function renderSlow() {
  if (!allDays || !st) return;
  const now = new Date();
  const cats = st.categories || {};
  const streak = await computeStreak(allDays, cats, goalOf(st), now);
  const p = el('p', { class: 'small muted' });
  if (streak.current > 0) {
    p.append(`${streak.current}-week streak.`);
    const next = nextPaper(streak.best, streak.unlocked);
    if (next) {
      // The current run has to reach the paper, not the best one: a past best
      // does not shorten the road from here.
      const n = next.weeks - streak.current;
      if (n > 0) p.append(` ${n} more week${n === 1 ? '' : 's'} unlocks `, el('span', { class: 'nt-ink', text: `${next.name} paper` }), '.');
    }
  } else {
    p.append(`A week counts when ${STREAK_DAYS_PER_WEEK} days reach your goal.`);
  }
  $('nt-streak').replaceChildren(weekDots(streak.thisWeek), p);

  // The previous month's recap, offered during the first week of the next.
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const pk = monthKey(prev);
  const show = now.getDate() <= 7 && st.recapSeen !== pk &&
    Object.keys(allDays).some((k) => k.startsWith(pk + '-') && allDays[k].tracking);
  $('nt-recap').hidden = !show;
  if (show) {
    $('nt-recap-text').textContent = `Your ${prev.toLocaleDateString('en-US', { month: 'long' })} recap is ready`;
    $('nt-recap-open').href = `../recap/recap.html?m=${pk}`;
  }
}

// ── the focus session ────────────────────────────────────────────────────────
let focusTimer = null;
let focusNow = null;
function stopFocusTick() { clearTimeout(focusTimer); focusTimer = null; focusNow = null; }

function renderFocus(f) {
  const paused = !f.deadline;
  const pill = $('nt-f-pill');
  pill.textContent = paused ? 'Paused' : 'Focus';
  pill.className = paused ? 'chip' : 'chip chip-prod';
  $('nt-f-name').textContent = f.name || 'Focus';
  $('nt-f-pause').hidden = paused;
  $('nt-f-resume').hidden = !paused;
  focusNow = f;
  paintFocus();
}
function paintFocus() {
  clearTimeout(focusTimer);
  const f = focusNow;
  if (!f) return;
  const now = Date.now();
  const total = Math.max(1, (Number(f.minutes) || 25) * 60000);
  const left = f.deadline ? Math.max(0, f.deadline - now) : Math.max(0, Number(f.pausedRemainingMs) || 0);
  const worked = (Number(f.workedMs) || 0) + (f.segStart ? Math.max(0, now - f.segStart) : 0);
  $('nt-f-clock').textContent = fmtClock(left);
  $('nt-f-fill').style.width = `${Math.min(100, Math.max(0, (1 - left / total) * 100))}%`;
  const mins = Math.floor(worked / 60000);
  const so = mins < 1 ? 'Just started.' : `${mins} min on this so far.`;
  $('nt-f-meta').textContent = f.deadline
    ? `${so} Ends at ${timeText(new Date(f.deadline))}.`
    : `${so} Paused with ${Math.ceil(left / 60000)} min left.`;
  // A paused session has nothing to count down.
  if (f.deadline) focusTimer = setTimeout(paintFocus, 1000 - (now % 1000) + 10);
}

function renderAllowed(f) {
  const list = Array.isArray(f.allowlist) ? f.allowlist : [];
  $('nt-allowed-list').replaceChildren(...(list.length
    ? list.map((d) => el('span', { class: 'chip', text: d }))
    : [el('span', { class: 'muted small', text: 'Every site is allowed' })]));
}

async function focusCommand(type, btn) {
  btn.disabled = true;
  try { await chrome.runtime.sendMessage({ type }); } catch (_) {}
  btn.disabled = false;
}
$('nt-f-pause').addEventListener('click', (e) => focusCommand('FOCUS_PAUSE', e.currentTarget));
$('nt-f-resume').addEventListener('click', (e) => focusCommand('FOCUS_RESUME', e.currentTarget));
$('nt-f-end').addEventListener('click', (e) => focusCommand('FOCUS_END', e.currentTarget));

// ── starting a session ───────────────────────────────────────────────────────
for (const b of document.querySelectorAll('.nt-len')) {
  b.addEventListener('click', () => {
    lengthMins = Number(b.dataset.min);
    for (const o of document.querySelectorAll('.nt-len')) o.setAttribute('aria-pressed', String(o === b));
  });
}
const startHint = $('nt-start-hint');
const HINT = startHint.textContent;
$('nt-start').addEventListener('submit', async (e) => {
  e.preventDefault();
  const raw = $('nt-start-allow').value.split(/[\s,]+/).filter(Boolean);
  const bad = raw.filter((s) => !cleanDomain(s));
  if (bad.length) {
    startHint.textContent = `Not a site: ${bad.join(', ')}`;
    startHint.classList.add('nt-bad');
    return;
  }
  startHint.textContent = HINT;
  startHint.classList.remove('nt-bad');
  const go = $('nt-start-go');
  go.disabled = true;
  try {
    await chrome.runtime.sendMessage({ type: 'FOCUS_START', name: $('nt-start-name').value.trim(), minutes: lengthMins, allowlist: raw.map(cleanDomain) });
    $('nt-start-name').value = '';
    $('nt-start-allow').value = '';
  } catch (_) {}
  go.disabled = false;
});

// ── search and navigation ────────────────────────────────────────────────────
$('nt-search').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('nt-search-input').value.trim();
  if (text) chrome.search.query({ text, disposition: 'CURRENT_TAB' });
});
$('nt-dash').addEventListener('click', () => openApp('today'));
$('nt-settings').addEventListener('click', () => openApp('settings'));

// ── staying current ──────────────────────────────────────────────────────────
// The worker writes today's tracking every 30 seconds and a session started from
// the popup lands here too. Debounced, and only for keys this page shows.
let pending = null;
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !st) return;
  let hit = false;
  for (const [k, { newValue }] of Object.entries(ch)) {
    const day = /^(tracking|hourly)_(\d{4}-\d{2}-\d{2})$/.exec(k);
    if (day && allDays) {
      const d = (allDays[day[2]] ||= {});
      if (newValue === undefined) delete d[day[1]]; else d[day[1]] = newValue;
    }
    if (WATCHED.includes(k) || k === `tracking_${today}` || k === `hourly_${today}`) {
      if (newValue === undefined) delete st[k]; else st[k] = newValue;
      hit = true;
    }
  }
  if (!hit) return;
  clearTimeout(pending);
  pending = setTimeout(render, 150);
});
// A tab left open overnight, or for an hour behind others, catches up when shown.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !st) return;
  paintClock();
  if (dateKey(new Date()) !== today) { load(); loadDays(); } else render();
});

// ── Spotify ──────────────────────────────────────────────────────────────────
// A pill in the top bar: the cover, the song, and previous, play or pause, next.
// In every layout, focus included. With no track to show (not connected,
// nothing playing, no answer) it is the Spotify mark alone, which opens the app.
// Polled every few seconds while the tab is shown, since Spotify does not push
// changes.
const Spotify = window.DaybookSpotify;
const ICONS = {
  previous: '<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><rect x="1" y="1.2" width="1.6" height="7.6" rx="0.5"/><path d="M9 1.2v7.6L3.2 5z"/></svg>',
  next: '<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M1 1.2v7.6L6.8 5z"/><rect x="7.4" y="1.2" width="1.6" height="7.6" rx="0.5"/></svg>',
  play: '<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M2.5 1.2v7.6L8.8 5z"/></svg>',
  pause: '<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><rect x="1.5" y="1" width="2.5" height="8" rx="0.6"/><rect x="6" y="1" width="2.5" height="8" rx="0.6"/></svg>',
};
let music = null;        // the last answer from Spotify worth showing
let musicNote = '';      // a passing line in place of the artist, after a failed press
let musicTimer = null;

function iconBtn(what, label, cls = '') {
  const b = el('button', { class: `nt-music-btn ${cls}`, type: 'button', 'aria-label': label, title: label });
  b.innerHTML = ICONS[what];
  b.addEventListener('click', () => press(what));
  return b;
}
// Spotify's own mark, as its brand guidelines draw it, in the page's ink.
const SPOTIFY_LOGO = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg>';

function paintMusic() {
  const box = $('nt-music');
  box.hidden = !music;
  if (!music) return;
  box.classList.toggle('is-idle', !!music.idle);
  if (music.idle) {
    // Nothing playing anywhere: the mark alone, which opens the Spotify app.
    const a = el('a', { class: 'nt-music-logo', href: 'spotify:', 'aria-label': 'Open Spotify', title: 'Open Spotify' });
    a.innerHTML = SPOTIFY_LOGO;
    box.replaceChildren(a);
    return;
  }
  box.replaceChildren(
    music.art ? el('img', { class: 'nt-music-art', src: music.art, alt: '' }) : el('i', { class: 'nt-music-art' }),
    el('span', { class: 'nt-music-text', title: `${music.title}${music.artist ? `, ${music.artist}` : ''}` },
      el('span', { class: 'nt-music-title', text: music.title }),
      el('span', { class: 'nt-music-artist', text: musicNote || music.artist })),
    iconBtn('previous', 'Previous'),
    music.playing ? iconBtn('pause', 'Pause', 'nt-music-main') : iconBtn('play', 'Play', 'nt-music-main'),
    iconBtn('next', 'Next'),
    el('i', { class: `nt-music-bar${music.playing ? '' : ' is-paused'}`, 'aria-hidden': 'true' }));
  paintBar();
}
// The thin line along the pill's foot: how far into the track, run forward
// between polls while playing.
function musicPos() { return music.progress + (music.playing ? Date.now() - music.at : 0); }
function paintBar() {
  const bar = $('nt-music').querySelector('.nt-music-bar');
  if (!bar || !music || !music.duration) return;
  bar.style.width = `${Math.min(100, (musicPos() / music.duration) * 100)}%`;
}
setInterval(() => { if (!document.hidden) paintBar(); }, 1000);
async function pollMusic() {
  clearTimeout(musicTimer);
  if (document.hidden) return;
  const r = await Spotify.nowPlaying();
  // Always something in the top bar. Not connected, or no answer yet: the
  // mark, which opens the app. A failed answer keeps the last good one on
  // screen rather than flickering.
  if (!r) music = { idle: true };
  else if (!r.error) music = r;
  else if (!music) music = { idle: true };
  paintMusic();
  if (r) musicTimer = setTimeout(pollMusic, 5000);
}
async function press(what) {
  if (what === 'play' || what === 'pause') {
    music.progress = musicPos(); music.at = Date.now();
    music.playing = what === 'play'; paintMusic();
  }
  const status = await Spotify.control(what);
  if (status === 404) musicNote = 'Open Spotify on a device first';
  else if (status === 403) musicNote = 'Spotify did not allow that';
  else musicNote = '';
  // Spotify takes a moment to report the change.
  clearTimeout(musicTimer);
  musicTimer = setTimeout(pollMusic, 600);
  if (musicNote) setTimeout(() => { musicNote = ''; paintMusic(); }, 4000);
}

// ── Google Calendar ──────────────────────────────────────────────────────────
// Shares the right-hand card with the rules: two quiet tabs in its head, the
// choice kept between visits. The next event is also named beside today's
// totals. Without a calendar connected the card is the rules, as before.
// Fetched every five minutes; the minute tick moves "now" through the list.
const Calendar = window.DaybookCalendar;
let cal = null;          // { events } | { reconnect } | null
let calAt = 0;
let calTimer = null;
let cardTab = localStorage.getItem('daybook-nt-card') === 'rules' ? 'rules' : 'calendar';

function cardHead(title, count) {
  const head = el('div', { class: 'card-head' });
  if (!cal) head.append(el('span', { text: title }));
  else {
    const tab = (key, label) => {
      const b = el('button', { class: 'nt-tab', type: 'button', 'aria-pressed': String(cardTab === key), text: label });
      b.addEventListener('click', () => {
        cardTab = key;
        try { localStorage.setItem('daybook-nt-card', key); } catch (_) {}
        render();
      });
      return b;
    };
    head.append(el('div', { class: 'nt-tabs', role: 'group', 'aria-label': 'Show in this card' }, tab('calendar', 'Calendar'), tab('rules', 'Rules')));
  }
  if (count) head.append(el('span', { class: 'num', text: count }));
  return head;
}

// "6 pm", or "6:30 pm" when the minutes matter.
function shortTime(ms) {
  const d = new Date(ms);
  return d.getMinutes() ? timeText(d) : hourLabel(d.getHours());
}
function nextEvent(now) {
  const e = cal?.events?.find((x) => !x.allDay && x.start > now.getTime());
  if (!e) return null;
  return el('span', { class: 'nt-next small', title: `${timeText(new Date(e.start))} to ${timeText(new Date(e.end))}, ${e.title}` },
    el('span', { class: 'faint', text: 'Next' }), el('span', { class: 'nt-next-text', text: `${e.title} at ${shortTime(e.start)}` }));
}

function renderCal(box, now) {
  if (cal.reconnect) {
    const btn = el('button', { class: 'btn nt-cal-btn', type: 'button', text: 'Reconnect' });
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { await Calendar.connect((await Calendar.read()).clientId); } catch (_) {}
      loadCal();
    });
    box.replaceChildren(cardHead(), el('p', { class: 'faint small nt-empty', text: 'Google wants you to sign in again.' }), btn);
    return;
  }
  const t = now.getTime();
  let events = cal.events;
  if (!events.length) {
    box.replaceChildren(cardHead('', 'nothing today'), el('p', { class: 'faint small nt-empty', text: 'Nothing on your calendar today.' }));
    return;
  }
  // The card shares a row with Now and must not push the page past the
  // window: past events give way first, then the rest is counted.
  const room = innerHeight < 820 ? 4 : 5;
  const isDone = (e) => !e.allDay && e.end <= t;
  let earlier = 0;
  while (events.length > room && events.some(isDone)) { events = events.filter((e, i) => i !== events.findIndex(isDone)); earlier++; }
  const later = Math.max(0, events.length - room);
  events = events.slice(0, room);
  const list = el('ul', { class: 'nt-list nt-cal-list' });
  for (const e of events) {
    const done = isDone(e);
    const on = !e.allDay && e.start <= t && t < e.end;
    const when = e.allDay ? 'All day' : on ? 'Now' : timeText(new Date(e.start));
    list.append(el('li', null, el('a', { class: `nt-cal-row${done ? ' is-done' : ''}${on ? ' is-now' : ''}`, href: e.link || 'https://calendar.google.com/',
      target: '_blank', rel: 'noreferrer', title: e.allDay ? e.title : `${timeText(new Date(e.start))} to ${timeText(new Date(e.end))}, ${e.title}` },
      el('span', { class: 'nt-cal-when num', text: when }),
      el('span', { class: 'nt-cal-title', text: e.title }))));
  }
  const notes = [earlier && `${earlier} earlier`, later && `${later} more later`].filter(Boolean).join(', ');
  box.replaceChildren(cardHead('', `${cal.events.length} today`), list);
  if (notes) box.append(el('p', { class: 'faint tiny nt-more', text: notes.charAt(0).toUpperCase() + notes.slice(1) }));
}
async function loadCal() {
  clearTimeout(calTimer);
  const r = await Calendar.today();
  if (!r || !r.error) { cal = r; if (st) render(); }
  calAt = Date.now();
  if (r) calTimer = setTimeout(loadCal, 5 * 60000);
}

// Connecting or disconnecting in Settings shows or hides them at once. Token
// renewals also write these keys, so only a change of connection counts.
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.spotify && !!ch.spotify.newValue?.refresh !== !!ch.spotify.oldValue?.refresh) pollMusic();
  if (ch.gcal && !!ch.gcal.newValue?.on !== !!ch.gcal.oldValue?.on) loadCal();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  pollMusic();
  if (Date.now() - calAt > 60000) loadCal();
});

// ── start ────────────────────────────────────────────────────────────────────
// Paint from storage at once. The flush runs alongside rather than ahead: its
// write arrives through onChanged a moment later, so the last few seconds of
// the current session still land without holding up the first paint.
paintClock();
load().then(loadDays);
flushNow();
{
  const now = new Date();
  setTimeout(minuteTick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 20);
}
$('nt-search-input').focus();
pollMusic();
loadCal();

// The top sites row is fitted to the column's width, so it refits on resize.
let resizing = null;
addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(render, 150); });
