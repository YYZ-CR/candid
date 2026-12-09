// The toolbar popup: today at a glance, the focus session, the site in the
// active tab, the week's streak. Focus sessions change only through the
// worker's FOCUS_* messages; categories are written here directly.

watchTheme();

const $ = (id) => document.getElementById(id);
const LENGTHS = [25, 45, 60];
const SVG_NS = 'http://www.w3.org/2000/svg';

let cats = {};
let todayKey = dateKey(new Date());
let tracking = {};
let hourly = {};
let focus = null;
let site = null;        // { domain } for a website, null for anything else
let chosenMins = LENGTHS[0];
let ticker = null;

// ── helpers ──────────────────────────────────────────────────────────────────
function svgIcon(d, filled) {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('width', '10');
  s.setAttribute('height', '10');
  s.setAttribute('viewBox', '0 0 10 10');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', d);
  p.setAttribute('fill', filled ? 'currentColor' : 'none');
  s.append(p);
  return s;
}
const playIcon = () => svgIcon('M2.5 1.5v7l6-3.5z', true);
const pauseIcon = () => svgIcon('M2.5 1.5h1.8v7H2.5zM5.7 1.5h1.8v7H5.7z', true);

// The same rules as extractDomain() in background.js, so the popup names the
// bucket the worker is actually counting into.
function tabDomain(url) {
  if (!url) return null;
  if (/^(chrome|chrome-extension|edge|about|moz-extension|devtools|view-source):/.test(url)) return null;
  if (url.startsWith('file:')) return 'local-files';
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.hostname.replace(/^www\./, '') || null;
  } catch (_) { return null; }
}

function send(type, extra) {
  return chrome.runtime.sendMessage({ type, ...extra }).catch(() => null);
}

// ── today ────────────────────────────────────────────────────────────────────
function renderToday() {
  const now = new Date();
  $('pp-greet').textContent = greeting(now);
  const split = splitSecs(tracking, cats);
  const pct = focusPct(split);
  const score = $('pp-score');
  if (pct == null) score.replaceChildren('Nothing scored yet today');
  else score.replaceChildren(el('span', { class: 'prod-ink', text: `${pct}%` }), ' focused today');
  renderRibbon($('pp-ribbon'), hourly, cats, { now, axis: false });
  $('pp-stats').replaceChildren(
    ...[['p', 'prod', 'productive'], ['u', 'unprod', 'distracting'], ['n', 'neut', 'neutral']].map(([k, dot, label]) =>
      el('div', { class: 'pp-stat' },
        el('span', { class: 'pp-stat-val num' }, el('i', { class: `dot dot-${dot}` }), fmtDur(split[k])),
        el('span', { class: 'pp-stat-label', text: label })))
  );
}

// ── focus ────────────────────────────────────────────────────────────────────
function workedMs(f, now) {
  return (f.workedMs || 0) + (f.segStart ? Math.max(0, now - f.segStart) : 0);
}
function leftMs(f, now) {
  return f.deadline ? Math.max(0, f.deadline - now) : Math.max(0, f.pausedRemainingMs ?? f.minutes * 60000);
}

function renderFocus() {
  clearInterval(ticker);
  ticker = null;
  const card = $('pp-focus');
  card.classList.toggle('is-running', !!focus);
  if (!focus) return renderFocusIdle(card);

  const f = focus;
  const paused = !f.deadline;
  const so = el('span', { class: 'faint tiny num' });
  const clock = el('div', { class: 'serif pp-clock num', role: 'timer', 'aria-live': 'off' });
  const fill = el('i');
  const bar = el('div', { class: 'pp-bar', role: 'progressbar', 'aria-label': 'Session progress' }, fill);
  const paint = () => {
    const now = Date.now();
    const left = leftMs(f, now);
    const total = Math.max(1, f.minutes * 60000);
    const mins = Math.floor(workedMs(f, now) / 60000);
    so.textContent = `${mins} min so far`;
    clock.textContent = fmtClock(left);
    const done = Math.min(1, Math.max(0, 1 - left / total));
    fill.style.width = `${(done * 100).toFixed(2)}%`;
    bar.setAttribute('aria-valuenow', String(Math.round(done * 100)));
  };
  paint();

  const toggle = el('button', { class: 'btn btn-solid btn-sm', type: 'button' },
    paused ? playIcon() : pauseIcon(), paused ? 'Resume' : 'Pause');
  toggle.addEventListener('click', () => { toggle.disabled = true; send(paused ? 'FOCUS_RESUME' : 'FOCUS_PAUSE'); });
  const end = el('button', { class: 'btn btn-sm btn-danger', type: 'button', text: 'End' });
  end.addEventListener('click', () => { end.disabled = true; send('FOCUS_END'); });

  card.replaceChildren(
    el('div', { class: 'pp-focus-top' },
      el('span', { class: paused ? 'chip pp-pill' : 'chip chip-prod pp-pill', text: paused ? 'Paused' : 'Focus' }), so),
    el('p', { class: 'serif italic pp-name', text: f.name, title: f.name }),
    clock,
    bar,
    el('div', { class: 'pp-actions' }, toggle, end),
  );
  if (!paused) ticker = setInterval(paint, 1000);
}

