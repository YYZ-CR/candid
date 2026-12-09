// Tests for lib/core.js (streak, rules, levels) and for the worker's blocking
// and focus sessions. Run with: node tests/core.test.mjs

import { load, loadCore, makeReport, dk } from './harness.mjs';
const { check, eq, done } = makeReport();
const c = loadCore();

// ── scoring ──────────────────────────────────────────────────────────────────
{
  const cats = { 'a.com': 'productive', 'b.com': 'unproductive' };
  const s = c.splitSecs({ 'a.com': 3600, 'b.com': 1200, 'x.com': 600, 'bad.com': 'junk', 'neg.com': -5 }, cats);
  eq('split: productive', s.p, 3600);
  eq('split: distracting', s.u, 1200);
  eq('split: uncategorised counts as neutral', s.n, 600);
  eq('split: junk and negative values are ignored', s.total, 5400);
  eq('focus %: neutral time is left out', c.focusPct(s), 75);
  eq('focus %: nothing scored is null, not 0', c.focusPct({ p: 0, u: 0 }), null);
  check('goal: 75% meets a 60% goal', c.dayMeetsGoal(s, 60));
  check('goal: exactly at the goal counts', c.dayMeetsGoal({ p: 600, u: 400 }, 60));
  check('goal: (control) one point below does not', !c.dayMeetsGoal({ p: 590, u: 410 }, 60));
  check('goal: a few scored minutes are not a day', !c.dayMeetsGoal({ p: 300, u: 0 }, 60));
}

// ── weekly streak, 4 of 7 ────────────────────────────────────────────────────
{
  // Wednesday 2 December 2026. Weeks start on Monday.
  const today = new Date(2026, 11, 2);
  const met = {};
  const mark = (y, m, d) => { met[dk(new Date(y, m, d))] = true; };
  // Three full weeks before this one, each with exactly 4 days at goal.
  for (const mon of [9, 16, 23]) for (let i = 0; i < 4; i++) mark(2026, 10, mon + i);
  // The week before those had only 3, so the streak began after it.
  for (let i = 0; i < 3; i++) mark(2026, 10, 2 + i);
  // This week: Monday and Tuesday so far.
  mark(2026, 10, 30); mark(2026, 11, 1);
  const s = c.weekStreak(met, today, '2026-11-01');
  eq('streak: three full weeks of 4 days count', s.current, 3);
  eq('streak: this week is not yet counted at 2 days', s.thisCount, 2);
  eq('streak: this week has 7 days', s.thisWeek.length, 7);
  eq('streak: the week starts on Monday', s.thisWeek[0].key, '2026-11-30');
  check('streak: today is marked', s.thisWeek[2].today);
  check('streak: Thursday is in the future', s.thisWeek[3].future);

  // A week of 3 breaks it.
  const broken = { ...met };
  delete broken[dk(new Date(2026, 10, 18))];
  eq('streak: (control) a 3-day week breaks the run', c.weekStreak(broken, today, '2026-11-01').current, 1);

  mark(2026, 11, 2); mark(2026, 11, 3);
  // Two more days reach 4: the current week joins immediately.
  const s2 = c.weekStreak(met, new Date(2026, 11, 3), '2026-11-01');
  eq('streak: this week joins the moment it reaches 4', s2.current, 4);
  eq('streak: best remembers the longer run', c.weekStreak(met, new Date(2027, 0, 20), '2026-11-01').best, 4);
}

// ── papers ───────────────────────────────────────────────────────────────────
eq('papers: none earned at 0 weeks but Linen', c.unlockedPaperIds(0).join(), 'linen');
eq('papers: Fog at 2 weeks', c.unlockedPaperIds(2).join(), 'linen,fog');
eq('papers: Clay at 8 weeks', c.unlockedPaperIds(8).join(), 'linen,fog,clay');

// ── year grid levels ─────────────────────────────────────────────────────────
eq('level: nothing', c.focusLevel(0), 0);
eq('level: under an hour', c.focusLevel(1800), 1);
eq('level: an hour is the second step', c.focusLevel(3600), 2);
eq('level: four hours and up', c.focusLevel(5 * 3600), 4);

