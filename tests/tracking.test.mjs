// Tracking core tests, ported from Parrot Productivity's background tests.
// Run with: node tests/tracking.test.mjs

import { load, makeReport, dk } from './harness.mjs';
const { check, eq, near, done } = makeReport();

const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const trackedSecs = (data) => Object.keys(data)
  .filter((k) => k.startsWith('tracking_'))
  .reduce((s, k) => s + Object.values(data[k]).reduce((a, b) => a + b, 0), 0);
const hourlySecs = (data) => Object.keys(data)
  .filter((k) => k.startsWith('hourly_'))
  .reduce((s, k) => s + Object.values(data[k])
    .reduce((a, hr) => a + Object.values(hr).reduce((x, y) => x + y, 0), 0), 0);

// ── a session crossing midnight is split, not discarded ──────────────────────
{
  const yStr = dk(daysAgo(1)), tStr = dk(new Date());
  const { ctx, store } = load();
  const startedAt = new Date(); startedAt.setHours(0, 30, 0, 0);
  const start = startedAt.getTime() - 60 * 60 * 1000;   // 23:30 yesterday
  store.data._session = { domain: 'example.com', start };
  const realNow = Date.now;
  Date.now = () => startedAt.getTime();
  try { await ctx.flushSession(); } finally { Date.now = realNow; }

  const y = store.data[`tracking_${yStr}`], t = store.data[`tracking_${tStr}`];
  check('midnight split: yesterday bucket written', !!y, JSON.stringify(y));
  check('midnight split: today bucket written', !!t, JSON.stringify(t));
  if (y && t) {
    near('midnight split: 30 min to yesterday', y['example.com'], 1800, 2);
    near('midnight split: 30 min to today', t['example.com'], 1800, 2);
    eq('midnight split: no time lost', y['example.com'] + t['example.com'], 3600);
  }
  const hy = store.data[`hourly_${yStr}`];
  check('midnight split: yesterday hour 23 recorded', !!hy && !!hy[23], JSON.stringify(hy));
}

// ── a same-day session lands ─────────────────────────────────────────────────
{
  const { ctx, store } = load();
  store.data._session = { domain: 'foo.com', start: Date.now() - 120 * 1000 };
  await ctx.flushSession();
  const t = store.data[`tracking_${dk(new Date())}`];
  check('same-day session recorded', !!t && t['foo.com'] >= 119, JSON.stringify(t));
}

// ── a stale session is capped at 12 hours ────────────────────────────────────
{
  const { ctx, store } = load();
  store.data._session = { domain: 'stale.com', start: Date.now() - 40 * 24 * 60 * 60 * 1000 };
  await ctx.flushSession();
  const total = trackedSecs(store.data);
  check('stale session capped at 12h', total <= 12 * 3600 + 5, `attributed ${total}s`);
  check('stale session still recorded something', total > 0, `attributed ${total}s`);
}

// ── leaving a tracked site clears state (the ghost session) ──────────────────
{
  const { store, peek, poke } = load();
  poke('isIdle = false; isFocused = true;');
  poke(`startTracking(1, 'https://reddit.com/r/all')`);
  eq('tracking started on a real site', peek('activeDomain'), 'reddit.com');
  poke(`startTracking(1, 'chrome://newtab/')`);
  eq('ghost session: activeDomain cleared on untracked page', peek('activeDomain'), null);
  eq('ghost session: trackingStart cleared', peek('trackingStart'), null);
  eq('ghost session: _session removed', '_session' in store.data, false);
  poke(`startTracking(1, 'https://reddit.com/')`);
  eq('tracking resumes on a real site', peek('activeDomain'), 'reddit.com');
  poke('isFocused = false');
  poke(`startTracking(1, 'https://reddit.com/')`);
  eq('ghost session: unfocused clears too', peek('activeDomain'), null);
}

