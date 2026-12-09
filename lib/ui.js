// Page helpers shared by the popup, the new tab, the app and the recap. Loaded
// after lib/core.js. Everything here touches the DOM or chrome.*; the
// calculations themselves live in core.js.

const THEME_MIRROR = 'daybook-theme';

function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : String(k));
  return n;
}

// ── storage ──────────────────────────────────────────────────────────────────
function storageGet(keys) { return chrome.storage.local.get(keys); }
function storageSet(obj) { return chrome.storage.local.set(obj); }

// Ask the worker to write the session in progress, so today's totals include
// the last few seconds. Never waits more than a moment: a page must not hang on
// a worker that is starting up.
function flushNow() {
  return Promise.race([
    chrome.runtime.sendMessage({ type: 'FLUSH_NOW' }).catch(() => {}),
    new Promise((r) => setTimeout(r, 400)),
  ]);
}

function goalOf(st) {
  const t = Number(st?.productivitySettings?.threshold);
  return t >= 10 && t <= 90 ? t : DEFAULT_GOAL;
}

// Every tracked day, as { 'YYYY-MM-DD': { tracking, hourly } }.
async function readAllDays() {
  const all = await chrome.storage.local.get(null);
  const days = {};
  for (const [k, v] of Object.entries(all)) {
    const m = /^(tracking|hourly)_(\d{4}-\d{2}-\d{2})$/.exec(k);
    if (!m) continue;
    (days[m[2]] ||= {})[m[1]] = v;
  }
  return { all, days };
}

// The streak from history, and the papers it has earned. Unlocks are kept in
// storage once reached, so recategorising a site later cannot take one back.
async function computeStreak(days, cats, goal, today = new Date()) {
  const met = {};
  let first = null;
  for (const [k, d] of Object.entries(days)) {
    if (!d.tracking) continue;
    if (!first || k < first) first = k;
    if (dayMeetsGoal(splitSecs(d.tracking, cats), goal)) met[k] = true;
  }
  const streak = weekStreak(met, today, first);
  const { unlockedPapers = [] } = await storageGet('unlockedPapers');
  const earned = unlockedPaperIds(streak.best);
  const merged = [...new Set([...(Array.isArray(unlockedPapers) ? unlockedPapers : []), ...earned])];
  if (merged.length !== unlockedPapers.length) await storageSet({ unlockedPapers: merged });
  return { ...streak, met, first, unlocked: merged };
}

function nextPaper(best, unlocked) {
  return PAPERS.find((p) => !unlocked.includes(p.id) && p.weeks > best) || null;
}

// ── theme ────────────────────────────────────────────────────────────────────
// `appearance` = { paper: 'linen'|'fog'|'clay', mode: 'light'|'night'|'auto' }.
// Mirrored to localStorage so theme-init.js can apply it before first paint.
function resolveMode(mode) {
  if (mode === 'night') return 'night';
  if (mode === 'auto') return matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'light';
  return 'light';
}
function applyTheme(app) {
  const paper = ['linen', 'fog', 'clay'].includes(app?.paper) ? app.paper : 'linen';
  const mode = ['light', 'night', 'auto'].includes(app?.mode) ? app.mode : 'light';
  document.documentElement.dataset.paper = paper;
  document.documentElement.dataset.mode = resolveMode(mode);
  try { localStorage.setItem(THEME_MIRROR, JSON.stringify({ paper, mode })); } catch (_) {}
}
function watchTheme() {
  storageGet('appearance').then(({ appearance }) => applyTheme(appearance));
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.appearance) applyTheme(ch.appearance.newValue);
  });
}