// ── rules ────────────────────────────────────────────────────────────────────
{
  const cats = { 'youtube.com': 'unproductive', 'reddit.com': 'unproductive', 'github.com': 'productive' };
  const before = c.sanitizeRule({ kind: 'before', site: 'https://www.YouTube.com/watch', hour: 12, block: true, created: '2026-11-01' });
  eq('rule: site is cleaned', before.site, 'youtube.com');
  eq('rule: text', c.ruleText(before), 'No youtube.com before 12 pm');
  eq('rule: bad hour is rejected', c.sanitizeRule({ kind: 'before', site: 'a.com', hour: 30 }), null);
  eq('rule: unknown kind is rejected', c.sanitizeRule({ kind: 'never', site: 'a.com', hour: 3 }), null);
  eq('rule: a sessions rule never blocks', c.sanitizeRule({ kind: 'sessions', count: 2, hour: 12, block: true }).block, false);

  const now = new Date(2026, 11, 2, 15, 0);
  const key = '2026-12-01';
  const clean = { 9: { 'github.com': 3000 }, 13: { 'youtube.com': 900 } };
  eq('rule before: time after the window does not count', c.ruleDayStatus(before, key, clean, cats, [], now), 'kept');
  const broke = { 10: { 'm.youtube.com': 400 } };
  eq('rule before: a subdomain in the window breaks it', c.ruleDayStatus(before, key, broke, cats, [], now), 'missed');
  eq('rule before: a stray minute is forgiven', c.ruleDayStatus(before, key, { 10: { 'youtube.com': 50 } }, cats, [], now), 'kept');
  eq('rule before: today before noon is still open', c.ruleDayStatus(before, dk(now), {}, cats, [], new Date(2026, 11, 2, 9)), 'open');
  eq('rule: days before it existed are none', c.ruleDayStatus(before, '2026-10-01', broke, cats, [], now), 'none');

  const limit = c.sanitizeRule({ kind: 'limit', site: 'reddit.com', minutes: 30, created: '2026-11-01' });
  eq('rule limit: text', c.ruleText(limit), 'At most 30 min on reddit.com a day');
  eq('rule limit: 29 minutes is kept', c.ruleDayStatus(limit, key, { 20: { 'reddit.com': 29 * 60 } }, cats, [], now), 'kept');
  eq('rule limit: 31 minutes is missed', c.ruleDayStatus(limit, key, { 20: { 'reddit.com': 31 * 60 } }, cats, [], now), 'missed');

  const after = c.sanitizeRule({ kind: 'after', site: '*distracting', hour: 22, created: '2026-11-01' });
  eq('rule after: text', c.ruleText(after), 'Nothing distracting after 10 pm');
  eq('rule after: any distracting site counts', c.ruleDayStatus(after, key, { 23: { 'reddit.com': 600 } }, cats, [], now), 'missed');
  eq('rule after: (control) a productive site does not', c.ruleDayStatus(after, key, { 23: { 'github.com': 600 } }, cats, [], now), 'kept');

  const sessions = c.sanitizeRule({ kind: 'sessions', count: 2, hour: 12, created: '2026-11-01' });
  const at = (h, m) => new Date(2026, 11, 1, h, m).getTime();
  const two = [{ start: at(9, 0), end: at(9, 30), workedSecs: 1800 }, { start: at(10, 0), end: at(10, 25), workedSecs: 1500 }];
  eq('rule sessions: two before noon is kept', c.ruleDayStatus(sessions, key, {}, cats, two, now), 'kept');
  const short = [two[0], { start: at(10, 0), end: at(10, 5), workedSecs: 300 }];
  eq('rule sessions: a five-minute session does not count', c.ruleDayStatus(sessions, key, {}, cats, short, now), 'missed');

  check('blocks: a before rule blocks inside its window', c.ruleBlocksNow(before, 'youtube.com', cats, new Date(2026, 11, 2, 9), 0));
  check('blocks: and not after it', !c.ruleBlocksNow(before, 'youtube.com', cats, new Date(2026, 11, 2, 13), 0));
  check('blocks: a rule without block never blocks', !c.ruleBlocksNow({ ...before, block: false }, 'youtube.com', cats, new Date(2026, 11, 2, 9), 0));
  check('blocks: a limit blocks once used up', c.ruleBlocksNow({ ...limit, block: true }, 'reddit.com', cats, now, 30 * 60));
  check('blocks: (control) and not before', !c.ruleBlocksNow({ ...limit, block: true }, 'reddit.com', cats, now, 29 * 60));
}

