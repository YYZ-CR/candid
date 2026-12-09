// A year of believable browsing for screenshots, relative to the real today.
// Deterministic per date (a seeded generator keyed on the date), so the same
// day always looks the same. Not used by the extension itself.

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const dk = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const SPLIT = {
  p: [['github.com', 0.45], ['docs.google.com', 0.3], ['stackoverflow.com', 0.15], ['overleaf.com', 0.1]],
  u: [['youtube.com', 0.5], ['reddit.com', 0.35], ['instagram.com', 0.15]],
  n: [['wikipedia.org', 0.6], ['news.ycombinator.com', 0.4]],
};

// Minutes of productive / distracting / neutral per hour, 6 am to midnight.
// `trend` runs from 0.55 a year ago to 1 today: the user gets better over time.
function dayHours(d, uptoHour, trend) {
  const r = rng(d.getFullYear() * 500 + d.getMonth() * 40 + d.getDate());
  for (let i = 0; i < 3; i++) r();
  const dow = d.getDay(), wk = dow === 0 || dow === 6;
  if (r() < 0.04) return null;
  const H = {};
  for (let h = 6; h < 24 && h < uptoHour; h++) {
    let p = 0, u = 0, n = 0;
    const x = r(), y = r(), z = r();
    if (!wk && h >= 9 && h < 17 && h !== 12) { if (x < 0.85) { p = (22 + y * 34) * trend; u = (1 - trend) * z * 40 + (x < 0.12 ? 10 : 0); n = z * 8; } }
    else if (!wk && h === 12) { n = 10 + y * 20; u = z * 20; }
    else if (h >= 19 && h < 23) { if (x < 0.65) { u = (8 + y * 30) * (1.3 - trend * 0.5); n = z * 12; if (z < 0.25) p = 10 + y * 20; } }
    else if (wk && h >= 10 && h < 19) { if (x < 0.45) { n = y * 20; u = z * 25; if (x < 0.15) p = 15 + y * 30; } }
    else if (h >= 7 && h < 9 && x < 0.35) { n = 5 + y * 15; }
    const t = p + u + n;
    if (t > 60) { p *= 60 / t; u *= 60 / t; n *= 60 / t; }
    if (t > 0) H[h] = { p, u, n };
  }
  return H;
}

export function sampleStorage({ now = new Date(), days = 400, focus = false, empty = false } = {}) {
  const out = {};
  if (empty) return out;
  for (let i = days; i >= 0; i--) {
    const d = new Date(now); d.setDate(d.getDate() - i); d.setHours(0, 0, 0, 0);
    const H = dayHours(d, i === 0 ? now.getHours() : 24, 0.55 + 0.45 * Math.min(1, (days - i) / 300));
    if (!H) continue;
    const tracking = {}, hourly = {};
    for (const [h, mins] of Object.entries(H)) {
      for (const k of ['p', 'u', 'n']) {
        for (const [domain, share] of SPLIT[k]) {
          const secs = Math.round(mins[k] * share * 60);
          if (secs < 5) continue;
          (hourly[h] ||= {})[domain] = secs;
          tracking[domain] = (tracking[domain] || 0) + secs;
        }
      }
    }
    if (Object.keys(tracking).length) { out[`tracking_${dk(d)}`] = tracking; out[`hourly_${dk(d)}`] = hourly; }
  }
  const created = dk(new Date(now.getTime() - 60 * 86400000));
  out.rules = [
    { id: 'r1', kind: 'before', site: 'youtube.com', hour: 12, block: false, created },
    { id: 'r2', kind: 'sessions', count: 2, hour: 12, block: false, created },
    { id: 'r3', kind: 'limit', site: 'reddit.com', minutes: 30, block: true, created },
    { id: 'r4', kind: 'after', site: '*distracting', hour: 22, block: false, created },
  ];
  const hist = [];
  for (let i = 60; i >= 0; i--) {
    const d = new Date(now); d.setDate(d.getDate() - i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const r = rng(i * 7 + 3);
    for (const [h, m, name] of [[9, 5, 'Problem set'], [10, 40, 'Reading: chapter 5'], [14, 10, 'Lab report']]) {
      if (r() < 0.25) continue;
      const start = new Date(d); start.setHours(h, m, 0, 0);
      if (start > now) continue;
      const mins = 25 + Math.round(r() * 30);
      hist.push({ name, start: start.getTime(), end: start.getTime() + mins * 60000, minutes: 45, workedSecs: mins * 60, finished: mins >= 45 });
    }
  }
  out.focusHistory = hist;
  if (focus) {
    const start = now.getTime() - 26 * 60000;
    out.activeFocus = { name: 'Finish lab report draft', start, minutes: 45, allowlist: ['github.com', 'docs.google.com', 'overleaf.com'],
      deadline: start + 45 * 60000, segStart: start, workedMs: 0, pausedRemainingMs: null };
  }
  return out;
}

export const SAMPLE_CATEGORIES = { 'overleaf.com': 'productive' };
