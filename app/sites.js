// The Sites page: how each site counts. A domain with no entry in `categories`
// is unsorted (and counts as neutral); an explicit 'neutral' is a choice the
// user made, so it leaves the unsorted list.

(() => {
  const UNSORTED_DAYS = 30;
  const UNSORTED_MAX = 10;
  const SEGMENTS = [['productive', 'Productive'], ['neutral', 'Neutral'], ['unproductive', 'Distracting']];
  const ICON_X = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 3.5l7 7m0-7-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

  let root = null;
  let gen = 0;
  let listener = null;
  let timer = null;
  let query = '';
  let addMsg = null;    // { text, error } shown under the add form
  let addDraft = '';    // the add field survives a repaint
  let addCat = 'productive';  // and so does the category picked for it

  function recentKeys() {
    const out = [];
    const today = new Date();
    for (let i = 0; i < UNSORTED_DAYS; i++) out.push(`tracking_${dateKey(addDays(today, -i))}`);
    return out;
  }

  async function render() {
    const my = ++gen;
    const keys = recentKeys();
    const st = await storageGet(['categories', ...keys]);
    if (my !== gen || !root) return;
    const cats = st.categories || {};
    const recent = {};
    for (const k of keys) {
      for (const [d, s] of Object.entries(st[k] || {})) {
        const secs = Number(s);
        if (Number.isFinite(secs) && secs > 0) recent[d] = (recent[d] || 0) + secs;
      }
    }
    const focused = document.activeElement?.dataset?.fk;
    root.replaceChildren(build(cats, recent));
    if (focused) root.querySelector(`[data-fk="${CSS.escape(focused)}"]`)?.focus();
  }

  async function setCat(domain, cat) {
    const { categories = {} } = await storageGet('categories');
    const next = { ...categories };
    if (cat == null) delete next[domain]; else next[domain] = cat;
    await storageSet({ categories: next });
  }

  function build(cats, recent) {
    const head = el('header', { class: 'page-head' },
      el('div', null,
        el('h1', { class: 'serif page-title', text: 'Sites' }),
        el('p', { class: 'page-date muted', text: 'Productive time counts toward your goal. Neutral time is left out.' })));
    return el('div', { class: 'page sites' }, head,
      el('div', { class: 'sites-grid' },
        el('div', { class: 'sites-side' }, unsortedCard(cats, recent), addCard()),
        yourSitesCard(cats, recent)));
  }

  function unsortedCard(cats, recent) {
    const rows = Object.entries(recent)
      .filter(([d]) => !Object.prototype.hasOwnProperty.call(cats, d))
      .sort((a, b) => b[1] - a[1])
      .slice(0, UNSORTED_MAX);
    if (!rows.length) return null;
    const list = el('ul', { class: 'unsorted-list' });
    for (const [domain, secs] of rows) {
      list.append(el('li', { class: 'unsorted-row' },
        el('div', { class: 'unsorted-name' },
          el('span', { class: 'site-domain', title: domain, text: domain }),
          el('span', { class: 'faint small num', text: `${fmtDur(secs)} in 30 days` })),
        el('div', { class: 'unsorted-actions', role: 'group', 'aria-label': `Sort ${domain}` },
          el('button', { class: 'btn btn-sm chip-prod', type: 'button', 'data-fk': `u-p:${domain}`, text: 'Productive', onclick: () => setCat(domain, 'productive') }),
          el('button', { class: 'btn btn-sm chip-unprod', type: 'button', 'data-fk': `u-u:${domain}`, text: 'Distracting', onclick: () => setCat(domain, 'unproductive') }),
          el('button', { class: 'btn btn-sm', type: 'button', 'data-fk': `u-n:${domain}`, text: 'Neutral', onclick: () => setCat(domain, 'neutral') }))));
    }
    return el('section', { class: 'card', 'aria-labelledby': 'st-unsorted-h' },
      el('div', { class: 'card-head' }, el('h2', { id: 'st-unsorted-h', class: 'card-title', text: 'Not sorted yet' }),
        el('span', { text: 'most time in the last 30 days' })),
      list);
  }

  function addCard() {
    const input = el('input', { class: 'field add-domain', type: 'text', placeholder: 'example.com', 'aria-label': 'Site address',
      autocomplete: 'off', spellcheck: 'false', 'data-fk': 'add-domain', value: addDraft });
    input.addEventListener('input', () => { addDraft = input.value; });
    const seg = el('div', { class: 'seg add-cat', role: 'group', 'aria-label': 'Counts as' });
    for (const [value, label] of [['productive', 'Productive'], ['neutral', 'Neutral'], ['unproductive', 'Distracting']]) {
      seg.append(el('button', { class: `seg-btn seg-${value}`, type: 'button', 'aria-pressed': String(addCat === value),
        'data-fk': `add-cat:${value}`, text: label,
        onclick: () => { addCat = value; for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.fk === `add-cat:${value}`)); } }));
    }
    const msg = el('p', { class: `small add-msg ${addMsg?.error ? 'unprod-ink' : 'muted'}`, role: 'status', text: addMsg?.text || '' });
    const form = el('form', { class: 'add-form', 'aria-label': 'Add a site' }, input, seg,
      el('button', { class: 'btn btn-solid', type: 'submit', 'data-fk': 'add-btn', text: 'Add' }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const domain = cleanDomain(input.value);
      if (!domain) {
        addMsg = { text: input.value.trim() ? 'That does not look like a site address. Try something like example.com.' : 'Type a site address first.', error: true };
        msg.textContent = addMsg.text; msg.className = 'small add-msg unprod-ink';
        return;
      }
      addMsg = { text: `Added ${domain} as ${catLabel(addCat).toLowerCase()}.`, error: false };
      addDraft = '';
      await setCat(domain, addCat);
    });
    return el('section', { class: 'card', 'aria-labelledby': 'st-add-h' },
      el('div', { class: 'card-head' }, el('h2', { id: 'st-add-h', class: 'card-title', text: 'Add a site' })),
      form, msg);
  }

  function yourSitesCard(cats, recent) {
    const domains = Object.keys(cats).filter((d) => ['productive', 'unproductive', 'neutral'].includes(cats[d])).sort();
    const counts = { productive: 0, unproductive: 0, neutral: 0 };
    for (const d of domains) counts[cats[d]]++;
    const search = el('input', { class: 'field sites-search', type: 'search', placeholder: 'Search your sites',
      'aria-label': 'Search your sites', value: query, 'data-fk': 'search' });
    const list = el('ul', { class: 'your-list' });
    const empty = el('p', { class: 'faint empty-note', hidden: true });

    const fill = () => {
      const q = query.trim().toLowerCase();
      const shown = q ? domains.filter((d) => d.includes(q)) : domains;
      list.replaceChildren(...shown.map((d) => siteRow(d, cats[d], recent[d])));
      empty.hidden = shown.length > 0;
      empty.textContent = domains.length ? `No sites match “${query.trim()}”.` : 'No sites sorted yet.';
    };
    search.addEventListener('input', () => { query = search.value; fill(); });
    fill();

    return el('section', { class: 'card your-sites', 'aria-labelledby': 'st-your-h' },
      el('div', { class: 'card-head' }, el('h2', { id: 'st-your-h', class: 'card-title', text: 'Your sites' }),
        el('span', { class: 'your-counts' },
          el('span', null, catDot('productive'), ` ${counts.productive} productive`),
          el('span', null, catDot('neutral'), ` ${counts.neutral} neutral`),
          el('span', null, catDot('unproductive'), ` ${counts.unproductive} distracting`))),
      search, list, empty);
  }

  function siteRow(domain, cat, recentSecs) {
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': `How ${domain} counts` });
    for (const [value, label] of SEGMENTS) {
      seg.append(el('button', { class: `seg-btn seg-${value}`, type: 'button', 'aria-pressed': String(cat === value),
        'data-fk': `seg-${value}:${domain}`, text: label, onclick: () => { if (cat !== value) setCat(domain, value); } }));
    }
    const remove = el('button', { class: 'btn icon-btn btn-sm remove-btn', type: 'button', 'data-fk': `rm:${domain}`,
      'aria-label': `Remove ${domain}. It will count as neutral.`, title: 'Remove (counts as neutral)',
      onclick: () => setCat(domain, null) });
    remove.innerHTML = ICON_X;
    return el('li', { class: 'your-row' },
      catDot(cat),
      el('span', { class: 'site-domain', title: domain, text: domain }),
      el('span', { class: 'faint small num your-recent', text: recentSecs ? `${fmtDur(recentSecs)} in 30 days` : '' }),
      seg, remove);
  }

  (window.DaybookPages ||= {}).sites = {
    title: 'Sites',
    mount(view) {
      root = el('div');
      view.append(root);
      addMsg = null;
      addDraft = '';
      // Only a category change repaints. Tracking writes land every 30 seconds
      // and would only nudge the "in 30 days" figures, at the cost of
      // rebuilding the page under someone typing in it.
      listener = (ch, area) => {
        if (area !== 'local' || !('categories' in ch)) return;
        clearTimeout(timer);
        timer = setTimeout(render, 50);
      };
      chrome.storage.onChanged.addListener(listener);
      return render();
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