// ── concurrent flushes must not lose or double-count time ────────────────────
{
  const today = dk(new Date());
  // Start a session in memory and flush it, the shape of a tab switch. The flush
  // claims synchronously, so two calls before awaiting put two DIFFERENT
  // sessions in flight at once.
  const beginAndFlush = (h, domain, secs, endTs) => {
    h.poke(`activeDomain = ${JSON.stringify(domain)}; trackingStart = ${endTs - secs * 1000};`);
    return h.ctx.flushSession();
  };

  {
    const h = load({});
    h.poke(`activeDomain = 'a.com'; trackingStart = ${Date.now() - 60000};`);
    await Promise.all([h.ctx.flushSession(), h.ctx.flushSession()]);
    eq('flush race: one session flushed twice is counted once', trackedSecs(h.store.data), 60);
  }
  {
    const h = load({});
    const now = Date.now();
    await Promise.all([beginAndFlush(h, 'a.com', 60, now), beginAndFlush(h, 'a.com', 30, now)]);
    eq('flush race: two concurrent flushes of one domain both land', trackedSecs(h.store.data), 90);
    eq('flush race: hourly totals match daily', hourlySecs(h.store.data), 90);
  }
  // The hour boundary on a FIXED clock: 10:59:30.400 to 11:00:30.400 local is
  // chunks of 29,600ms and 30,400ms. Floored separately that is 59; carried, 60.
  {
    const h = load({});
    const end = new Date(2026, 6, 30, 11, 0, 30, 400).getTime();
    const realNow = Date.now;
    Date.now = () => end;
    try { await beginAndFlush(h, 'a.com', 60, end); } finally { Date.now = realNow; }
    eq('flush boundary: a session across an hour edge keeps all 60 seconds', trackedSecs(h.store.data), 60);
    eq('flush boundary: the hour buckets keep them too', hourlySecs(h.store.data), 60);
    const hourDay = h.store.data[`hourly_${dk(new Date(end))}`] || {};
    check('flush boundary: the session is split across both hours', !!hourDay['10'] && !!hourDay['11'],
      JSON.stringify(Object.keys(hourDay)));
  }
  {
    const h = load({});
    const now = Date.now();
    await Promise.all([beginAndFlush(h, 'a.com', 60, now), beginAndFlush(h, 'b.com', 30, now)]);
    const day = h.store.data[`tracking_${today}`] || {};
    eq('flush race: a concurrent flush does not erase the other domain', day['a.com'], 60);
    eq('flush race: and records the second domain too', day['b.com'], 30);
  }
  {
    const h = load({});
    const anchor = new Date(); anchor.setHours(0, 20, 0, 0);
    const NOW = anchor.getTime();
    const realNow = Date.now;
    Date.now = () => NOW;
    try {
      await Promise.all([beginAndFlush(h, 'a.com', 1800, NOW), beginAndFlush(h, 'a.com', 600, NOW)]);
    } finally { Date.now = realNow; }
    eq('flush race: the pre-midnight half of a crossing session survives',
      h.store.data[`tracking_${dk(new Date(NOW - 86400000))}`]?.['a.com'], 600);
    eq('flush race: the post-midnight half is not clobbered',
      h.store.data[`tracking_${dk(new Date(NOW))}`]?.['a.com'], 1800);
  }
  {
    const h = load({ _session: { domain: 'a.com', start: Date.now() - 60000 } });
    await Promise.all([h.ctx.flushSession(), h.ctx.flushSession()]);
    eq('flush race: a recovered session is banked exactly once', trackedSecs(h.store.data), 60);
    eq('flush race: the claimed _session is consumed', '_session' in h.store.data, false);
  }
  {
    const h = load({});
    const now = Date.now();
    const pA = beginAndFlush(h, 'a.com', 60, now);
    h.poke(`activeDomain = 'b.com'; trackingStart = ${now - 30000};`);
    const pB = h.sendMessage({ type: 'FLUSH_NOW' });
    await Promise.all([pA, pB]);
    eq('flush race: an in-flight flush survives a concurrent FLUSH_NOW', trackedSecs(h.store.data), 90);
  }
  // Storage that answers `get` at once and dawdles over `remove`: the fast path
  // must not depend on calls being serviced in order.
  {
    const h = load({ _session: { domain: 'a.com', start: Date.now() - 60000 } }, (op) => (op === 'remove' ? 8 : 0));
    h.poke(`activeDomain = 'a.com'; trackingStart = ${Date.now() - 60000};`);
    await Promise.all([h.ctx.flushSession(), h.ctx.flushSession()]);
    eq('flush race: a fast-path flush is counted once even when storage reorders', trackedSecs(h.store.data), 60);
    eq('flush race: reordering does not resurrect _session', '_session' in h.store.data, false);
  }
  // Conservation fuzz: storage resolves after a random number of hops, and the
  // assertion is that every second handed to the tracker comes back out.
  {
    const RUNS = 300;
    let violations = 0, firstFailure = null;
    for (let run = 0; run < RUNS; run++) {
      let seed = (run * 2654435761 + 12345) >>> 0;
      const rnd = (n) => { seed = (seed * 1103515245 + 12345) >>> 0; return (seed >>> 8) % n; };
      const anchor = new Date();
      anchor.setHours(run % 2 ? 0 : 13, 20, 0, 0);   // half the runs straddle midnight
      const NOW = anchor.getTime();
      const h = load({}, () => rnd(5));
      const realNow = Date.now;
      Date.now = () => NOW;
      let expected = 0;
      try {
        if (rnd(2) === 0) {   // cold worker: two callers reach for one `_session`
          const secs = 1 + rnd(3000);
          expected += secs;
          h.store.data._session = { domain: 'a.com', start: NOW - secs * 1000 };
          h.poke('activeDomain = null; trackingStart = null;');
          await Promise.all([h.ctx.flushSession(), h.ctx.flushSession()]);
        }
        const ops = [];
        for (let i = 0, n = 2 + rnd(5); i < n; i++) {   // warm worker: a burst of tab switches
          const domain = ['a.com', 'b.com', 'c.com'][rnd(3)];
          const secs = 1 + rnd(3000);
          expected += secs;
          const start = NOW - secs * 1000;
          h.store.data._session = { domain, start };
          h.poke(`activeDomain = ${JSON.stringify(domain)}; trackingStart = ${start};`);
          ops.push(h.ctx.flushSession());
        }
        await Promise.all(ops);
      } finally { Date.now = realNow; }
      const got = trackedSecs(h.store.data), gotH = hourlySecs(h.store.data);
      if (got !== expected || gotH !== expected) {
        violations++;
        firstFailure ??= `run ${run}: expected ${expected}s, daily ${got}s, hourly ${gotH}s`;
      }
    }
    eq(`flush race: conservation over ${RUNS} random interleavings${firstFailure ? `, ${firstFailure}` : ''}`, violations, 0);
  }
}

// ── domains ──────────────────────────────────────────────────────────────────
{
  const h = load({});
  const PDF = 'file:///C:/Users/me/Downloads/Print.pdf';
  eq('domains: a file: URL maps to the local-files bucket', h.ctx.extractDomain(PDF), 'local-files');
  eq('domains: (control) a file: URL has no hostname', new URL(PDF).hostname, '');
  eq('domains: www. is dropped', h.ctx.extractDomain('https://www.example.com/a'), 'example.com');
  eq('domains: browser pages are untracked', h.ctx.extractDomain('chrome://settings'), null);
  eq('domains: extension pages are untracked', h.ctx.extractDomain('chrome-extension://abc/x.html'), null);
}

// ── install seeds categories without overwriting ─────────────────────────────
{
  const h = load({});
  await h.ctx.fillMissingDefaults();
  eq('defaults: categories seeded on a fresh profile', h.store.data.categories?.['github.com'], 'productive');
  const h2 = load({ categories: { 'mine.com': 'productive' } });
  await h2.ctx.fillMissingDefaults();
  eq('defaults: an existing category map is left alone', JSON.stringify(h2.store.data.categories), '{"mine.com":"productive"}');
}

done();
