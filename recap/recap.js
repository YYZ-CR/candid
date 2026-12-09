// The monthly recap: seven tap-through slides for one month, computed from
// storage on open. ?m=YYYY-MM picks the month (default: last month) and #N
// opens on slide N, so a slide can be linked.

(async () => {
  watchTheme();
  const M = window.DaybookMonth;
  const { MONTHS, WEEKDAYS } = M;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const BACK = '../app/app.html#progress';

  const now = new Date();
  const q = new URLSearchParams(location.search);
  const mk = M.parseMonthKey(q.get('m')) ? q.get('m') : M.lastCompleteMonth(now);
  const { y, m } = M.parseMonthKey(mk);
  const monthName = MONTHS[m];
  const todayKey = dateKey(now);

  const $ = (id) => document.getElementById(id);
  const slideEl = $('rc-slide'), content = $('rc-content'), bars = $('rc-bars');
  $('rc-month').textContent = y === now.getFullYear() ? monthName : `${monthName} ${y}`;
  document.title = `Your ${monthName}`;

  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const T = (tag, cls, text) => el(tag, { class: cls, text });
  function arrow() {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 24 12');
    s.setAttribute('class', 'rc-arrow');
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<path d="M1 6h21M17 1.5 22 6l-5 4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>';
    return s;
  }

  // ── the month, from storage ────────────────────────────────────────────────
  const { all, days } = await readAllDays();
  // Only ever forward: reopening an older month must not bring back the
  // "recap is ready" pill for the newest one.
  if (!(typeof all.recapSeen === 'string' && all.recapSeen >= mk)) await storageSet({ recapSeen: mk });
  const cats = all.categories || {};
  const goal = goalOf(all);
  const rules = (Array.isArray(all.rules) ? all.rules : []).map(sanitizeRule).filter(Boolean);
  const sessions = Array.isArray(all.focusHistory) ? all.focusHistory : [];
  const keys = M.monthDateKeys(y, m).filter((k) => k <= todayKey);
  const split = M.monthSplit(days, cats, y, m);

  const slides = [];
  if (!split.tracked) {
    slides.push(() => ({ cls: 's-page', body: [
      T('p', 'rc-kicker', 'Your month'),
      T('h1', 'serif rc-h1', `Nothing recorded in ${monthName}.`),
      T('p', 'rc-line muted', 'Daybook keeps a recap for every month it has seen some browsing.'),
      el('div', { class: 'rc-end' }, el('a', { class: 'btn btn-solid btn-wide', href: BACK, text: 'Done' })),
    ] }));
  } else {
    buildSlides();
  }

  function buildSlides() {
    // Per hour, across the month: productive seconds, and by domain.
    const hourP = new Array(24).fill(0);
    const hourDom = Array.from({ length: 24 }, () => ({}));
    const unprodDom = {};
    for (const k of keys) {
      const hourly = days[k]?.hourly || {};
      for (let h = 0; h < 24; h++) {
        for (const [d, s] of Object.entries(hourly[h] || {})) {
          const secs = Number(s) || 0;
          if (catOf(cats, d) !== 'productive' || secs <= 0) continue;
          hourP[h] += secs;
          hourDom[h][d] = (hourDom[h][d] || 0) + secs;
        }
      }
      for (const [d, s] of Object.entries(days[k]?.tracking || {})) {
        if (catOf(cats, d) === 'unproductive' && Number(s) > 0) unprodDom[d] = (unprodDom[d] || 0) + Number(s);
      }
    }
    const peakH = hourP.indexOf(Math.max(...hourP));
    const peakDom = Object.entries(hourDom[peakH]).sort((a, b) => b[1] - a[1])[0]?.[0];

    // The best day: the highest focus % among days with two hours scored.
    let best = null;
    for (const k of keys) {
      const s = splitSecs(days[k]?.tracking, cats);
      if (s.p + s.u < 2 * 3600) continue;
      const pct = (100 * s.p) / (s.p + s.u);
      if (!best || pct > best.pctRaw || (pct === best.pctRaw && s.p > best.s.p)) best = { k, s, pctRaw: pct, pct: focusPct(s) };
    }
    const sessionOk = (s) => (Number.isFinite(s.workedSecs) ? s.workedSecs : (s.end - s.start) / 1000) >= SESSION_MIN_SECS;
    const sessionsIn = (pred) => sessions.filter((s) => sessionOk(s) && pred(dateKey(new Date(s.start)))).length;
    const monthSessions = sessionsIn((k) => k.startsWith(mk));

    // Six months to this one, for the focus chart.
    const six = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(y, m - i, 1);
      six.push({ m: d.getMonth(), y: d.getFullYear(), s: M.monthSplit(days, cats, d.getFullYear(), d.getMonth()) });
    }
    const others = six.slice(0, 5).filter((x) => x.s.pct != null);
    const bestYet = split.pct != null && others.length > 0 && others.every((x) => split.pct > x.s.pct);

    // Distracting time, and last month's for comparison.
    const topU = Object.entries(unprodDom).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const prevD = new Date(y, m - 1, 1);
    const prev = M.monthSplit(days, cats, prevD.getFullYear(), prevD.getMonth());

    // The best-kept rule. Days with nothing tracked say nothing about a rule.
    let keptBest = null, anyJudged = false;
    for (const r of rules) {
      let kept = 0, judged = 0;
      for (const k of keys) {
        if (k >= todayKey || !days[k]?.tracking) continue;
        const st = ruleDayStatus(r, k, days[k].hourly, cats, sessions, now);
        if (st === 'kept') { kept++; judged++; } else if (st === 'missed') judged++;
      }
      if (!judged) continue;
      anyJudged = true;
      if (!keptBest || kept > keptBest.kept || (kept === keptBest.kept && kept / judged > keptBest.kept / keptBest.judged)) keptBest = { r, kept, judged };
    }

    // The streak on the eve of the month and at its end, replayed day by day so
    // a break inside the month is seen and a paper unlock is dated.
    const met = {};
    let first = null;
    for (const [k, d] of Object.entries(days)) {
      if (!d.tracking) continue;
      if (!first || k < first) first = k;
      if (dayMeetsGoal(splitSecs(d.tracking, cats), goal)) met[k] = true;
    }
    const metKeys = Object.keys(met).sort();
    const streakOn = (d) => {
      const k = dateKey(d), upto = {};
      for (const x of metKeys) { if (x > k) break; upto[x] = true; }
      return weekStreak(upto, d, first);
    };
    const eve = new Date(y, m, 0);
    const startS = streakOn(eve);
    let prevCur = startS.current, prevBest = startS.best, broken = false, endS = startS;
    const unlocked = [];
    for (const k of keys) {
      const d = parseDateKey(k);
      endS = streakOn(d);
      if (endS.current < prevCur) broken = true;
      for (const p of PAPERS) if (p.weeks > 0 && prevBest < p.weeks && endS.best >= p.weeks) unlocked.push({ p, d });
      prevCur = endS.current; prevBest = endS.best;
    }

    const shownDays = keys.length;

    // 1. Cover
    slides.push(() => ({ cls: 's-ink', body: [
      T('p', 'serif italic rc-your', 'Your'),
      T('h1', 'serif rc-cover', monthName),
      T('p', 'rc-line', `${shownDays} days, one line each.`),
      el('div', { class: 'rc-pic rc-push' }, M.monthPicture(days, cats, y, m, { pitch: 7, line: 4 })),
      T('p', 'rc-foot', 'Tap to begin'),
    ] }));

    // 2. Focus
    slides.push(() => {
      const chart = el('div', { class: 'rc-mchart', role: 'img',
        'aria-label': six.map((x) => `${MONTHS[x.m]}: ${x.s.pct == null ? 'nothing recorded' : x.s.pct + '%'}`).join(', ') });
      six.forEach((x, i) => {
        const here = i === 5;
        chart.append(el('div', { class: `rc-mcol${here ? ' here' : ''}` },
          T('span', 'rc-mval num', x.s.pct == null ? '' : `${x.s.pct}%`),
          el('i', { style: `height:${x.s.pct == null ? 0 : Math.max(4, x.s.pct * 1.7)}px` }),
          T('span', 'rc-mlab', MONTHS[x.m].slice(0, 3))));
      });
      const avg = split.p / 3600 / split.tracked;
      return { cls: 's-prod', body: [
        T('p', 'rc-kicker', 'Leaving neutral sites aside,'),
        T('p', 'serif rc-huge num', `${split.pct ?? 0}%`),
        T('p', 'serif rc-say', `was focused.${bestYet ? ' Your best month yet.' : ''}`),
        el('div', { class: 'rc-push' }, chart),
        T('p', 'rc-foot', `${fmtDur(split.p)} of focus in all, ${avg.toFixed(1)} hours on an average day.`),
      ] };
    });

    // 3. Best day
    slides.push(() => {
      if (!best) {
        return { cls: 's-page', body: [T('p', 'rc-kicker', 'Your best day'),
          T('h2', 'serif rc-h1', 'No day reached two hours of scored time.'),
          T('p', 'rc-line muted', 'A best day needs at least two hours on sites marked productive or distracting.')] };
      }
      const d = parseDateKey(best.k);
      const rib = el('div', { class: 'rc-ribbon' });
      renderRibbon(rib, days[best.k].hourly, cats, {});
      const row = (label, val) => el('div', { class: 'rc-row' }, T('span', 'rc-row-l', label), T('span', 'serif rc-row-v num', val));
      return { cls: 's-page', body: [
        T('p', 'rc-kicker', 'Your best day'),
        T('h2', 'serif rc-h1', `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${monthName}`),
        el('div', { class: 'rc-mid' }, rib),
        el('div', { class: 'rc-rows' },
          row('focused', `${best.pct}%`),
          row('tracked', fmtDur(best.s.total)),
          row('focus sessions', String(sessionsIn((k) => k === best.k))))
      ] };
    });

    // 4. Focus hour
    slides.push(() => {
      if (!(hourP[peakH] > 0)) {
        return { cls: 's-card', body: [T('p', 'rc-kicker', 'You were most focused at'),
          T('h2', 'serif rc-h1', 'No productive time this month.')] };
      }
      const [from, to] = M.monthRange(days, y, m);
      const max = Math.max(...hourP);
      const chart = el('div', { class: 'rc-hchart', role: 'img',
        'aria-label': `Productive time by hour. Most at ${hourLabel(peakH)}: ${fmtDur(hourP[peakH])}.` });
      for (let h = from; h < to; h++) {
        chart.append(el('i', { class: h === peakH ? 'peak' : '', style: `height:${Math.max(2, Math.round((hourP[h] / max) * 210))}px` }));
      }
      const axis = el('div', { class: 'ribbon-axis rc-haxis', 'aria-hidden': 'true' });
      for (let i = 0; i <= 3; i++) {
        const h = Math.round(from + ((to - from) * i) / 3);
        axis.append(el('span', { style: `left:${((h - from) / (to - from)) * 100}%`, text: hourLabel(h) }));
      }
      return { cls: 's-card', body: [
        T('p', 'rc-kicker', 'You were most focused at'),
        T('p', 'serif rc-huge', hourLabel(peakH)),
        peakDom ? T('p', 'rc-line muted', `Most of that hour went to ${peakDom}.`) : null,
        el('div', { class: 'rc-push' }, chart, axis),
      ] };
    });

    // 5. Distractions
    slides.push(() => {
      if (!topU.length) {
        return { cls: 's-unprod', body: [T('p', 'rc-kicker', 'Where the drift went'),
          T('h2', 'serif rc-h1', 'Nowhere. No distracting time at all this month.')] };
      }
      const [top, topSecs] = topU[0];
      const size = Math.max(30, Math.min(60, Math.floor(352 / (top.length * 0.46))));
      const list = el('div', { class: 'rc-push rc-ulist' });
      for (const [d, s] of topU) {
        list.append(el('div', { class: 'rc-urow' },
          el('div', { class: 'rc-urow-t' }, T('span', '', d), T('span', 'num rc-strong', fmtDur(s))),
          el('div', { class: 'rc-ubar' }, el('i', { style: `width:${(100 * s) / topSecs}%` }))));
      }
      let foot = `${fmtDur(split.u)} in all.`;
      if (prev.tracked) {
        const diff = split.u - prev.u;
        const prevName = MONTHS[prevD.getMonth()];
        foot = Math.abs(diff) < 60 ? `About the same as ${prevName}. ${foot}`
          : `${fmtDur(Math.abs(diff))} ${diff < 0 ? 'less' : 'more'} than ${prevName}. ${foot}`;
      }
      return { cls: 's-unprod', body: [
        T('p', 'rc-kicker', 'Where the drift went'),
        el('p', { class: 'serif rc-domain', style: `font-size:${size}px`, text: top }),
        T('p', 'serif rc-say', `took ${fmtDur(topSecs)} of your distracting time.`),
        list,
        T('p', 'rc-foot', foot),
      ] };
    });

    // 6. Rules and streak
    slides.push(() => {
      let ruleLine;
      if (!rules.length) ruleLine = 'No rules yet. You can write one on the Progress page.';
      else if (!anyJudged) ruleLine = `None of your rules were around yet in ${monthName}.`;
      else ruleLine = `You kept “${ruleText(keptBest.r)}” on ${keptBest.kept} of ${plural(keptBest.judged, 'day')}.`;
      const s0 = startS.current, s1 = endS.current;
      const shown = Math.min(s1, 12);
      const carried = broken ? 0 : Math.max(0, Math.min(s0, s1) - (s1 - shown));
      const weekBars = el('div', { class: 'rc-wbars', role: 'img',
        'aria-label': `${plural(s1, 'week')} at the end of ${monthName}${carried ? `, ${carried} of them carried in from before` : ''}` });
      for (let i = 0; i < shown; i++) weekBars.append(el('i', { class: i < carried ? 'old' : '' }));
      const unlock = unlocked[unlocked.length - 1];
      return { cls: 's-deep', body: [
        T('p', 'rc-kicker', 'Your rules'),
        T('p', 'serif rc-say rc-rule', ruleLine),
        el('div', { class: 'rc-push' },
          T('p', 'rc-kicker', 'Your streak'),
          el('p', { class: 'serif rc-streak' }, plural(s0, 'week'), arrow(), el('span', { class: 'sr-only', text: ' to ' }), plural(s1, 'week')),
          shown ? weekBars : null),
        unlock ? el('div', { class: 'rc-unlock' },
          el('span', { class: `rc-swatch sw-${unlock.p.id}`, 'aria-hidden': 'true' }),
          el('div', {}, T('p', 'rc-unlock-t', `Unlocked: ${unlock.p.name} paper`),
            T('p', 'rc-unlock-s', `on ${unlock.d.getDate()} ${monthName}, at ${plural(unlock.p.weeks, 'week')}`))) : null,
      ] };
    });

    // 7. Summary
    slides.push(() => {
      const fig = (v, l) => el('div', { class: 'rc-fig' }, T('p', 'serif rc-fig-v num', v), T('p', 'rc-fig-l', l));
      const bd = best ? parseDateKey(best.k) : null;
      return { cls: 's-page', body: [
        T('h2', 'serif rc-h1', `${monthName}, on one page`),
        el('div', { class: 'rc-pic' }, M.monthPicture(days, cats, y, m, { pitch: 7, line: 4 })),
        el('div', { class: 'rc-figs' },
          fig(`${split.pct ?? 0}%`, 'focused'),
          fig(fmtDur(split.p), 'of focus'),
          fig(bd ? `${bd.getDate()} ${monthName.slice(0, 3)}` : 'None', 'best day'),
          fig(hourP[peakH] > 0 ? hourLabel(peakH) : 'None', 'focus hour'),
          fig(plural(endS.current, 'week'), 'streak'),
          fig(String(monthSessions), 'focus sessions')),
        el('div', { class: 'rc-end' }, el('a', { class: 'btn btn-solid btn-wide', href: BACK, text: 'Done' })),
      ] };
    });
  }

  // ── showing them ───────────────────────────────────────────────────────────
  let at = Math.min(slides.length, Math.max(1, parseInt(location.hash.slice(1), 10) || 1)) - 1;
  function show(i) {
    at = Math.max(0, Math.min(slides.length - 1, i));
    const s = slides[at]();
    slideEl.className = `rc-slide ${s.cls}${at === slides.length - 1 ? ' last' : ''}`;
    slideEl.setAttribute('aria-label', `Slide ${at + 1} of ${slides.length}`);
    content.replaceChildren(...s.body.filter(Boolean));
    bars.replaceChildren(...slides.map((_, j) => el('i', { class: j <= at ? 'on' : '' })));
    $('rc-hint').hidden = slides.length < 2;
    history.replaceState(null, '', `${location.pathname}${location.search}#${at + 1}`);
  }
  slideEl.addEventListener('click', (e) => {
    if (e.target.closest('a, button')) return;
    show(at + 1);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); show(at + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); show(at - 1); }
    else if (e.key === 'Escape') location.href = BACK;
  });
  show(at);
})();