// ── the day ribbon ───────────────────────────────────────────────────────────
// One continuous bar, an hour per slot. Inside an hour the tracker only knows
// totals, not order, so each slot draws productive, then distracting, then
// neutral, sized by their share of the hour. The day runs midnight to midnight.
// ribbonRange is the month picture's: 8 am to 8 pm, widened to any hour used.
function ribbonRange(hourlyDay, from = 8, to = 20) {
  for (let h = 0; h < 24; h++) {
    const b = hourlyDay && hourlyDay[h];
    if (b && Object.values(b).some((s) => s > 0)) { from = Math.min(from, h); to = Math.max(to, h + 1); }
  }
  return [from, to];
}
function renderRibbon(container, hourlyDay, cats, opts = {}) {
  const [from, to] = opts.range || [0, 24];
  const span = to - from;
  const splits = hourSplits(hourlyDay, cats);
  const bar = el('div', { class: 'ribbon', role: 'img' });
  let summary = [];
  for (let h = from; h < to; h++) {
    const s = splits[h];
    let x = ((h - from) / span) * 100;
    const slot = 100 / span;
    for (const kind of ['p', 'u', 'n']) {
      const w = Math.min(1, s[kind] / 3600) * slot;
      if (w <= 0) continue;
      bar.append(el('i', { class: `ribbon-seg ${kind}`, style: `left:${x}%;width:${w + 0.05}%` }));
      x += w;
    }
    if (s.total > 0) summary.push(`${hourLabel(h)}: ${fmtDur(s.p)} productive, ${fmtDur(s.u)} distracting`);
  }
  bar.setAttribute('aria-label', summary.length ? summary.join('; ') : 'Nothing tracked yet');
  const wrap = el('div', { class: 'ribbon-wrap' }, bar);
  const now = opts.now;
  if (now) {
    const pos = (now.getHours() + now.getMinutes() / 60 - from) / span;
    if (pos > 0 && pos < 1) wrap.append(el('i', { class: 'ribbon-now', style: `left:${pos * 100}%` }));
  }
  container.replaceChildren(wrap);
  if (opts.axis !== false) {
    // Labels on round hours (every 4, or every 6 on a long day), plus both ends
    // unless a round hour sits too close to one.
    const step = opts.step || (span > 14 ? 6 : 4);
    const hours = [from];
    for (let h = Math.ceil((from + 1) / step) * step; h < to; h += step) {
      if (h - from >= step / 2 && to - h >= step / 2) hours.push(h);
    }
    hours.push(to);
    const axis = el('div', { class: 'ribbon-axis', 'aria-hidden': 'true' });
    for (const h of hours) axis.append(el('span', { style: `left:${((h - from) / span) * 100}%`, text: hourLabel(h) }));
    container.append(axis);
  }
}

// ── small pieces ─────────────────────────────────────────────────────────────
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
function weekDots(thisWeek) {
  const wrap = el('div', { class: 'week', role: 'img',
    'aria-label': `This week: ${thisWeek.filter((d) => d.met).length} of 7 days at goal` });
  thisWeek.forEach((d, i) => {
    wrap.append(el('span', { class: `week-day${d.met ? ' met' : ''}${d.today ? ' today' : ''}` }, el('i'), DAY_LETTERS[i]));
  });
  return wrap;
}
function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
function catChipClass(cat) {
  return cat === 'productive' ? 'chip chip-prod' : cat === 'unproductive' ? 'chip chip-unprod' : 'chip';
}
function catLabel(cat) {
  return cat === 'productive' ? 'Productive' : cat === 'unproductive' ? 'Distracting' : 'Neutral';
}
function catDot(cat) {
  return el('i', { class: `dot dot-${cat === 'productive' ? 'prod' : cat === 'unproductive' ? 'unprod' : 'neut'}` });
}
function openApp(hash = 'today') {
  const url = chrome.runtime.getURL(`app/app.html#${hash}`);
  chrome.tabs.query({ url: chrome.runtime.getURL('app/app.html') + '*' }).then(([tab]) => {
    if (tab) { chrome.tabs.update(tab.id, { url, active: true }); chrome.windows.update(tab.windowId, { focused: true }); }
    else chrome.tabs.create({ url });
  });
}

