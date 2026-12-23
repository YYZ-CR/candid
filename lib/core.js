// Pure calculations shared by the service worker (importScripts), every page
// (<script src>) and the tests (vm). No chrome.* calls in here: everything takes
// the stored data as arguments, so one definition of "a day at goal", "a kept
// rule" or "a streak week" serves every surface.

const DEFAULT_GOAL = 60;            // percent, productive / (productive + distracting)
const STREAK_DAYS_PER_WEEK = 4;     // a week counts when this many days reach the goal
const MIN_SCORED_SECS = 10 * 60;    // a day needs this much scored time to count at all
const RULE_GRACE_SECS = 60;         // a stray minute does not break a rule
const SESSION_MIN_SECS = 10 * 60;   // a focus session shorter than this does not count
const OVERRIDE_MS = 5 * 60 * 1000;  // "Allow 5 minutes" on the blocked page
const FOCUS_HISTORY_MAX = 500;

// Paper tones unlocked by the longest weekly streak ever reached.
const PAPERS = [
  { id: 'linen', name: 'Linen', weeks: 0 },
  { id: 'fog', name: 'Fog', weeks: 2 },
  { id: 'clay', name: 'Clay', weeks: 8 },
];

// ── dates ────────────────────────────────────────────────────────────────────
// Local dates, as the user lives them.
function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseDateKey(k) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k || '');
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return dateKey(d) === k ? d : null;
}
// Calendar arithmetic, never milliseconds: adding 24h to a midnight is not the
// next midnight on the two days a year the clocks change.
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); x.setHours(0, 0, 0, 0); return x; }
function mondayOf(d) { const x = addDays(d, 0); return addDays(x, -((x.getDay() + 6) % 7)); }

// ── categories and scoring ───────────────────────────────────────────────────
function catOf(cats, domain) {
  const c = cats && cats[domain];
  return c === 'productive' || c === 'unproductive' ? c : 'neutral';
}
function splitSecs(bucket, cats) {
  const out = { p: 0, u: 0, n: 0, total: 0 };
  for (const [domain, s] of Object.entries(bucket || {})) {
    const secs = Number(s);
    if (!Number.isFinite(secs) || secs <= 0) continue;
    const c = catOf(cats, domain);
    if (c === 'productive') out.p += secs; else if (c === 'unproductive') out.u += secs; else out.n += secs;
    out.total += secs;
  }
  return out;
}
function focusPct(split) {
  const scored = split.p + split.u;
  return scored > 0 ? Math.round((100 * split.p) / scored) : null;
}
function dayMeetsGoal(split, goal) {
  const scored = split.p + split.u;
  return scored >= MIN_SCORED_SECS && (100 * split.p) / scored >= goal;
}
// 24 entries of {p,u,n} seconds from an hourly_ day.
function hourSplits(hourlyDay, cats) {
  const out = [];
  for (let h = 0; h < 24; h++) out.push(splitSecs(hourlyDay && hourlyDay[h], cats));
  return out;
}
function topSites(bucket, n = 8) {
  return Object.entries(bucket || {})
    .map(([d, s]) => [d, Number(s)])
    .filter(([, s]) => Number.isFinite(s) && s > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
}

// ── streak ───────────────────────────────────────────────────────────────────
// `met` is { dateKey: true } for every day at goal. Weeks start on Monday.
// The current week joins the streak as soon as it reaches the count; until then
// it is "in progress" and the streak is the run of full weeks before it.
function weekStreak(met, today, firstKey) {
  const thisMonday = mondayOf(today);
  const countWeek = (monday) => {
    let c = 0;
    for (let i = 0; i < 7; i++) if (met[dateKey(addDays(monday, i))]) c++;
    return c;
  };
  const first = parseDateKey(firstKey) || today;
  const firstMonday = mondayOf(first);
  let best = 0, run = 0;
  for (let m = firstMonday; m < thisMonday; m = addDays(m, 7)) {
    run = countWeek(m) >= STREAK_DAYS_PER_WEEK ? run + 1 : 0;
    if (run > best) best = run;
  }
  const thisCount = countWeek(thisMonday);
  const current = run + (thisCount >= STREAK_DAYS_PER_WEEK ? 1 : 0);
  if (current > best) best = current;
  const thisWeek = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(thisMonday, i);
    const k = dateKey(d);
    thisWeek.push({ key: k, met: !!met[k], today: k === dateKey(today), future: d > today });
  }
  const pastWeeks = [];
  for (let w = 8; w >= 1; w--) {
    const m = addDays(thisMonday, -7 * w);
    if (m < firstMonday) continue;
    pastWeeks.push({ monday: dateKey(m), count: countWeek(m) });
  }
  return { current, best, thisCount, thisWeek, pastWeeks };
}
function unlockedPaperIds(bestWeeks) {
  return PAPERS.filter((p) => bestWeeks >= p.weeks).map((p) => p.id);
}

