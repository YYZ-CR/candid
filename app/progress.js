// The Progress page: the weekly streak, the user's rules, the year grid and the
// monthly recaps. Everything is computed from history on read.
//
// The month helpers come from DaybookMonth in lib/ui.js, shared with the recap,
// so the tiles here and the recap's slides cannot disagree about a month.

(() => {
  const SVGNS = 'http://www.w3.org/2000/svg';
  const { MONTHS, WEEKDAYS, monthKey, parseMonthKey, daysInMonth, monthDateKeys,
    monthsWithData, monthSplit, monthRange, monthPicture, lastCompleteMonth } = window.DaybookMonth;

  // ── small pieces ───────────────────────────────────────────────────────────
  function svgIcon(kind, size = 12) {
    const paths = {
      check: '<path d="M3 6.4 5.1 8.5 9 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      cross: '<path d="M4 4l4 4M8 4l-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
      left: '<path d="M7.5 3 4.5 6l3 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
      right: '<path d="M4.5 3l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
      plus: '<path d="M6 2.5v7M2.5 6h7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
      dot: '<circle cx="6" cy="6" r="1.6" fill="currentColor"/>',
    };
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 12 12');
    s.setAttribute('width', String(size));
    s.setAttribute('height', String(size));
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', `ic ic-${kind}`);
    s.innerHTML = paths[kind];
    return s;
  }
  const NUM_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];
  const word = (n) => NUM_WORDS[n] ?? String(n);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  function longDate(d) { return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`; }
  function dayMonth(d, withYear) { return `${d.getDate()} ${MONTHS[d.getMonth()]}${withYear ? ' ' + d.getFullYear() : ''}`; }
  function shortDay(d) { return `${WEEKDAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`; }

  // ── state ──────────────────────────────────────────────────────────────────
  let root = null;
  let gen = 0;
  let listener = null;
  let timer = null;
  let form = null;        // built once per mount, so a re-render never wipes what is being typed
  let yearShown = null;   // null means the current year

  // ── data ───────────────────────────────────────────────────────────────────
  async function load() {
    await flushNow();
    const { all, days } = await readAllDays();
    const cats = all.categories || {};
    const goal = goalOf(all);
    const now = new Date();
    const streak = await computeStreak(days, cats, goal, now);
    const rules = (Array.isArray(all.rules) ? all.rules : []).map(sanitizeRule).filter(Boolean);
    const sessions = Array.isArray(all.focusHistory) ? all.focusHistory : [];
    return { all, days, cats, goal, now, streak, rules, sessions, recapSeen: all.recapSeen };
  }

  // ── header ─────────────────────────────────────────────────────────────────
  function header(D) {
    const prev = lastCompleteMonth(D.now);
    const pm = parseMonthKey(prev);
    const hasPrev = monthSplit(D.days, D.cats, pm.y, pm.m).tracked > 0;
    const head = el('header', { class: 'page-head pp-head' },
      el('div', {},
        el('h1', { class: 'serif page-title pp-title', text: 'Progress' }),
        el('p', { class: 'page-date pp-date muted', text: longDate(D.now) })));
    if (hasPrev && D.recapSeen !== prev) {
      head.append(el('div', { class: 'pp-ready' },
        el('span', { text: `Your ${MONTHS[pm.m]} recap is ready` }),
        el('a', { class: 'pp-ready-open', href: `../recap/recap.html?m=${prev}`, text: 'Open' })));
    }
    return head;
  }

  // ── weekly streak ──────────────────────────────────────────────────────────
  // The day the streak first reached `weeks`, replaying history the way
  // weekStreak() does: a week joins on the day its 4th day reaches the goal.
  function reachedOn(met, firstKey, today, weeks) {
    const first = parseDateKey(firstKey);
    if (!first || weeks <= 0) return null;
    const thisMonday = mondayOf(today);
    let run = 0;
    for (let m = mondayOf(first); m <= thisMonday; m = addDays(m, 7)) {
      let c = 0, joined = null;
      for (let i = 0; i < 7; i++) {
        const d = addDays(m, i);
        if (met[dateKey(d)] && ++c === STREAK_DAYS_PER_WEEK) joined = d;
      }
      if (joined) { if (++run === weeks) return joined; }
      else if (m < thisMonday) run = 0;
    }
    return null;
  }

  function streakCard(D) {
    const S = D.streak;
    const todayKey = dateKey(D.now);
    const todaySplit = splitSecs(D.days[todayKey]?.tracking, D.cats);
    const todayPct = focusPct(todaySplit);
    const need = Math.max(0, STREAK_DAYS_PER_WEEK - S.thisCount);
    const counts = S.thisCount >= STREAK_DAYS_PER_WEEK;

    const title = S.current > 0
      ? el('h2', { class: 'serif pp-streak-title' }, el('span', { class: 'prod-ink', text: plural(S.current, 'week') }), ' in a row')
      : el('h2', { class: 'serif pp-streak-title', text: 'No streak yet' });

    const rest = 7 - STREAK_DAYS_PER_WEEK;
    const explain = `A week counts when ${STREAK_DAYS_PER_WEEK} of its 7 days reach your goal` +
      (rest === 3 ? ', so a weekend off and one slow day never break it.' : '.');

    // The seven tiles of this week.
    const tiles = el('div', { class: 'pp-tiles', role: 'list', 'aria-label': 'This week' });
    S.thisWeek.forEach((d, i) => {
      const date = parseDateKey(d.key);
      let cls = 'pp-tile', inner = [], label;
      if (d.met) { cls += ' met'; inner = [svgIcon('check', 14)]; label = 'at goal'; }
      else if (d.today) { cls += ' today'; inner = [el('span', { class: 'pp-tile-pct num', text: todayPct == null ? '' : `${todayPct}%` })]; label = todayPct == null ? 'today, nothing scored yet' : `today, ${todayPct}% so far`; }
      else if (d.future) { cls += ' future'; inner = [svgIcon('dot', 10)]; label = 'still to come'; }
      else { cls += ' missed'; inner = [el('span', { class: 'pp-tile-gap' })]; label = 'below goal'; }
      if (d.today) cls += ' is-today';
      tiles.append(el('div', { class: cls, role: 'listitem', 'aria-label': `${WEEKDAYS[date.getDay()]}: ${label}` },
        el('span', { class: 'pp-tile-top' }, ...inner), el('span', { class: 'pp-tile-day', text: DAY_LETTERS[i] })));
    });

    // One sentence that is true for the state the week is in.
    const todayMet = S.thisWeek.find((d) => d.today)?.met;
    const daysLeft = S.thisWeek.filter((d) => (d.today && !d.met) || d.future).length;
    // Not counted yet, so `current` is the run of full weeks before this one.
    const verbStart = (n) => (S.current > 0 ? `${n === 1 ? 'keeps' : 'keep'} the streak` : `${n === 1 ? 'starts' : 'start'} a streak`);
    let status;
    if (counts) status = 'This week already counts. Every day at your goal from here is extra.';
    else if (need > daysLeft) status = `This week can reach at most ${S.thisCount + daysLeft} days, so it will not count. A new streak can start on Monday.`;
    else if (!todayMet && todayPct != null && todayPct >= D.goal) {
      status = need - 1 === 0
        ? 'Today is on track, and it is the last day this week needs.'
        : `Today is on track. With today, ${word(need - 1)} more ${need - 1 === 1 ? 'day' : 'days'} at your goal ${verbStart(need - 1)}.`;
    } else {
      status = `${cap(word(need))} more ${need === 1 ? 'day' : 'days'} at your goal this week ${verbStart(need)}.`;
    }

    // The next paper, and the last one unlocked.
    const next = nextPaper(S.best, S.unlocked);
    const paper = el('div', { class: 'pp-paper' });
    if (next) {
      const toGo = Math.max(0, next.weeks - S.current);
      paper.append(
        el('div', { class: 'pp-paper-row' },
          el('span', { class: `pp-swatch sw-${next.id}`, 'aria-hidden': 'true' }),
          el('span', { class: 'pp-paper-name', text: `${next.name} paper at ${plural(next.weeks, 'week')}` }),
          el('span', { class: 'pp-paper-togo muted num', text: `${toGo} to go` })),
        el('div', { class: 'pp-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(next.weeks),
          'aria-valuenow': String(Math.min(next.weeks, S.current)), 'aria-label': `${next.name} paper` },
        el('i', { style: `width:${Math.min(100, (100 * S.current) / next.weeks)}%` })));
    } else {
      paper.append(el('div', { class: 'pp-paper-row' },
        el('span', { class: 'pp-swatch sw-clay', 'aria-hidden': 'true' }),
        el('span', { class: 'pp-paper-name', text: 'Every paper is yours' }),
        el('a', { class: 'pp-paper-togo muted', href: '#settings', text: 'Choose in Settings' })));
    }
    const last = [...PAPERS].reverse().find((p) => S.unlocked.includes(p.id));
    let lastTxt = '';
    if (last && last.weeks > 0) {
      const on = reachedOn(S.met, S.first, D.now, last.weeks);
      lastTxt = on
        ? `${last.name} paper unlocked on ${dayMonth(on, on.getFullYear() !== D.now.getFullYear())}, at ${plural(last.weeks, 'week')}.`
        : `${last.name} paper is unlocked. Choose it in Settings.`;
    } else if (last) lastTxt = `${last.name} paper is yours from the start.`;
    if (lastTxt) paper.append(el('p', { class: 'pp-foot faint small', text: lastTxt }));

    return el('section', { class: 'card pp-streak', 'aria-label': 'Weekly streak' },
      el('div', { class: 'card-head' }, el('span', { text: 'Weekly streak' }), el('span', { text: `goal ${D.goal}% a day` })),
      title,
      el('p', { class: 'pp-explain', text: explain }),
      el('div', { class: 'pp-sub' }, el('span', { text: 'This week' }),
        el('span', { class: 'num', text: counts ? `${S.thisCount} of 7, it counts` : `${S.thisCount} of ${STREAK_DAYS_PER_WEEK} so far` })),
      tiles,
      el('p', { class: 'pp-status', text: status }),
      el('hr', { class: 'rule-line' }),
      paper);
  }

  // ── rules ──────────────────────────────────────────────────────────────────
  function ruleTitle(rule) {
    const t = ruleText(rule);
    if (!rule.site || rule.site === ANY_DISTRACTING) return el('span', { text: t });
    const i = t.indexOf(rule.site);
    if (i < 0) return el('span', { text: t });
    return el('span', {}, t.slice(0, i), el('span', { class: 'prod-ink', text: rule.site }), t.slice(i + rule.site.length));
  }
  // Days with nothing tracked are skipped: they say nothing about a rule, and a
  // day the computer stayed off should not count as a missed focus session.
  function ruleRecord(rule, D, fromKey, toKey) {
    let kept = 0, judged = 0;
    for (let d = parseDateKey(fromKey); dateKey(d) <= toKey; d = addDays(d, 1)) {
      const k = dateKey(d);
      if (!D.days[k]?.tracking) continue;
      const s = ruleDayStatus(rule, k, D.days[k].hourly, D.cats, D.sessions, D.now);
      if (s === 'kept') { kept++; judged++; } else if (s === 'missed') judged++;
    }
    return { kept, judged };
  }

  function rulesCard(D) {
    const todayKey = dateKey(D.now);
    const monday = mondayOf(D.now);
    const todayIdx = (D.now.getDay() + 6) % 7;
    const cols = el('div', { class: 'pp-rule-grid pp-rule-cols', 'aria-hidden': 'true' },
      el('span'),
      el('span', { class: 'pp-marks' }, ...DAY_LETTERS.map((L, i) => el('span', { class: i === todayIdx ? 'is-today' : '', text: L }))),
      el('span', { class: 'pp-col-block', text: 'Block' }),
      el('span', { class: 'pp-col-today', text: 'Today' }));

    const list = el('ul', { class: 'pp-rules' });
    for (const rule of D.rules) {
      const todayStatus = ruleDayStatus(rule, todayKey, D.days[todayKey]?.hourly, D.cats, D.sessions, D.now);
      // Sub-line.
      let sub, extra = null;
      if (rule.kind === 'limit') {
        const used = Math.round(ruleSecs(rule, D.days[todayKey]?.hourly, D.cats) / 60);
        sub = `${used} of ${rule.minutes} min used today`;
        extra = el('div', { class: 'pp-use', 'aria-hidden': 'true' }, el('i', { style: `width:${Math.min(100, (100 * used) / rule.minutes)}%` }));
      } else {
        const from = dateKey(addDays(D.now, -30));
        const rec = ruleRecord(rule, D, rule.created > from ? rule.created : from, dateKey(addDays(D.now, -1)));
        sub = rec.judged ? `Kept ${rec.kept} of the last ${plural(rec.judged, 'day')}` : 'New today';
        if (rule.kind === 'sessions') {
          const done = sessionsCounted(D.sessions, todayKey, rule.hour);
          sub = `${done} of ${rule.count} today. ${sub}`;
        } else if (rule.kind === 'after' && todayStatus === 'open' && D.now.getHours() < rule.hour) {
          sub = `Checked tonight from ${hourLabel(rule.hour)}. ${sub}`;
        }
      }
      // This week, Monday to Sunday.
      const marks = el('span', { class: 'pp-marks', role: 'img' });
      const said = [];
      for (let i = 0; i < 7; i++) {
        const d = addDays(monday, i);
        const k = dateKey(d);
        let s = d > D.now ? 'future' : (D.days[k]?.tracking || k === todayKey)
          ? ruleDayStatus(rule, k, D.days[k]?.hourly, D.cats, D.sessions, D.now) : 'none';
        if (s === 'kept') marks.append(el('i', { class: 'mk kept' }, svgIcon('check', 12)));
        else if (s === 'missed') marks.append(el('i', { class: 'mk missed' }, svgIcon('cross', 10)));
        else marks.append(el('i', { class: `mk ${s}` }));
        if (s === 'kept' || s === 'missed') said.push(`${WEEKDAYS[d.getDay()]} ${s}`);
      }
      marks.setAttribute('aria-label', said.length ? `This week: ${said.join(', ')}` : 'Nothing to judge yet this week');

      let pill;
      if (todayStatus === 'kept') pill = el('span', { class: 'chip chip-prod', text: 'Kept' });
      else if (todayStatus === 'missed') pill = el('span', { class: 'chip chip-unprod', text: 'Missed' });
      else if (todayStatus === 'open' && rule.kind === 'after') pill = el('span', { class: 'chip', text: 'Tonight' });
      else if (todayStatus === 'open' && rule.kind === 'sessions') pill = el('span', { class: 'chip', text: `By ${hourLabel(rule.hour)}` });
      else if (todayStatus === 'open') pill = el('span', { class: 'chip', text: 'On track' });
      else pill = el('span', { class: 'chip', text: 'New' });

      const blockCell = el('span', { class: 'pp-col-block' });
      if (rule.kind !== 'sessions') {
        const input = el('input', { type: 'checkbox', 'aria-label': `Block while "${ruleText(rule)}" applies`,
          onchange: (e) => updateRule(rule.id, { block: e.target.checked }) });
        input.checked = !!rule.block;
        blockCell.append(el('label', { class: 'switch pp-switch', title: 'Block the site while this rule applies' }, input, el('span')));
      }
      const remove = el('button', { class: 'pp-remove', type: 'button', 'aria-label': `Remove "${ruleText(rule)}"`, title: 'Remove rule',
        onclick: () => removeRule(rule.id) }, svgIcon('cross', 12));

      list.append(el('li', { class: 'pp-rule pp-rule-grid' },
        el('div', { class: 'pp-rule-text' },
          el('div', { class: 'pp-rule-name' }, ruleTitle(rule), remove),
          el('div', { class: 'pp-rule-sub muted small', text: sub }), extra),
        marks, blockCell, el('span', { class: 'pp-col-today' }, pill)));
    }
    if (!D.rules.length) {
      list.append(el('li', { class: 'pp-rule-empty muted', text: 'No rules yet. Write one below: a time a site stays closed, a daily limit, or focus sessions by a time of day.' }));
    }

    if (!form) form = buildForm();
    refreshSiteOptions(D);

    return el('section', { class: 'card pp-rules-card', 'aria-label': 'Your rules' },
      el('div', { class: 'card-head' }, el('span', { text: 'Your rules' }), el('span', { text: 'checked automatically' })),
      D.rules.length ? cols : null, list, form,
      el('p', { class: 'pp-foot faint small', text: 'Rules check whole hours, because the day is recorded by the hour.' }));
  }

  async function updateRule(id, patch) {
    const { rules = [] } = await storageGet('rules');
    await storageSet({ rules: rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  }
  async function removeRule(id) {
    const { rules = [] } = await storageGet('rules');
    await storageSet({ rules: rules.filter((r) => r.id !== id) });
  }

  // The add form. Built once per mount and moved between renders, so a storage
  // change landing mid-sentence never wipes what is being typed.
  const KINDS = [
    { v: 'before', t: 'No site before' },
    { v: 'after', t: 'No site after' },
    { v: 'limit', t: 'Daily limit' },
    { v: 'sessions', t: 'Focus sessions' },
  ];
  function buildForm() {
    const kind = dropdown({ label: 'Kind of rule', className: 'pp-f-kind', value: 'before',
      options: KINDS.map((k) => ({ value: k.v, label: k.t })) });
    const site = el('input', { class: 'field pp-f-site', type: 'text', placeholder: 'youtube.com',
      'aria-label': 'Site', autocomplete: 'off', spellcheck: 'false' });
    const siteBox = suggestions(site, () => siteChoices).el;
    const hour = dropdown({ label: 'Hour', className: 'pp-f-hour', value: 12, columns: 4,
      options: Array.from({ length: 24 }, (_, h) => ({ value: h, label: hourLabel(h) })) });
    const minutes = stepper({ value: 30, min: 1, max: 1440, step: 5, label: 'Minutes a day', className: 'pp-f-num' });
    const count = stepper({ value: 2, min: 1, max: 12, label: 'Number of sessions', className: 'pp-f-num' });
    const w = (t) => el('span', { class: 'pp-f-word', text: t });
    const wMin = w('min a day on'), wSess = w('before');
    const err = el('p', { class: 'pp-f-err small', role: 'alert' });
    const add = el('button', { class: 'btn btn-solid', type: 'submit', text: 'Add rule' });

    const order = {
      before: [siteBox, hour],
      after: [siteBox, hour],
      limit: [minutes, wMin, siteBox],
      sessions: [count, wSess, hour],
    };
    const slot = el('span', { class: 'pp-f-slot' });
    const layout = () => { slot.replaceChildren(...order[kind.value]); err.textContent = ''; };
    kind.addEventListener('change', layout);
    layout();

    const f = el('form', { class: 'pp-form', novalidate: true },
      el('span', { class: 'pp-f-new faint' }, svgIcon('plus', 12), 'New rule'),
      kind, slot, el('span', { class: 'pp-f-gap' }), add);
    const wrap = el('div', { class: 'pp-form-wrap' }, f, err);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      const k = kind.value;
      const raw = { kind: k, hour: Number(hour.value), minutes: Number(minutes.value), count: Number(count.value) };
      if (k !== 'sessions') {
        const s = site.value.trim().toLowerCase();
        if (!s) { err.textContent = 'Type a site, like youtube.com, or pick anything distracting.'; site.focus(); return; }
        raw.site = s === 'anything distracting' ? ANY_DISTRACTING : s;
        if (raw.site !== ANY_DISTRACTING && !cleanDomain(raw.site)) {
          err.textContent = 'That does not look like a site. Try something like youtube.com.'; site.focus(); return;
        }
      }
      if (k === 'limit' && !(Number.isInteger(raw.minutes) && raw.minutes >= 1 && raw.minutes <= 1440)) {
        err.textContent = 'Minutes need to be a whole number from 1 to 1440.'; minutes.focus(); return;
      }
      if (k === 'sessions' && !(Number.isInteger(raw.count) && raw.count >= 1 && raw.count <= 12)) {
        err.textContent = 'Sessions need to be a whole number from 1 to 12.'; count.focus(); return;
      }
      const rule = sanitizeRule(raw);
      if (!rule) { err.textContent = 'That rule could not be saved. Check each part and try again.'; return; }
      const { rules = [] } = await storageGet('rules');
      const same = rules.some((r) => r.kind === rule.kind && r.site === rule.site && r.hour === rule.hour &&
        r.minutes === rule.minutes && r.count === rule.count);
      if (same) { err.textContent = 'You already have that rule.'; return; }
      await storageSet({ rules: [...rules, rule] });
      site.value = '';
    });
    return wrap;
  }
  // What the site field suggests: anything distracting, then the sites with the
  // most time in the last 30 days.
  let siteChoices = [];
  function refreshSiteOptions(D) {
    const seen = new Map();
    for (let i = 0; i < 30; i++) {
      for (const [d, s] of Object.entries(D.days[dateKey(addDays(D.now, -i))]?.tracking || {})) seen.set(d, (seen.get(d) || 0) + (Number(s) || 0));
    }
    const top = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 20);
    siteChoices = [{ value: 'anything distracting', label: 'Anything distracting', note: 'every distracting site' },
      ...top.map(([d, secs]) => ({ value: d, label: d, note: catLabel(catOf(D.cats, d)) }))];
  }

  // ── the year ───────────────────────────────────────────────────────────────
  function yearCard(D) {
    const years = [...new Set(Object.keys(D.days).filter((k) => D.days[k].tracking).map((k) => +k.slice(0, 4)))].sort();
    const thisYear = D.now.getFullYear();
    const Y = yearShown ?? thisYear;
    const jan1 = new Date(Y, 0, 1), dec31 = new Date(Y, 11, 31);
    const start = mondayOf(jan1);
    const cols = Math.round((mondayOf(dec31) - start) / (7 * 86400000)) + 1;
    const todayKey = dateKey(D.now);

    let pYear = 0;
    const grid = el('div', { class: 'pp-year-grid', style: `--cols:${cols}` });
    const months = el('div', { class: 'pp-year-months', style: `--cols:${cols}`, 'aria-hidden': 'true' });
    const rowLabels = el('div', { class: 'pp-year-rows', 'aria-hidden': 'true' },
      ...['Mon', '', 'Wed', '', 'Fri', '', ''].map((t) => el('span', { text: t })));
    let lastMonthCol = -9;
    for (let c = 0; c < cols; c++) {
      const monday = addDays(start, 7 * c);
      // A month's label sits over the first column whose Monday is in it.
      if (monday.getFullYear() === Y && monday.getDate() <= 7 && c - lastMonthCol >= 3) {
        months.append(el('span', { style: `grid-column:${c + 1} / span 3`, text: MONTHS[monday.getMonth()].slice(0, 3) }));
        lastMonthCol = c;
      }
      for (let r = 0; r < 7; r++) {
        const d = addDays(monday, r);
        const k = dateKey(d);
        const pos = `grid-column:${c + 1};grid-row:${r + 1}`;
        if (d.getFullYear() !== Y) { grid.append(el('i', { class: 'yd out', style: pos })); continue; }
        const s = splitSecs(D.days[k]?.tracking, D.cats);
        const future = k > todayKey;
        if (!future) pYear += s.p;
        const pct = focusPct(s);
        let title = shortDay(d);
        if (!future) title += s.total > 0 ? `: ${fmtDur(s.p)} focused${pct == null ? '' : `, ${pct}%`}` : ': nothing tracked';
        grid.append(el('i', { class: `yd${future ? ' future' : ` lv${focusLevel(s.p)}`}${k === todayKey ? ' today' : ''}`, style: pos, title }));
      }
    }
    const hours = Math.round(pYear / 3600);
    grid.setAttribute('role', 'img');
    grid.setAttribute('aria-label', `${Y}: ${hours.toLocaleString('en-US')} hours focused. Hover a square for its day.`);

    const prevY = years.filter((y) => y < Y).pop();
    const nextY = years.find((y) => y > Y) ?? (Y < thisYear ? thisYear : undefined);
    const nav = years.length > 1 || Y !== thisYear ? el('span', { class: 'pp-year-nav' },
      el('button', { class: 'pp-arrow', type: 'button', 'aria-label': 'Previous year', disabled: prevY == null,
        onclick: () => { yearShown = prevY; render(); } }, svgIcon('left', 14)),
      el('button', { class: 'pp-arrow', type: 'button', 'aria-label': 'Next year', disabled: nextY == null,
        onclick: () => { yearShown = nextY === thisYear ? null : nextY; render(); } }, svgIcon('right', 14))) : null;

    const legend = el('span', { class: 'pp-legend', 'aria-hidden': 'true' }, 'Less',
      ...[0, 1, 2, 3, 4].map((l) => el('i', { class: `yd lv${l}` })), 'More');

    return el('section', { class: 'card pp-year', 'aria-label': `Your year, ${Y}` },
      el('div', { class: 'pp-year-head' },
        el('h2', { class: 'serif pp-year-title', text: String(Y) }), nav,
        el('span', { class: 'prod-ink pp-year-hours' }, `${hours.toLocaleString('en-US')} hours`, el('span', { class: 'muted', text: ' focused' })),
        el('span', { class: 'pp-gap' }), legend),
      el('div', { class: 'pp-year-body' }, el('span'), months, rowLabels, grid));
  }

  // ── monthly recaps ─────────────────────────────────────────────────────────
  function recapsCard(D) {
    const current = monthKey(D.now.getFullYear(), D.now.getMonth());
    const done = monthsWithData(D.days).filter((k) => k < current).reverse().slice(0, 4);
    const latest = lastCompleteMonth(D.now);
    const tiles = el('div', { class: 'pp-recaps' });
    for (const mk of done) {
      const { y, m } = parseMonthKey(mk);
      const s = monthSplit(D.days, D.cats, y, m);
      const isNew = mk === latest && D.recapSeen !== mk;
      tiles.append(el('a', { class: 'pp-recap', href: `../recap/recap.html?m=${mk}`,
        'aria-label': `${MONTHS[m]} ${y} recap: ${Math.round(s.p / 3600)} hours focused, ${s.pct ?? 0}%${isNew ? ', new' : ''}` },
        el('div', { class: 'pp-recap-head' },
          el('span', { class: 'serif pp-recap-name', text: y === D.now.getFullYear() ? MONTHS[m] : `${MONTHS[m]} ${y}` }),
          isNew ? el('span', { class: 'pp-new', text: 'New' }) : null),
        el('div', { class: 'pp-recap-pic' }, monthPicture(D.days, D.cats, y, m, { pitch: 3, line: 2 })),
        el('p', { class: 'pp-recap-num small muted num', text: `${Math.round(s.p / 3600)} h focused${s.pct == null ? '' : `, ${s.pct}%`}` })));
    }
    if (!done.length) tiles.append(el('p', { class: 'muted pp-recap-none', text: 'Your first recap arrives on the 1st of next month.' }));
    return el('section', { class: 'card pp-recaps-card', 'aria-label': 'Monthly recaps' },
      el('div', { class: 'card-head' }, el('span', { text: 'Monthly recaps' }), el('span', { text: 'one on the 1st of each month' })),
      tiles);
  }

  // ── render ─────────────────────────────────────────────────────────────────
  async function render() {
    const my = ++gen;
    const D = await load();
    if (my !== gen || !root) return;
    const focused = document.activeElement && form && form.contains(document.activeElement) ? document.activeElement : null;
    root.replaceChildren(
      header(D),
      el('div', { class: 'pp-row' }, streakCard(D), rulesCard(D)),
      yearCard(D),
      recapsCard(D));
    if (focused && document.activeElement !== focused) focused.focus();
  }

  const WATCH = /^(tracking_|hourly_)|^(categories|productivitySettings|rules|focusHistory|recapSeen)$/;
  (window.DaybookPages ||= {}).progress = {
    title: 'Progress',
    mount(view) {
      root = el('div', { class: 'page pg-progress' });
      view.append(root);
      form = null;
      listener = (ch, area) => {
        if (area !== 'local' || !Object.keys(ch).some((k) => WATCH.test(k))) return;
        clearTimeout(timer);
        timer = setTimeout(render, 250);
      };
      chrome.storage.onChanged.addListener(listener);
      return render();
    },
    unmount() {
      gen++;
      clearTimeout(timer);
      if (listener) chrome.storage.onChanged.removeListener(listener);
      listener = null; root = null; form = null; yearShown = null;
    },
  };
})();