// ── months, for the Progress tiles and the recap ─────────────────────────────
// Wrapped so its names stay out of the shared global scope; read them through
// window.DaybookMonth.
(() => {
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const SVGNS = 'http://www.w3.org/2000/svg';

  // ── month helpers, shared with the recap ───────────────────────────────────
  const pad = (n) => String(n).padStart(2, '0');
  function monthKey(y, m) { const d = new Date(y, m, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
  function parseMonthKey(s) {
    const r = /^(\d{4})-(\d{2})$/.exec(s || '');
    if (!r || +r[2] < 1 || +r[2] > 12) return null;
    return { y: +r[1], m: +r[2] - 1 };
  }
  function daysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }
  function monthDateKeys(y, m) {
    const out = [];
    for (let d = 1; d <= daysInMonth(y, m); d++) out.push(dateKey(new Date(y, m, d)));
    return out;
  }
  // Every 'YYYY-MM' with tracked time, oldest first.
  function monthsWithData(days) {
    const set = new Set();
    for (const [k, d] of Object.entries(days)) if (d.tracking) set.add(k.slice(0, 7));
    return [...set].sort();
  }
  // Totals for a month: seconds by kind, focus %, and how many days were tracked.
  function monthSplit(days, cats, y, m) {
    const out = { p: 0, u: 0, n: 0, total: 0, tracked: 0, pct: null };
    for (const k of monthDateKeys(y, m)) {
      const t = days[k]?.tracking;
      if (!t) continue;
      const s = splitSecs(t, cats);
      if (s.total <= 0) continue;
      out.p += s.p; out.u += s.u; out.n += s.n; out.total += s.total; out.tracked++;
    }
    out.pct = focusPct(out);
    return out;
  }
  // The hours a month's picture spans: 8 am to 8 pm, widened to any hour used.
  function monthRange(days, y, m) {
    let from = 8, to = 20;
    for (const k of monthDateKeys(y, m)) [from, to] = ribbonRange(days[k]?.hourly, from, to);
    return [from, to];
  }
  // The month as one thin ribbon per day, top to bottom. Inside an hour the
  // tracker knows totals, not order, so each slot draws productive, then
  // distracting, then neutral, as the day ribbon does. `pitch` and `line` are
  // CSS pixels per row; the width stretches to the box.
  function monthPicture(days, cats, y, m, { pitch = 3, line = 2, label } = {}) {
    const keys = monthDateKeys(y, m);
    const [from, to] = monthRange(days, y, m);
    const W = (to - from) * 60;
    const H = keys.length * pitch;
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('class', 'month-pic');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('height', String(H));
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label || `${MONTHS[m]} ${y}, one line per day`);
    let body = '';
    keys.forEach((k, i) => {
      const yTop = i * pitch;
      body += `<rect class="mp-t" x="0" y="${yTop}" width="${W}" height="${line}"/>`;
      const splits = hourSplits(days[k]?.hourly, cats);
      for (let h = from; h < to; h++) {
        let x = (h - from) * 60;
        for (const kind of ['p', 'u', 'n']) {
          const w = Math.min(60, (splits[h][kind] / 3600) * 60);
          if (w < 0.5) continue;
          body += `<rect class="mp-${kind}" x="${x.toFixed(1)}" y="${yTop}" width="${w.toFixed(1)}" height="${line}"/>`;
          x += w;
        }
      }
    });
    svg.innerHTML = body;
    return svg;
  }
  // Has this month finished, and was anything recorded in it?
  function lastCompleteMonth(today = new Date()) { return monthKey(today.getFullYear(), today.getMonth() - 1); }

  const DaybookMonth = { MONTHS, WEEKDAYS, monthKey, parseMonthKey, daysInMonth, monthDateKeys,
    monthsWithData, monthSplit, monthRange, monthPicture, lastCompleteMonth };
  window.DaybookMonth = DaybookMonth;
})();

// ── controls drawn in Daybook's style ────────────────────────────────────────
// A native <select>, number spinner or <datalist> opens the system's own menu,
// which ignores the paper and the mode. These three replace them. Each returns
// an element with a `value` property and fires `change`, like the native one.

const CHEVRON = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let ddCount = 0;