// ── year grid ────────────────────────────────────────────────────────────────
// Five shades by productive time, fixed steps rather than quantiles, so a
// square means the same thing in March as in November.
function focusLevel(productiveSecs) {
  const h = productiveSecs / 3600;
  if (!(h > 0)) return 0;
  if (h < 1) return 1;
  if (h < 2) return 2;
  if (h < 4) return 3;
  return 4;
}

// ── rules ────────────────────────────────────────────────────────────────────
// { id, kind: 'before'|'after'|'limit'|'sessions', site, hour, minutes, count,
//   block, created }. `site` is a hostname or '*distracting'. Times are whole
// hours, because the hour is the finest thing the tracker records.
const ANY_DISTRACTING = '*distracting';

function siteMatches(site, domain) {
  return domain === site || domain.endsWith('.' + site);
}
function ruleMatchesDomain(rule, domain, cats) {
  if (!domain) return false;
  if (rule.site === ANY_DISTRACTING) return catOf(cats, domain) === 'unproductive';
  return siteMatches(rule.site, domain);
}
function ruleSecs(rule, hourlyDay, cats, fromH = 0, toH = 24) {
  let s = 0;
  for (let h = fromH; h < toH; h++) {
    for (const [domain, secs] of Object.entries((hourlyDay && hourlyDay[h]) || {})) {
      if (ruleMatchesDomain(rule, domain, cats)) s += Number(secs) || 0;
    }
  }
  return s;
}
function sessionsCounted(sessions, key, beforeHour) {
  return (sessions || []).filter((s) => {
    const st = new Date(s.start);
    const secs = Number.isFinite(s.workedSecs) ? s.workedSecs : (s.end - s.start) / 1000;
    return dateKey(st) === key && st.getHours() < beforeHour && secs >= SESSION_MIN_SECS;
  }).length;
}
// 'kept' | 'missed' | 'open' (today, still undecided) | 'none' (before the rule existed)
function ruleDayStatus(rule, key, hourlyDay, cats, sessions, now) {
  if (rule.created && key < rule.created) return 'none';
  const isToday = key === dateKey(now);
  const hr = now.getHours();
  if (rule.kind === 'before') {
    if (ruleSecs(rule, hourlyDay, cats, 0, rule.hour) > RULE_GRACE_SECS) return 'missed';
    return isToday && hr < rule.hour ? 'open' : 'kept';
  }
  if (rule.kind === 'after') {
    if (ruleSecs(rule, hourlyDay, cats, rule.hour, 24) > RULE_GRACE_SECS) return 'missed';
    return isToday ? 'open' : 'kept';
  }
  if (rule.kind === 'limit') {
    if (ruleSecs(rule, hourlyDay, cats) > rule.minutes * 60) return 'missed';
    return isToday ? 'open' : 'kept';
  }
  if (rule.kind === 'sessions') {
    if (sessionsCounted(sessions, key, rule.hour) >= rule.count) return 'kept';
    return isToday && hr < rule.hour ? 'open' : 'missed';
  }
  return 'none';
}
// Does this rule block `domain` right now? Only rules the user marked to block,
// and never a sessions rule, which has nothing to block.
function ruleBlocksNow(rule, domain, cats, now, todaySecsOnRule) {
  if (!rule.block || !ruleMatchesDomain(rule, domain, cats)) return false;
  const hr = now.getHours();
  if (rule.kind === 'before') return hr < rule.hour;
  if (rule.kind === 'after') return hr >= rule.hour;
  if (rule.kind === 'limit') return todaySecsOnRule >= rule.minutes * 60;
  return false;
}
function hourLabel(h) {
  const hh = ((h % 24) + 24) % 24;
  if (hh === 0) return '12 am';
  if (hh === 12) return '12 pm';
  return hh < 12 ? `${hh} am` : `${hh - 12} pm`;
}
function ruleSiteLabel(site) { return site === ANY_DISTRACTING ? 'anything distracting' : site; }
function ruleText(rule) {
  const site = ruleSiteLabel(rule.site);
  if (rule.kind === 'before') return rule.site === ANY_DISTRACTING ? `Nothing distracting before ${hourLabel(rule.hour)}` : `No ${site} before ${hourLabel(rule.hour)}`;
  if (rule.kind === 'after') return rule.site === ANY_DISTRACTING ? `Nothing distracting after ${hourLabel(rule.hour)}` : `No ${site} after ${hourLabel(rule.hour)}`;
  if (rule.kind === 'limit') return `At most ${rule.minutes} min on ${site} a day`;
  if (rule.kind === 'sessions') return `${rule.count} focus session${rule.count === 1 ? '' : 's'} before ${hourLabel(rule.hour)}`;
  return '';
}
// Accepts what a form or an import produces and returns a clean rule, or null.
function sanitizeRule(r) {
  if (!r || typeof r !== 'object') return null;
  const kind = ['before', 'after', 'limit', 'sessions'].includes(r.kind) ? r.kind : null;
  if (!kind) return null;
  const out = { id: String(r.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), kind, block: r.block === true };
  out.created = parseDateKey(r.created) ? r.created : dateKey(new Date());
  if (kind !== 'sessions') {
    const site = String(r.site || '').trim().toLowerCase();
    if (site !== ANY_DISTRACTING) {
      const clean = cleanDomain(site);
      if (!clean) return null;
      out.site = clean;
    } else out.site = site;
  }
  if (kind !== 'limit') {
    const h = Math.round(Number(r.hour));
    if (!(h >= 0 && h <= 23)) return null;
    out.hour = h;
  }
  if (kind === 'limit') {
    const m = Math.round(Number(r.minutes));
    if (!(m >= 1 && m <= 1440)) return null;
    out.minutes = m;
  }
  if (kind === 'sessions') {
    const c = Math.round(Number(r.count));
    if (!(c >= 1 && c <= 12)) return null;
    out.count = c;
    out.block = false;
  }
  return out;
}

