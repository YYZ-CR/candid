// The Settings page: the goal, how the pages look, the Spotify and Google
// Calendar connections, and the user's data (export, import, clear). Import reads both this extension's backups and the
// old Parrot Productivity export, and takes only what Candid has a use for.

(() => {
  const MODES = [['light', 'Light'], ['night', 'Night'], ['auto', 'Match system']];
  // A picture of each option, so the colours are copied from tokens.css (light mode).
  // In Night the swatches show each paper's night version (tokens.css).
  const NIGHT_SWATCHES = {
    linen: { bg: '#1A1916', card: '#24231F' },
    fog: { bg: '#16191B', card: '#1F2326' },
    clay: { bg: '#1C1714', card: '#27201C' },
  };
  const SWATCHES = {
    linen: { bg: '#F3F1EB', card: '#E9E5DC' },
    fog: { bg: '#F1F3F4', card: '#E3E8EA' },
    clay: { bg: '#F6EFEA', card: '#ECE0D7' },
  };
  const CATS = ['productive', 'unproductive', 'neutral'];
  const DAY_KEY = /^(tracking|hourly)_(\d{4}-\d{2}-\d{2})$/;

  let root = null;
  let gen = 0;
  let listener = null;
  let timer = null;
  let importMsg = null;   // { text, error }
  let confirming = false;
  const drafts = {};      // client IDs typed but not yet connected, by service
  const connMsgs = {};    // { text, error } by service

  async function render() {
    const my = ++gen;
    const st = await storageGet(['productivitySettings', 'appearance', 'unlockedPapers', 'spotify', 'gcal']);
    if (my !== gen || !root) return;
    const focused = document.activeElement?.dataset?.fk;
    root.replaceChildren(build(st));
    if (focused) root.querySelector(`[data-fk="${CSS.escape(focused)}"]`)?.focus();
  }

  function build(st) {
    return el('div', { class: 'page settings' },
      el('header', { class: 'page-head' },
        el('div', null, el('h1', { class: 'serif page-title', text: 'Settings' }),
          el('p', { class: 'page-date muted', text: 'Your goal, how Candid looks, connections, and your data.' }))),
      el('div', { class: 'settings-grid' }, goalCard(goalOf(st)), appearanceCard(st),
        ...SERVICES.map((sv) => connectionCard(sv, st[sv.key] || {})), dataCard()));
  }

  // ── goal ──
  function goalCard(goal) {
    const value = el('span', { class: 'serif goal-value num', text: `${goal}%` });
    const sentence = el('p', { class: 'muted goal-sentence' });
    const say = (g) => { slider.style.setProperty('--fill', `${((g - 10) / 80) * 100}%`); value.textContent = `${g}%`; sentence.textContent = `A day counts when at least ${g}% of your scored time is productive. Neutral time is left out.`; };
    const slider = el('input', { class: 'goal-slider', type: 'range', min: '10', max: '90', step: '5', value: String(goal),
      'aria-label': 'Daily goal, percent productive', 'data-fk': 'goal' });
    say(goal);
    slider.addEventListener('input', () => say(slider.value));
    slider.addEventListener('change', async () => {
      const { productivitySettings = {} } = await storageGet('productivitySettings');
      await storageSet({ productivitySettings: { ...productivitySettings, threshold: Number(slider.value) } });
    });
    return el('section', { class: 'card', 'aria-labelledby': 'se-goal-h' },
      el('div', { class: 'card-head' }, el('h2', { id: 'se-goal-h', class: 'card-title', text: 'Goal' })),
      el('div', { class: 'goal-row' }, value, slider),
      sentence);
  }

  // ── appearance ──
  // "a 2-week", "an 8-week", "an 11-week": the article follows the spoken number.
  const weeksPhrase = (n) => `${/^(8|11|18)/.test(String(n)) ? 'an' : 'a'} ${n}-week`;
  function appearanceCard(st) {
    const app = st.appearance || {};
    const mode = MODES.some(([m]) => m === app.mode) ? app.mode : 'light';
    const paper = SWATCHES[app.paper] ? app.paper : 'linen';
    const unlocked = Array.isArray(st.unlockedPapers) ? st.unlockedPapers : [];
    const write = async (patch) => {
      const { appearance = {} } = await storageGet('appearance');
      await storageSet({ appearance: { paper: 'linen', mode: 'light', ...appearance, ...patch } });
    };

    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Mode' });
    for (const [m, label] of MODES) {
      seg.append(el('button', { class: 'seg-btn', type: 'button', 'aria-pressed': String(m === mode), 'data-fk': `mode-${m}`,
        text: label, onclick: () => { if (m !== mode) write({ mode: m }); } }));
    }

    const papers = el('div', { class: 'papers', role: 'group', 'aria-label': 'Paper' });
    for (const p of PAPERS) {
      const open = p.weeks === 0 || unlocked.includes(p.id);
      const sw = (resolveMode(mode) === 'night' ? NIGHT_SWATCHES : SWATCHES)[p.id];
      const btn = el('button', { class: `paper${p.id === paper ? ' is-on' : ''}${open ? '' : ' is-locked'}`, type: 'button',
        'aria-pressed': String(p.id === paper), disabled: !open, 'data-fk': `paper-${p.id}`,
        'aria-label': open ? `${p.name} paper` : `${p.name} paper, unlocks at ${weeksPhrase(p.weeks)} streak`,
        onclick: () => { if (open && p.id !== paper) write({ paper: p.id }); } },
        el('span', { class: 'paper-swatch', style: `background:${sw.bg}`, 'aria-hidden': 'true' },
          el('i', { style: `background:${sw.card}` })),
        el('span', { class: 'paper-name', text: p.name }),
        el('span', { class: 'paper-note faint small', text: open ? (p.id === paper ? 'In use' : '') : `Unlocks at ${weeksPhrase(p.weeks)} streak` }));
      papers.append(btn);
    }
    return el('section', { class: 'card', 'aria-labelledby': 'se-look-h' },
      el('div', { class: 'card-head' }, el('h2', { id: 'se-look-h', class: 'card-title', text: 'Appearance' })),
      el('p', { class: 'field-label', text: 'Mode' }), seg,
      el('p', { class: 'field-label', text: 'Paper' }), papers,
      el('p', { class: 'faint small', text: 'New papers unlock with your weekly streak, and stay yours once reached. Each has a night version too.' }));
  }

  // ── connections ──
  // Both use the user's own app, so the card shows the one address to register
  // with it and takes its client ID. Neither needs a secret.
  const SERVICES = [
    { key: 'spotify', title: 'Spotify', api: () => window.CandidSpotify,
      what: 'Shows what is playing on the new tab, with play, pause and skip. Needs Spotify Premium.',
      how: ['Create an app at ', ['developer.spotify.com', 'https://developer.spotify.com/dashboard'],
        ', tick Web API, and add the address below as a redirect URI. Then paste the app\'s client ID here.'],
      on: 'Connected. The new tab shows what is playing.' },
    { key: 'gcal', title: 'Google Calendar', api: () => window.CandidCalendar,
      what: 'Lists today\'s events on the new tab. Read-only.',
      how: ['In the ', ['Google Cloud console', 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com'],
        ', enable the Google Calendar API, then create an OAuth client of type Web application with the address below as an authorized redirect URI. Then paste its client ID here.'],
      on: 'Connected. The new tab lists today\'s events.' },
  ];
  function connectionCard(sv, saved) {
    const on = sv.key === 'gcal' ? !!saved.on : !!saved.refresh;
    const hid = `se-${sv.key}-h`;
    const m = connMsgs[sv.key];
    const msg = el('p', { class: `small conn-msg ${m?.error ? 'unprod-ink' : 'muted'}`, role: 'status', text: m?.text || '' });
    const say = (text, error = false) => { connMsgs[sv.key] = { text, error }; msg.className = `small conn-msg ${error ? 'unprod-ink' : 'muted'}`; msg.textContent = text; };
    const head = el('div', { class: 'card-head' }, el('h2', { id: hid, class: 'card-title', text: sv.title }),
      el('span', { class: on ? 'chip chip-prod' : 'chip', text: on ? 'Connected' : 'Not connected' }));
    const card = el('section', { class: 'card conn-card', 'aria-labelledby': hid }, head,
      el('p', { class: 'muted small', text: sv.what }));
    if (on) {
      card.append(el('div', { class: 'data-row conn-on' }, el('p', { class: 'small', text: sv.on }),
        el('button', { class: 'btn', type: 'button', 'data-fk': `${sv.key}-off`, text: 'Disconnect',
          onclick: async () => { connMsgs[sv.key] = null; await sv.api().disconnect(); } })), msg);
      return card;
    }
    // Chrome reads the manifest only when the extension is reloaded, so after an
    // update that added the identity permission the pages can run without it.
    if (!chrome.identity) {
      card.append(el('p', { class: 'small conn-how', text: 'To finish updating Candid, open chrome://extensions and press its reload button, then come back here.' }));
      return card;
    }
    const uri = chrome.identity.getRedirectURL();
    const copy = el('button', { class: 'btn', type: 'button', 'data-fk': `${sv.key}-copy`, text: 'Copy',
      onclick: async () => { await navigator.clipboard.writeText(uri); copy.textContent = 'Copied'; } });
    const field = el('input', { class: 'field', type: 'text', placeholder: 'Client ID', 'aria-label': `${sv.title} client ID`,
      autocomplete: 'off', spellcheck: 'false', 'data-fk': `${sv.key}-id`, value: drafts[sv.key] ?? saved.clientId ?? '' });
    field.addEventListener('input', () => { drafts[sv.key] = field.value; });
    const go = el('button', { class: 'btn btn-solid', type: 'submit', 'data-fk': `${sv.key}-go`, text: 'Connect' });
    const form = el('form', { class: 'conn-row' }, field, go);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = field.value.trim();
      if (!/^[\w.-]+$/.test(id)) { say('Paste the client ID first.', true); field.focus(); return; }
      go.disabled = true;
      say(`Waiting for ${sv.title}…`);
      try {
        await sv.api().connect(id);
        drafts[sv.key] = undefined;
        say('');
      } catch (err) {
        say(`Not connected: ${err.message}`, true);
        go.disabled = false;
      }
    });
    card.append(
      el('p', { class: 'faint small conn-how' }, ...sv.how.map((x) => Array.isArray(x)
        ? el('a', { href: x[1], target: '_blank', rel: 'noreferrer', text: x[0] }) : x)),
      el('p', { class: 'field-label', text: 'Redirect URI' }),
      el('div', { class: 'conn-row' }, el('code', { class: 'conn-uri', text: uri }), copy),
      form, msg);
    return card;
  }

  // ── your data ──
  function dataCard() {
    const file = el('input', { type: 'file', accept: 'application/json,.json', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', id: 'se-import-file' });
    const msg = el('p', { class: `small data-msg ${importMsg?.error ? 'unprod-ink' : 'muted'}`, role: 'status', text: importMsg?.text || '' });
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      msg.className = 'small data-msg muted';
      msg.textContent = 'Importing…';
      importMsg = await importFile(f);
      msg.className = `small data-msg ${importMsg.error ? 'unprod-ink' : 'muted'}`;
      msg.textContent = importMsg.text;
    });

    const clear = el('div', { class: 'clear-row' });
    const drawClear = () => {
      if (!confirming) {
        clear.replaceChildren(
          el('div', null, el('p', { class: 'clear-title', text: 'Clear history' }),
            el('p', { class: 'faint small', text: 'Removes every tracked day and focus session. Your goal, sites and rules stay.' })),
          el('button', { class: 'btn btn-danger', type: 'button', 'data-fk': 'clear', text: 'Clear history',
            onclick: () => { confirming = true; drawClear(); clear.querySelector('[data-fk="clear-cancel"]').focus(); } }));
      } else {
        clear.replaceChildren(
          el('p', { class: 'clear-title unprod-ink', role: 'alert', text: 'Delete all history? This cannot be undone.' }),
          el('div', { class: 'clear-actions' },
            el('button', { class: 'btn', type: 'button', 'data-fk': 'clear-cancel', text: 'Cancel',
              onclick: () => { confirming = false; drawClear(); clear.querySelector('[data-fk="clear"]').focus(); } }),
            el('button', { class: 'btn btn-solid btn-delete', type: 'button', 'data-fk': 'clear-delete', text: 'Delete',
              onclick: async () => {
                const n = await clearHistory();
                confirming = false;
                importMsg = { text: n ? `Cleared ${n} day${n === 1 ? '' : 's'} of history.` : 'There was no history to clear.', error: false };
                msg.className = 'small data-msg muted';
                msg.textContent = importMsg.text;
                drawClear();
                clear.querySelector('[data-fk="clear"]').focus();
              } })));
      }
    };
    drawClear();

    return el('section', { class: 'card data-card', 'aria-labelledby': 'se-data-h' },
      el('div', { class: 'card-head' }, el('h2', { id: 'se-data-h', class: 'card-title', text: 'Your data' })),
      el('div', { class: 'data-row' },
        el('div', null,
          el('p', { class: 'clear-title', text: 'Backup' }),
          el('p', { class: 'faint small', text: 'Export saves everything as a file. Import reads a Candid file or an old Parrot Productivity backup, and never lowers a day you already have.' })),
        el('div', { class: 'data-actions' },
          el('button', { class: 'btn', type: 'button', 'data-fk': 'export', text: 'Export', onclick: exportData }),
          el('button', { class: 'btn', type: 'button', 'data-fk': 'import', text: 'Import', onclick: () => file.click() }),
          file)),
      msg,
      el('hr', { class: 'rule-line' }),
      clear);
  }

  async function exportData() {
    const all = await chrome.storage.local.get(null);
    delete all._session;
    // Sign-in tokens are not data, and a backup file is no place for them.
    delete all.spotify;
    delete all.gcal;
    const payload = { app: 'candid', version: 1, exportedAt: new Date().toISOString(), data: all };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const a = el('a', { href: url, download: `candid-backup-${dateKey(new Date())}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function clearHistory() {
    const all = await chrome.storage.local.get(null);
    const keys = Object.keys(all).filter((k) => DAY_KEY.test(k));
    const days = new Set(keys.map((k) => DAY_KEY.exec(k)[2])).size;
    await chrome.storage.local.remove([...keys, 'focusHistory']);
    return days;
  }

  // ── import ──
  async function importFile(f) {
    let parsed;
    try { parsed = JSON.parse(await f.text()); } catch (_) {
      return { text: 'That file could not be read. It needs to be a backup saved as JSON.', error: true };
    }
    const src = sourceOf(parsed);
    if (!src) return { text: 'That file is not a Candid or Parrot Productivity backup.', error: true };
    const local = await chrome.storage.local.get(null);
    const { writes, days, sites } = planImport(src, local);
    if (!Object.keys(writes).length) return { text: 'Everything in that file is already here.', error: false };
    await chrome.storage.local.set(writes);
    return { text: `Imported ${days} day${days === 1 ? '' : 's'} and ${sites} site${sites === 1 ? '' : 's'}.`, error: false };
  }

  // { data, ours } or null. A Candid export (or Daybook, its old name) and the old
  // extension's export both wrap storage in { app, data }; a bare storage dump is
  // accepted too.
  function sourceOf(p) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
    const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
    if ((p.app === 'candid' || p.app === 'daybook') && isObj(p.data)) return { data: p.data, ours: true };
    if (p.app === 'focus' && isObj(p.data)) return { data: p.data, ours: false };
    if (Object.keys(p).some((k) => DAY_KEY.test(k)) || isObj(p.categories)) return { data: p, ours: false };
    return null;
  }

  const secsOk = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  function validTracking(v) { return isPlain(v) && Object.values(v).every(secsOk); }
  function validHourly(v) {
    return isPlain(v) && Object.entries(v).every(([h, b]) => /^(\d|1\d|2[0-3])$/.test(h) && validTracking(b));
  }
  function totalOf(kind, v) {
    if (!isPlain(v)) return 0;
    let s = 0;
    if (kind === 'tracking') for (const x of Object.values(v)) s += Number(x) || 0;
    else for (const b of Object.values(v)) if (isPlain(b)) for (const x of Object.values(b)) s += Number(x) || 0;
    return s;
  }

  function planImport({ data, ours }, local) {
    const writes = {};
    const days = new Set();
    for (const [k, v] of Object.entries(data)) {
      const m = DAY_KEY.exec(k);
      if (!m || !parseDateKey(m[2])) continue;
      if (m[1] === 'tracking' ? !validTracking(v) : !validHourly(v)) continue;
      // The larger day wins, never the sum, so the same file twice is harmless.
      if (totalOf(m[1], v) > totalOf(m[1], local[k])) { writes[k] = v; days.add(m[2]); }
    }

    let sites = 0;
    if (isPlain(data.categories)) {
      const cats = isPlain(local.categories) ? { ...local.categories } : {};
      for (const [d, c] of Object.entries(data.categories)) {
        if (!CATS.includes(c) || !d || d.length > 253 || /\s/.test(d)) continue;
        if (cats[d] !== c) { cats[d] = c; sites++; }
      }
      if (sites) writes.categories = cats;
    }

    const t = Number(data.productivitySettings?.threshold);
    if (Number.isFinite(t) && t >= 10 && t <= 90 && t !== goalOf(local)) {
      writes.productivitySettings = { ...(isPlain(local.productivitySettings) ? local.productivitySettings : {}), threshold: Math.round(t) };
    }

    if (ours) {
      if (Array.isArray(data.rules)) {
        const incoming = data.rules.map(sanitizeRule).filter(Boolean);
        if (incoming.length) {
          const ids = new Set(incoming.map((r) => r.id));
          const kept = (Array.isArray(local.rules) ? local.rules : []).filter((r) => !ids.has(r?.id));
          const next = [...kept, ...incoming];
          if (JSON.stringify(next) !== JSON.stringify(local.rules)) writes.rules = next;
        }
      }
      if (Array.isArray(data.focusHistory)) {
        const byStart = new Map();
        for (const s of Array.isArray(local.focusHistory) ? local.focusHistory : []) if (s && Number.isFinite(s.start)) byStart.set(s.start, s);
        const before = byStart.size;
        for (const s of data.focusHistory) {
          const clean = cleanSession(s);
          if (clean && !byStart.has(clean.start)) byStart.set(clean.start, clean);
        }
        if (byStart.size !== before) {
          writes.focusHistory = [...byStart.values()].sort((a, b) => a.start - b.start).slice(-FOCUS_HISTORY_MAX);
        }
      }
      if (Array.isArray(data.unlockedPapers)) {
        const have = Array.isArray(local.unlockedPapers) ? local.unlockedPapers : [];
        const add = data.unlockedPapers.filter((p) => PAPERS.some((x) => x.id === p) && !have.includes(p));
        if (add.length) writes.unlockedPapers = [...have, ...new Set(add)];
      }
      const a = data.appearance;
      if (isPlain(a) && SWATCHES[a.paper] && MODES.some(([m]) => m === a.mode) &&
          (local.appearance?.paper !== a.paper || local.appearance?.mode !== a.mode)) {
        writes.appearance = { paper: a.paper, mode: a.mode };
      }
    }
    return { writes, days: days.size, sites };
  }

  function cleanSession(s) {
    if (!isPlain(s) || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end < s.start) return null;
    return {
      name: String(s.name || 'Focus').slice(0, 80),
      start: s.start,
      end: s.end,
      minutes: Number.isFinite(s.minutes) ? s.minutes : Math.round((s.end - s.start) / 60000),
      workedSecs: secsOk(s.workedSecs) ? s.workedSecs : Math.round((s.end - s.start) / 1000),
      finished: s.finished === true,
    };
  }

  (window.CandidPages ||= {}).settings = {
    title: 'Settings',
    async mount(view) {
      root = el('div');
      view.append(root);
      importMsg = null;
      confirming = false;
      listener = (ch, area) => {
        if (area !== 'local' || !['productivitySettings', 'appearance', 'unlockedPapers', 'spotify', 'gcal'].some((k) => k in ch)) return;
        clearTimeout(timer);
        timer = setTimeout(render, 50);
      };
      chrome.storage.onChanged.addListener(listener);
      await render();
      // Bring paper unlocks up to date with the history, once per visit.
      const mine = root;
      const { days, all } = await readAllDays();
      if (root !== mine) return;
      await computeStreak(days, all.categories || {}, goalOf(all));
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