// Keyboard and pointer handling shared by the dropdown and the suggestions:
// a list of options, one of them active, picked with Enter or a click.
function menuNav(menu, { columns = 1, onPick }) {
  let active = -1;
  const opts = () => [...menu.querySelectorAll('[role="option"]')];
  const setActive = (i) => {
    const all = opts();
    if (!all.length) { active = -1; return null; }
    active = Math.max(0, Math.min(all.length - 1, i));
    all.forEach((o, j) => o.classList.toggle('active', j === active));
    all[active].scrollIntoView({ block: 'nearest' });
    return all[active];
  };
  const key = (e) => {
    const step = { ArrowDown: columns, ArrowUp: -columns, ArrowRight: columns > 1 ? 1 : 0, ArrowLeft: columns > 1 ? -1 : 0 }[e.key];
    if (step) { e.preventDefault(); return setActive(active < 0 ? 0 : active + step); }
    if (e.key === 'Home') { e.preventDefault(); return setActive(0); }
    if (e.key === 'End') { e.preventDefault(); return setActive(opts().length - 1); }
    if (e.key === 'Enter' && active >= 0) { e.preventDefault(); onPick(opts()[active]); return true; }
    return null;
  };
  menu.addEventListener('pointermove', (e) => {
    const o = e.target.closest('[role="option"]');
    if (o) setActive(opts().indexOf(o));
  });
  // pointerdown, not click, and default prevented: the field keeps focus.
  menu.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const o = e.target.closest('[role="option"]');
    if (o) onPick(o);
  });
  return { setActive, key, get active() { return active; }, reset: () => { active = -1; } };
}

// options: [{ value, label }]. `columns` lays the menu out as a grid.
function dropdown({ options, value, label, columns = 1, className = '' }) {
  const id = `dd${++ddCount}`;
  let current = String(value ?? options[0].value);
  const text = el('span', { class: 'dd-text' });
  const btn = el('button', { type: 'button', class: `field dd ${className}`, 'aria-haspopup': 'listbox',
    'aria-expanded': 'false', 'aria-controls': `${id}-menu`, 'aria-label': label }, text);
  btn.insertAdjacentHTML('beforeend', CHEVRON);
  const menu = el('div', { class: `dd-menu${columns > 1 ? ' dd-grid' : ''}`, id: `${id}-menu`, role: 'listbox',
    'aria-label': label, style: `--dd-cols:${columns}` });
  menu.hidden = true;
  const wrap = el('span', { class: 'dd-wrap' }, btn, menu);

  const paint = () => {
    const sel = options.find((o) => String(o.value) === current);
    text.textContent = sel ? sel.label : '';
    btn.setAttribute('aria-label', `${label}: ${text.textContent}`);
    menu.replaceChildren(...options.map((o, i) => el('div', { class: 'dd-opt', role: 'option', id: `${id}-${i}`,
      'data-v': String(o.value), 'aria-selected': String(String(o.value) === current) }, o.label)));
  };
  const close = (refocus) => {
    if (menu.hidden) return;
    menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.removeAttribute('aria-activedescendant');
    document.removeEventListener('pointerdown', outside, true);
    if (refocus) btn.focus();
  };
  const outside = (e) => { if (!wrap.contains(e.target)) close(false); };
  const nav = menuNav(menu, { columns, onPick: (o) => { set(o.dataset.v, true); close(true); } });
  const open = () => {
    menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
    const o = nav.setActive(options.findIndex((x) => String(x.value) === current));
    if (o) btn.setAttribute('aria-activedescendant', o.id);
    document.addEventListener('pointerdown', outside, true);
  };
  const set = (v, fire) => {
    v = String(v);
    if (!options.some((o) => String(o.value) === v) || v === current) return;
    current = v; paint();
    if (fire) wrap.dispatchEvent(new Event('change', { bubbles: true }));
  };
  btn.addEventListener('click', () => (menu.hidden ? open() : close(true)));
  btn.addEventListener('keydown', (e) => {
    if (menu.hidden) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
      return;
    }
    if (e.key === 'Escape' || e.key === 'Tab') { if (e.key === 'Escape') e.preventDefault(); close(e.key === 'Escape'); return; }
    if (e.key === ' ') { e.preventDefault(); nav.key({ key: 'Enter', preventDefault() {} }); return; }
    const o = nav.key(e);
    if (o && o.id) btn.setAttribute('aria-activedescendant', o.id);
  });
  Object.defineProperty(wrap, 'value', { get: () => current, set: (v) => set(v, false) });
  paint();
  return wrap;
}