// ── worker: blocking ─────────────────────────────────────────────────────────
{
  const rule = { id: 'r1', kind: 'before', site: 'youtube.com', hour: 24 - 1, block: true, created: '2026-01-01' };
  // hour 23: "before 11 pm" is in force all day except the last hour.
  const h = load({ rules: [rule], categories: {} });
  const realNow = Date.now;
  const noon = new Date(); noon.setHours(12, 0, 0, 0);
  const RealDate = Date;
  h.ctx.Date = class extends RealDate {
    constructor(...a) { return a.length ? new RealDate(...a) : new RealDate(noon.getTime()); }
    static now() { return noon.getTime(); }
  };
  try {
    const blocked = await h.ctx.maybeBlock(5, 'https://www.youtube.com/watch?v=1');
    check('block: a blocking rule redirects the tab', blocked);
    const url = h.tabs.updated[0]?.url || '';
    check('block: to the blocked page, naming the domain and rule', url.includes('blocked/blocked.html') && url.includes('d=youtube.com') && url.includes('id=r1'), url);
    eq('block: (control) another site is not blocked', await h.ctx.maybeBlock(5, 'https://github.com/'), false);

    // The override, asked for by the blocked page itself.
    const sender = { url: 'chrome-extension://test/blocked/blocked.html?d=youtube.com&r=rule' };
    const res = await h.sendMessage({ type: 'GRANT_OVERRIDE', domain: 'evil.com' }, sender);
    check('override: granted from the blocked page', res.ok);
    check('override: for the domain in the page URL, not the message', h.store.data.overrides?.['youtube.com'] && !h.store.data.overrides?.['evil.com']);
    eq('override: lets the site through', await h.ctx.maybeBlock(5, 'https://youtube.com/'), false);
    const res2 = await h.sendMessage({ type: 'GRANT_OVERRIDE' }, { url: 'https://youtube.com/?d=youtube.com' });
    eq('override: refused from any other page', res2.ok, false);
  } finally { Date.now = realNow; }
}

// ── worker: focus sessions ───────────────────────────────────────────────────
{
  const h = load({});
  let t = new Date(2026, 11, 2, 9, 0).getTime();
  const realNow = Date.now;
  Date.now = () => t;
  try {
    await h.sendMessage({ type: 'FOCUS_START', name: 'Lab report', minutes: 25, allowlist: ['https://GitHub.com/x', 'docs.google.com', 'nonsense'] });
    const f = h.store.data.activeFocus;
    eq('focus: started', f?.name, 'Lab report');
    eq('focus: allowlist cleaned', f?.allowlist.join(), 'github.com,docs.google.com');
    check('focus: the end alarm is set', h.alarmState.get('focus-end')?.when === t + 25 * 60000);
    eq('focus: a second start is refused', (await h.sendMessage({ type: 'FOCUS_START', name: 'Other' })).ok, false);

    check('focus: an allowed site is not blocked', !(await h.ctx.blockReason('https://docs.google.com/d/1')));
    eq('focus: anything else is', (await h.ctx.blockReason('https://reddit.com/'))?.reason, 'focus');

    t += 10 * 60000;
    await h.sendMessage({ type: 'FOCUS_PAUSE' });
    eq('focus: paused keeps the time left', h.store.data.activeFocus.pausedRemainingMs, 15 * 60000);
    check('focus: paused sessions do not block', !(await h.ctx.blockReason('https://reddit.com/')));
    t += 60 * 60000;   // an hour away
    await h.ctx.reconcileFocus();
    check('focus: a paused session never expires', !!h.store.data.activeFocus);
    await h.sendMessage({ type: 'FOCUS_RESUME' });
    eq('focus: resume restores the deadline', h.store.data.activeFocus.deadline, t + 15 * 60000);

    // The alarm is lost (a reload) and the deadline passes while asleep.
    h.alarmState.clear();
    const deadline = h.store.data.activeFocus.deadline;
    t = deadline + 3 * 3600000;
    await h.ctx.reconcileFocus();
    await h.ctx.reconcileFocus();
    const hist = h.store.data.focusHistory || [];
    eq('focus: the heartbeat ends it exactly once', hist.length, 1);
    eq('focus: dated at the deadline, not at wake-up', hist[0]?.end, deadline);
    eq('focus: worked time excludes the pause', hist[0]?.workedSecs, 25 * 60);
    check('focus: active session cleared', !('activeFocus' in h.store.data));
  } finally { Date.now = realNow; }
}

done();
