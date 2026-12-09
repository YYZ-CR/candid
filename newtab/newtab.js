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
    totals(split, 'chip nt-pchip'),
  );
}

function totals(split, cls, wrap = 'nt-totals') {
  const chip = (dot, secs, label) => el('span', { class: cls }, el('i', { class: `dot ${dot}` }), `${fmtDur(secs)} ${label}`);
  return el('div', { class: wrap },
    chip('dot-prod', split.p, 'productive'),
    chip('dot-unprod', split.u, 'distracting'),
    chip('dot-neut', split.n, 'neutral'));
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
  const rules = (Array.isArray(st.rules) ? st.rules : []).map(sanitizeRule).filter(Boolean);
  const box = $('nt-rules');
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
  const head = el('div', { class: 'card-head' }, el('span', { text: 'Rules today' }));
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

// The top sites row is fitted to the column's width, so it refits on resize.
let resizing = null;
addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(render, 150); });