function renderFocusIdle(card) {
  const name = el('input', { class: 'field pp-input', type: 'text', id: 'pp-focus-name', maxlength: '80',
    placeholder: 'What are you working on?', 'aria-label': 'What are you working on?', autocomplete: 'off' });
  const seg = el('div', { class: 'pp-seg', role: 'group', 'aria-label': 'Length' });
  for (const m of LENGTHS) {
    const b = el('button', { type: 'button', class: 'pp-seg-btn num', 'aria-pressed': String(m === chosenMins),
      'aria-label': `${m} minutes`, text: `${m}m` });
    b.addEventListener('click', () => {
      chosenMins = m;
      for (const x of seg.children) x.setAttribute('aria-pressed', String(x === b));
    });
    seg.append(b);
  }
  const start = el('button', { class: 'btn btn-solid btn-wide', type: 'submit' }, playIcon(), 'Start focus');
  const form = el('form', { class: 'pp-form' }, name, start);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    start.disabled = true;
    send('FOCUS_START', { name: name.value.trim(), minutes: chosenMins, allowlist: [] })
      .then(() => { start.disabled = false; });
  });
  card.replaceChildren(
    el('div', { class: 'pp-focus-top' }, el('span', { class: 'pp-caption', text: 'Focus' }), seg),
    form,
  );
}

// ── this site ────────────────────────────────────────────────────────────────
const CYCLE = { productive: 'unproductive', unproductive: 'neutral', neutral: 'productive' };

async function setCategory(domain, cat) {
  const { categories = {} } = await storageGet('categories');
  await storageSet({ categories: { ...categories, [domain]: cat } });
}

function siteTimeText(secs) {
  if (!(secs >= 30)) return 'Under 1m today';
  return `${fmtDur(secs)} today`;
}

function renderSite() {
  const card = $('pp-site');
  card.hidden = false;
  if (!site) {
    card.classList.add('is-quiet');
    card.replaceChildren(
      el('p', { class: 'pp-domain muted', text: 'Not a website' }),
      el('p', { class: 'faint tiny', text: 'Time on pages like this is not counted.' }),
    );
    return;
  }
  card.classList.remove('is-quiet');
  const { domain } = site;
  const stored = cats[domain];
  const cat = catOf(cats, domain);
  const label = domain === 'local-files' ? 'Local files' : domain;
  const secs = Number(tracking[domain]) || 0;

  const chip = el('button', { class: `${catChipClass(cat)} pp-cat`, type: 'button',
    'aria-label': `${catLabel(cat)}. Change category`, title: 'Change category', text: catLabel(cat) });
  chip.addEventListener('click', () => setCategory(domain, CYCLE[cat]));

  // An explicit "neutral" is an answer the user already gave; only a site
  // nobody has sorted gets the question.
  const unsorted = stored !== 'productive' && stored !== 'unproductive' && stored !== 'neutral';
  // Unsorted, the time takes the chip's place so the question fits on one line.
  const kids = [
    el('div', { class: 'pp-site-top' },
      el('p', { class: 'pp-domain', text: label, title: label }),
      unsorted ? el('span', { class: 'faint tiny num pp-site-time', text: siteTimeText(secs) }) : chip),
    el('p', { class: 'faint tiny num', text: unsorted ? 'Not sorted yet: how should it count?' : siteTimeText(secs) }),
  ];
  if (unsorted) {
    const prod = el('button', { class: 'btn btn-sm chip-prod', type: 'button', text: 'Productive' });
    const dist = el('button', { class: 'btn btn-sm chip-unprod', type: 'button', text: 'Distracting' });
    prod.addEventListener('click', () => setCategory(domain, 'productive'));
    dist.addEventListener('click', () => setCategory(domain, 'unproductive'));
    kids.push(el('div', { class: 'pp-sort' }, prod, dist));
  }
  card.replaceChildren(...kids);
}

// ── streak ───────────────────────────────────────────────────────────────────
async function renderStreak(days, goal) {
  const streak = await computeStreak(days, cats, goal);
  const n = streak.current;
  $('pp-foot').replaceChildren(
    weekDots(streak.thisWeek),
    el('span', { class: 'muted small', text: n > 0 ? `${n}-week streak` : `Streak starts at ${STREAK_DAYS_PER_WEEK} days` }),
  );
}

// ── start ────────────────────────────────────────────────────────────────────
$('pp-settings').addEventListener('click', () => { openApp('settings'); window.close(); });
$('pp-open').addEventListener('click', () => { openApp('today'); window.close(); });

(async () => {
  await flushNow();
  const [tabs, { all, days }] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []),
    readAllDays(),
  ]);
  todayKey = dateKey(new Date());
  cats = all.categories || {};
  tracking = all[`tracking_${todayKey}`] || {};
  hourly = all[`hourly_${todayKey}`] || {};
  focus = all.activeFocus || null;
  const domain = tabDomain(tabs[0]?.url);
  site = domain ? { domain } : null;

  renderToday();
  renderFocus();
  renderSite();
  await renderStreak(days, goalOf(all));
})();

chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.activeFocus) { focus = ch.activeFocus.newValue || null; renderFocus(); }
  let today = false;
  if (ch.categories) { cats = ch.categories.newValue || {}; today = true; renderSite(); }
  if (ch[`tracking_${todayKey}`]) { tracking = ch[`tracking_${todayKey}`].newValue || {}; today = true; if (site) renderSite(); }
  if (ch[`hourly_${todayKey}`]) { hourly = ch[`hourly_${todayKey}`].newValue || {}; today = true; }
  if (today) renderToday();
});