// A whole number between min and max, with minus and plus either side.
function stepper({ value, min, max, step = 1, label, className = '' }) {
  const input = el('input', { class: 'stp-input', type: 'text', inputmode: 'numeric', 'aria-label': label,
    autocomplete: 'off', value: String(value) });
  const wrap = el('span', { class: `field stp ${className}`, role: 'group', 'aria-label': label });
  const clamp = (n) => Math.max(min, Math.min(max, n));
  const fire = () => wrap.dispatchEvent(new Event('change', { bubbles: true }));
  const bump = (dir) => {
    const n = Number(input.value);
    const base = Number.isFinite(n) ? n : value;
    // Snap to the step, so 32 then plus lands on 35, not 37.
    const next = dir > 0 ? Math.floor(base / step) * step + step : Math.ceil(base / step) * step - step;
    input.value = String(clamp(Math.max(dir > 0 ? base + 1 : min, next)));
    fire();
  };
  const b = (dir, name, path) => {
    const n = el('button', { type: 'button', class: 'stp-btn', 'aria-label': `${name} ${label.toLowerCase()}`,
      tabindex: '-1', onclick: () => bump(dir) });
    n.innerHTML = `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="${path}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
    return n;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); bump(1); }
    if (e.key === 'ArrowDown') { e.preventDefault(); bump(-1); }
  });
  input.addEventListener('change', fire);
  wrap.append(b(-1, 'Fewer', 'M3 6h6'), input, b(1, 'More', 'M3 6h6M6 3v6'));
  Object.defineProperty(wrap, 'value', { get: () => input.value, set: (v) => { input.value = String(v); } });
  wrap.focus = () => input.focus();
  return wrap;
}

// Suggestions under a text field. `source()` returns [{ value, label, note }];
// the list shows those matching what is typed. Picking fills the field.
function suggestions(input, source, { max = 6 } = {}) {
  const id = `dd${++ddCount}`;
  const menu = el('div', { class: 'dd-menu dd-suggest', id: `${id}-menu`, role: 'listbox', 'aria-label': 'Suggestions' });
  menu.hidden = true;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', menu.id);
  input.setAttribute('aria-expanded', 'false');
  const wrap = el('span', { class: 'dd-wrap' });
  input.replaceWith(wrap);
  wrap.append(input, menu);
  const close = () => { menu.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); nav.reset(); };
  const nav = menuNav(menu, { onPick: (o) => {
    input.value = o.dataset.v; close();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  } });
  const show = () => {
    const q = input.value.trim().toLowerCase();
    const items = source().filter((s) => !q || s.value.includes(q) || s.label.toLowerCase().includes(q))
      .filter((s) => s.value !== q).slice(0, max);
    if (!items.length) { close(); return; }
    menu.replaceChildren(...items.map((s, i) => el('div', { class: 'dd-opt', role: 'option', id: `${id}-${i}`, 'data-v': s.value },
      el('span', { text: s.label }), s.note ? el('span', { class: 'dd-note', text: s.note }) : null)));
    menu.hidden = false; input.setAttribute('aria-expanded', 'true'); nav.reset();
  };
  input.addEventListener('focus', show);
  input.addEventListener('input', (e) => { if (e.isTrusted !== false) show(); });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); close(); return; }
    if (menu.hidden && e.key === 'ArrowDown') { show(); }
    if (menu.hidden) return;
    const o = nav.key(e);
    if (o && o.id) input.setAttribute('aria-activedescendant', o.id);
  });
  return { el: wrap, refresh: () => { if (!menu.hidden) show(); } };
}
