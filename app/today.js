// The Today page: one day in full, today by default. The viewed day lives in
// this module rather than the URL, so #today always opens on today.

(() => {
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const SITES_SHOWN = 12;
  const CYCLE = { productive: 'unproductive', unproductive: 'neutral', neutral: 'productive' };

  let viewKey = null;     // null means "today", so the page follows midnight
  let showAll = false;
  let root = null;
  let gen = 0;            // bumped on unmount and on every render, so a late read never paints
  let listener = null;
  let timer = null;

  const todayKey = () => dateKey(new Date());
  const shownKey = () => viewKey || todayKey();

  function longDate(d, withYear) {
    return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}${withYear ? ' ' + d.getFullYear() : ''}`;
  }
  function relative(d) {
    const days = Math.round((parseDateKey(todayKey()) - d) / 86400000);
    if (days === 1) return 'Yesterday';
    if (days < 14) return `${days} days ago`;
    if (days < 60) return `${Math.round(days / 7)} weeks ago`;
    return `${Math.round(days / 30.4)} months ago`;
  }
  function clockParts(ms) {
    const d = new Date(ms);
    const h = d.getHours();
    return [`${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`, h < 12 ? 'am' : 'pm'];
  }
  function rangeText(start, end) {
    const [a, ap] = clockParts(start);
    const [b, bp] = clockParts(end);
    return ap === bp ? `${a} to ${b} ${bp}` : `${a} ${ap} to ${b} ${bp}`;
  }

  const ICON_PREV = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_NEXT = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function iconButton(svg, label, fk, onclick, disabled) {
    const b = el('button', { class: 'btn icon-btn on-page', type: 'button', 'aria-label': label, title: label, 'data-fk': fk, onclick, disabled });
    b.innerHTML = svg;
    return b;
  }

  function step(n) {
    const d = addDays(parseDateKey(shownKey()), n);
    const k = dateKey(d);
    if (k > todayKey()) return;
    viewKey = k === todayKey() ? null : k;
    showAll = false;
    render(true);
  }

  async function render(flush) {
    const my = ++gen;
    const key = shownKey();
    const isToday = key === todayKey();
    if (flush && isToday) await flushNow();
    const st = await storageGet([`tracking_${key}`, `hourly_${key}`, 'categories', 'productivitySettings', 'focusHistory']);
    if (my !== gen || !root) return;
    const focused = document.activeElement?.dataset?.fk;
    root.replaceChildren(build(key, isToday, st));
    if (focused) root.querySelector(`[data-fk="${CSS.escape(focused)}"]`)?.focus();
  }

  function build(key, isToday, st) {
    const day = parseDateKey(key);
    const cats = st.categories || {};
    const tracking = st[`tracking_${key}`] || {};
    const hourly = st[`hourly_${key}`] || {};
    const goal = goalOf(st);
    const split = splitSecs(tracking, cats);
    const pct = focusPct(split);

    const sameYear = day.getFullYear() === new Date().getFullYear();
    const head = el('header', { class: 'page-head' },
      el('div', null,
        el('h1', { class: 'serif page-title', text: isToday ? 'Today' : longDate(day, !sameYear) }),
        el('p', { class: 'page-date muted', text: isToday ? longDate(day) : relative(day) })),
      el('div', { class: 'day-nav' },
        isToday ? null : el('button', { class: 'btn on-page', type: 'button', 'data-fk': 'nav-today', text: 'Today',
          onclick: () => { viewKey = null; showAll = false; render(true); } }),
        iconButton(ICON_PREV, 'Previous day', 'nav-prev', () => step(-1)),
        iconButton(ICON_NEXT, 'Next day', 'nav-next', () => step(1), isToday)));

    // Hero: the score, the ribbon, the three totals.
    let line;
    if (pct == null) line = el('p', { class: 'serif hero-line' }, isToday ? 'Nothing scored yet' : 'Nothing scored', el('span', { class: 'muted', text: `, goal ${goal}%` }));
    else line = el('p', { class: 'serif hero-line' },
      el('span', { class: pct >= goal ? 'prod-ink' : 'unprod-ink', text: `${pct}% focused` }), `, goal ${goal}%`);
    const ribbon = el('div', { class: 'hero-ribbon' });
    renderRibbon(ribbon, hourly, cats, isToday ? { now: new Date() } : {});
    const hero = el('section', { class: 'card hero', 'aria-label': 'The day' },
      el('div', { class: 'hero-top' }, line, el('span', { class: 'muted num', text: `${fmtDur(split.total)} tracked` })),
      ribbon,
      el('div', { class: 'hero-chips' },
        el('span', { class: 'chip' }, catDot('productive'), `${fmtDur(split.p)} productive`),
        el('span', { class: 'chip' }, catDot('unproductive'), `${fmtDur(split.u)} distracting`),
        el('span', { class: 'chip' }, catDot('neutral'), `${fmtDur(split.n)} neutral`)));

    return el('div', { class: 'page today' }, head, hero,
      el('div', { class: 'today-grid' },
        sitesCard(tracking, cats),
        el('div', { class: 'today-side' }, sessionsCard(key, st.focusHistory), hourCard(hourly, cats))));
  }

  function sitesCard(tracking, cats) {
    const all = topSites(tracking, Infinity);
    const card = el('section', { class: 'card', 'aria-labelledby': 'td-sites-h' },
      el('div', { class: 'card-head' }, el('h2', { id: 'td-sites-h', class: 'card-title', text: 'Sites' }),
        el('span', { text: all.length ? `${all.length} site${all.length === 1 ? '' : 's'}` : '' })));
    if (!all.length) { card.append(el('p', { class: 'faint empty-note', text: 'Nothing tracked on this day.' })); return card; }
    const top = all[0][1];
    const list = el('ul', { class: 'site-list' });
    for (const [domain, secs] of showAll ? all : all.slice(0, SITES_SHOWN)) {
      const cat = catOf(cats, domain);
      const kind = cat === 'productive' ? 'p' : cat === 'unproductive' ? 'u' : 'n';
      list.append(el('li', { class: 'site-row' },
        catDot(cat),
        el('span', { class: 'site-domain', title: domain, text: domain }),
        el('span', { class: 'site-bar' }, el('i', { class: `bar-fill ${kind}`, style: `width:${Math.max(1, (secs / top) * 100)}%` })),
        el('span', { class: 'site-time num muted', text: fmtDur(secs) }),
        el('button', { class: `${catChipClass(cat)} cat-chip`, type: 'button', 'data-fk': `cat:${domain}`,
          'aria-label': `${domain} is ${catLabel(cat).toLowerCase()}. Change to ${catLabel(CYCLE[cat]).toLowerCase()}`,
          text: catLabel(cat), onclick: () => cycle(domain) })));
    }
    card.append(list);
    if (all.length > SITES_SHOWN) {
      card.append(el('button', { class: 'btn btn-sm show-all', type: 'button', 'data-fk': 'show-all',
        'aria-expanded': String(showAll), text: showAll ? 'Show fewer' : `Show all ${all.length}`,
        onclick: () => { showAll = !showAll; render(false); } }));
    }
    return card;
  }

  async function cycle(domain) {
    const { categories = {} } = await storageGet('categories');
    const next = CYCLE[catOf(categories, domain)];
    await storageSet({ categories: { ...categories, [domain]: next } });
  }

  function sessionsCard(key, history) {
    const rows = (Array.isArray(history) ? history : [])
      .filter((s) => s && Number.isFinite(s.start) && dateKey(new Date(s.start)) === key)
      .sort((a, b) => a.start - b.start);
    const card = el('section', { class: 'card', 'aria-labelledby': 'td-focus-h' },
      el('div', { class: 'card-head' }, el('h2', { id: 'td-focus-h', class: 'card-title', text: 'Focus sessions' }),
        el('span', { text: rows.length ? `${rows.length} on this day` : '' })));
    if (!rows.length) { card.append(el('p', { class: 'faint empty-note', text: 'No focus sessions' })); return card; }
    const list = el('ul', { class: 'session-list' });
    for (const s of rows) {
      const end = Number.isFinite(s.end) ? s.end : s.start;
      const worked = Number.isFinite(s.workedSecs) ? s.workedSecs : (end - s.start) / 1000;
      list.append(el('li', { class: 'session-row' },
        el('span', { class: 'session-time num muted', text: rangeText(s.start, end) }),
        el('span', { class: 'session-name', text: String(s.name || 'Focus') }),
        el('span', { class: 'num', text: fmtDur(worked) })));
    }
    card.append(list);
    return card;
  }

  // A small stacked column per hour, full height meaning a whole hour. Hours
  // before 6 am are left out unless they hold time.
  function hourCard(hourly, cats) {
    const splits = hourSplits(hourly, cats);
    let from = 6;
    for (let h = 0; h < 6; h++) if (splits[h].total > 0) { from = h; break; }
    const chart = el('div', { class: 'hours', role: 'img', style: `--cols:${24 - from}` });
    const labels = el('div', { class: 'hours-axis', 'aria-hidden': 'true', style: `--cols:${24 - from}` });
    const summary = [];
    for (let h = from; h < 24; h++) {
      const s = splits[h];
      const col = el('span', { class: 'hour-col' });
      for (const k of ['p', 'u', 'n']) {
        if (s[k] > 0) col.append(el('i', { class: `hour-seg ${k}`, style: `height:${Math.min(100, (s[k] / 3600) * 100)}%` }));
      }
      chart.append(col);
      if (h % 6 === 0 || h === from) labels.append(el('span', { style: `grid-column:${h - from + 1} / span 4`, text: hourLabel(h) }));
      if (s.total > 0) summary.push(`${hourLabel(h)}: ${fmtDur(s.p)} productive, ${fmtDur(s.u)} distracting, ${fmtDur(s.n)} neutral`);
    }
    chart.setAttribute('aria-label', summary.length ? `By hour. ${summary.join('; ')}` : 'By hour. Nothing tracked');
    return el('section', { class: 'card', 'aria-labelledby': 'td-hour-h' },
      el('div', { class: 'card-head' }, el('h2', { id: 'td-hour-h', class: 'card-title', text: 'By hour' }),
        el('span', { text: 'a full column is an hour' })),
      chart, labels);
  }

  (window.DaybookPages ||= {}).today = {
    title: 'Today',
    mount(view) {
      // Coming back to the page from the nav opens on today, as its name says.
      viewKey = null;
      showAll = false;
      root = el('div');
      view.append(root);
      listener = (ch, area) => {
        if (area !== 'local') return;
        const k = shownKey();
        const keys = [`tracking_${k}`, `hourly_${k}`, 'categories', 'productivitySettings', 'focusHistory'];
        if (!keys.some((k) => k in ch)) return;
        clearTimeout(timer);
        timer = setTimeout(() => render(false), 150);
      };
      chrome.storage.onChanged.addListener(listener);
      return render(true);
    },
    unmount() {
      gen++;
      clearTimeout(timer);
      if (listener) chrome.storage.onChanged.removeListener(listener);
      listener = null;
      root = null;
    },
  };
})();