// ── domains ──────────────────────────────────────────────────────────────────
// Turns "https://www.GitHub.com/x" or "github.com" into "github.com".
function cleanDomain(input) {
  let s = String(input || '').trim().toLowerCase();
  if (!s) return null;
  if (!/^[a-z]+:\/\//.test(s)) s = 'https://' + s;
  try {
    const host = new URL(s).hostname.replace(/^www\./, '');
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
  } catch (_) { return null; }
}

// ── formatting ───────────────────────────────────────────────────────────────
function fmtDur(secs) {
  const m = Math.round((secs || 0) / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
function fmtClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ── the toolbar icon ─────────────────────────────────────────────────────────
// A lowercase c on a rounded square, the square coloured by how today is going.
// Shapes are in a 16-unit box; tools/make-icons.mjs (the static PNGs) and the
// worker (the live toolbar icon) both draw from this one description.
const ICON_C = {
  corner: 4,                          // the square's corner radius
  ring: { cx: 8.4, cy: 8, r: 3.6 },   // the c: a ring, a little right of centre
  open: Math.PI / 4,                  // half the opening on its right, in radians
  stroke: 2,
  letter: '#F7F4EC',
};
// Before 10 minutes of scored time there is nothing to judge, so the icon
// stays plain ink. Then: green at the goal, amber within 15 points of it,
// terracotta further below. Deeper than the page's fills, so the cream c reads.
const ICON_TONES = { none: '#2A2925', low: '#B8573A', near: '#B07F2A', goal: '#4F7F5C' };
const ICON_NEAR_POINTS = 15;
function iconTone(split, goal) {
  if (!split || split.p + split.u < MIN_SCORED_SECS) return 'none';
  const pct = (100 * split.p) / (split.p + split.u);
  if (pct >= goal) return 'goal';
  return pct >= goal - ICON_NEAR_POINTS ? 'near' : 'low';
}
